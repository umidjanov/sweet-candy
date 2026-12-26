export function getApiBase(): string {
  const envUrl = process.env.NEXT_PUBLIC_API_URL;
  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';

  // When running over HTTPS (Vercel Web App / Telegram Mini App):
  // Use an explicit cloud API domain if configured, otherwise call same-origin /api/v1 directly (24/7, zero tunnels!).
  if (isHttps) {
    if (
      envUrl &&
      envUrl.startsWith('https://') &&
      !envUrl.includes('localhost') &&
      !envUrl.includes('127.0.0.1') &&
      !envUrl.includes('trycloudflare.com') &&
      !envUrl.includes('loca.lt')
    ) {
      return envUrl.replace(/\/+$/, '');
    }
    return '/api/v1';
  }

  if (envUrl && !envUrl.includes('trycloudflare.com') && !envUrl.includes('loca.lt')) {
    return envUrl.replace(/\/+$/, '');
  }
  return 'http://localhost:4000/api/v1';
}

export class ApiError extends Error {
  code?: string;
  details?: unknown;
  status: number;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function formatUserFacingApiError(rawMsg: string, status: number, code?: string): string {
  const msg = String(rawMsg || '').trim();
  const lower = msg.toLowerCase();

  if (
    code === 'DATABASE_CONNECTION_ERROR' ||
    msg.includes('Server has closed the connection') ||
    msg.includes("Can't reach database server") ||
    msg.includes('connection pool')
  ) {
    return 'Ma’lumotlar bazasi bilan aloqa vaqtinchalik uzildi. Iltimos, 2–3 soniyadan keyin qayta urinib ko‘ring.';
  }

  if (
    msg.includes('Invalid `prisma.') ||
    msg.includes('PrismaClient') ||
    msg.includes('/Users/') ||
    msg.includes('/var/task/') ||
    msg.includes('invocation in')
  ) {
    return 'Server va ma’lumotlar bazasi o‘rtasida texnik xatolik yuz berdi. Qayta urinib ko‘ring.';
  }

  if (status === 401 && (code === 'TOKEN_EXPIRED' || lower.includes('expired'))) {
    return 'Kirish sessiyangiz muddati tugagan. Iltimos, qaytadan tizimga kiring.';
  }

  if (status >= 502 && status <= 504) {
    return 'Server vaqtinchalik javob bermayapti. Birozdan so‘ng qayta urinib ko‘ring.';
  }

  return msg || 'So‘rovni bajarishda xatolik yuz berdi.';
}

export async function apiClient<T = any>(
  endpoint: string,
  options: RequestInit & { skipAuthRedirect?: boolean } = {}
): Promise<T> {
  const { skipAuthRedirect, ...fetchOptions } = options;
  const apiBase = getApiBase();
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const url = `${apiBase}${cleanEndpoint}`;
  const isFormData = typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData;

  const headers: Record<string, string> = {
    ...(!isFormData ? { 'Content-Type': 'application/json' } : {}),
    'Bypass-Tunnel-Reminder': 'true',
    ...(fetchOptions.headers as Record<string, string>),
  };

  if (typeof window !== 'undefined') {
    const token = localStorage.getItem('sweetmarket_access_token');
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...fetchOptions,
      headers,
      credentials: 'include',
    });
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : '';
    const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
    if (isHttps && url.includes('localhost:4000')) {
      throw new ApiError(
        'Serverga ulanib bo‘lmadi: Vercel sozlamalarida NEXT_PUBLIC_API_URL o‘rnatilmagan.',
        0,
        'MIXED_CONTENT_BLOCKED'
      );
    }
    throw new ApiError(
      errMsg === 'Load failed' || errMsg === 'Failed to fetch'
        ? 'Server bilan aloqa o‘rnatib bo‘lmadi. Internet yoki backend ulanishini tekshiring.'
        : errMsg || 'Serverga ulanishda xatolik',
      0,
      'NETWORK_ERROR'
    );
  }

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const isAuthEndpoint = cleanEndpoint.startsWith('/auth/login') || cleanEndpoint.startsWith('/auth/refresh');
    if (response.status === 401 && typeof window !== 'undefined' && !skipAuthRedirect && !isAuthEndpoint) {
      localStorage.removeItem('sweetmarket_access_token');
      localStorage.removeItem('sweetmarket_login_time');
      if (!window.location.pathname.startsWith('/login')) {
        window.location.href = '/login?expired=1';
      }
    }
    const detailMsg = Array.isArray(data?.error?.details) ? data.error.details[0]?.message : undefined;
    const rawMsg = detailMsg || data?.error?.message || response.statusText || 'Request failed';
    const errorMsg = formatUserFacingApiError(rawMsg, response.status, data?.error?.code);
    throw new ApiError(errorMsg, response.status, data?.error?.code, data?.error?.details);
  }

  return data?.data !== undefined ? data.data : data;
}

export async function uploadImage(file: File): Promise<string> {
  const formData = new FormData();
  formData.append('image', file);
  const res = await apiClient<{ url: string }>('/upload', {
    method: 'POST',
    body: formData,
  });
  return res.url;
}

export async function uploadImages(files: File[]): Promise<string[]> {
  if (files.length === 1) {
    const url = await uploadImage(files[0]);
    return [url];
  }
  const formData = new FormData();
  files.forEach((file) => {
    formData.append('images', file);
  });
  const res = await apiClient<{ urls: string[] }>('/upload/multiple', {
    method: 'POST',
    body: formData,
  });
  return res.urls || [];
}
