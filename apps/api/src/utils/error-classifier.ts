export interface ClassifiedError {
  statusCode: number;
  code: string;
  message: string;
}

const TRANSIENT_DB_ERROR_PATTERNS = [
  'Server has closed the connection',
  'Connection reset by peer',
  "Can't reach database server",
  'Timed out fetching a new connection from the connection pool',
  'PrismaClientInitializationError',
  'P1001',
  'P1002',
  'P1017',
  'P2024',
  'ECONNREFUSED',
  'ETIMEDOUT',
];

export function isTransientDatabaseError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  return TRANSIENT_DB_ERROR_PATTERNS.some((pattern) => raw.includes(pattern));
}

function extractRawMessage(input: unknown): { message: string; code?: string; type?: string; statusCode?: number } {
  if (typeof input === 'string') {
    return { message: input };
  }
  if (input instanceof Error) {
    const anyErr = input as Error & { code?: string; type?: string; statusCode?: number };
    return {
      message: input.message,
      code: typeof anyErr.code === 'string' ? anyErr.code : undefined,
      type: typeof anyErr.type === 'string' ? anyErr.type : undefined,
      statusCode: typeof anyErr.statusCode === 'number' ? anyErr.statusCode : undefined,
    };
  }
  if (input && typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    return {
      message: typeof obj.message === 'string' ? obj.message : String(input),
      code: typeof obj.code === 'string' ? obj.code : undefined,
      type: typeof obj.type === 'string' ? obj.type : undefined,
      statusCode: typeof obj.statusCode === 'number' ? obj.statusCode : undefined,
    };
  }
  return { message: String(input || '') };
}

/**
 * Classifies technical/runtime errors into safe, user-friendly typed messages without leaking stack traces or paths.
 */
export function classifyError(
  input: unknown,
  fallbackStatus = 400,
  fallbackCode = 'BAD_REQUEST'
): ClassifiedError {
  const { message: rawMessage, code: errCode, type: errType, statusCode: errStatus } = extractRawMessage(input);
  const msg = rawMessage || '';
  const lower = msg.toLowerCase();

  if (msg.includes('Environment variable not found: DATABASE_URL')) {
    return {
      statusCode: 503,
      code: 'DATABASE_NOT_CONFIGURED',
      message: 'Vercel-da bulutli baza (DATABASE_URL) ulanmagan. Vercel -> Storage -> Neon Postgres ulab, Redeploy qiling.',
    };
  }

  if (isTransientDatabaseError(msg)) {
    return {
      statusCode: 503,
      code: 'DATABASE_CONNECTION_ERROR',
      message: 'Ma’lumotlar bazasi bilan aloqa vaqtinchalik uzildi. Iltimos, 2–3 soniyadan keyin qayta urinib ko‘ring.',
    };
  }

  if (errCode === 'P2002' || lower.includes('unique constraint failed')) {
    if (lower.includes('email')) {
      return {
        statusCode: 409,
        code: 'DUPLICATE_EMAIL',
        message: 'Bu email manzili bilan akkaunt allaqachon ro‘yxatdan o‘tgan.',
      };
    }
    if (lower.includes('phone')) {
      return {
        statusCode: 409,
        code: 'DUPLICATE_PHONE',
        message: 'Bu telefon raqami bilan akkaunt allaqachon ro‘yxatdan o‘tgan.',
      };
    }
    return {
      statusCode: 409,
      code: 'DUPLICATE_RECORD',
      message: 'Bunday ma’lumot tizimda allaqachon mavjud.',
    };
  }

  if (errCode === 'P2025' || errCode === 'P2003' || lower.includes('record to update not found') || lower.includes('foreign key constraint')) {
    return {
      statusCode: 404,
      code: 'RECORD_NOT_FOUND',
      message: 'So‘ralgan ma’lumot topilmadi yoki bog‘langan yozuv mavjud emas.',
    };
  }

  if (
    msg.includes('Invalid `prisma.') ||
    msg.includes('PrismaClientValidationError') ||
    msg.includes('PrismaClientKnownRequestError') ||
    msg.includes('PrismaClientUnknownRequestError')
  ) {
    return {
      statusCode: fallbackStatus >= 500 ? 500 : 400,
      code: 'DATABASE_QUERY_ERROR',
      message: 'Ma’lumotlar bazasi so‘rovida xatolik yuz berdi. Kiritilgan ma’lumotlarni tekshirib qayta urinib ko‘ring.',
    };
  }

  if (errType === 'entity.parse.failed' || lower.includes('malformed json') || lower.includes('unexpected token')) {
    return {
      statusCode: 400,
      code: 'INVALID_JSON',
      message: 'Yuborilgan so‘rov formati noto‘g‘ri (JSON xatosi).',
    };
  }

  if (errCode === 'LIMIT_FILE_SIZE' || lower.includes('file too large')) {
    return {
      statusCode: 413,
      code: 'FILE_TOO_LARGE',
      message: 'Yuklanayotgan rasm hajmi juda katta. Kichikroq rasm yuklang.',
    };
  }

  if (errCode === 'LIMIT_UNEXPECTED_FILE' || lower.includes('invalid file type')) {
    return {
      statusCode: 400,
      code: 'INVALID_FILE_TYPE',
      message: 'Fayl formati noto‘g‘ri. Faqat JPG, PNG yoki WebP rasm yuklang.',
    };
  }

  if (lower.includes('jwt expired') || lower.includes('tokenexpirederror')) {
    return {
      statusCode: 401,
      code: 'TOKEN_EXPIRED',
      message: 'Kirish sessiyangiz muddati tugagan. Iltimos, qaytadan tizimga kiring.',
    };
  }

  if (
    lower.includes('invalid signature') ||
    lower.includes('jwt malformed') ||
    lower.includes('jsonwebtokenerror')
  ) {
    return {
      statusCode: 401,
      code: 'INVALID_TOKEN',
      message: 'Kirish tokeni noto‘g‘ri yoki eskirgan. Qaytadan tizimga kiring.',
    };
  }

  if (
    lower === 'invalid credentials' ||
    lower.includes('invalid email or password') ||
    lower.includes('invalid phone or password') ||
    lower.includes('invalid phone number or password')
  ) {
    return {
      statusCode: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'Telefon raqam, email yoki parol noto‘g‘ri.',
    };
  }

  if (lower.includes('fetch failed') || lower.includes('enotfound') || lower.includes('econnreset')) {
    return {
      statusCode: 502,
      code: 'EXTERNAL_SERVICE_ERROR',
      message: 'Tashqi xizmat bilan aloqa o‘rnatib bo‘lmadi. Birozdan so‘ng qayta urinib ko‘ring.',
    };
  }

  const looksLikeInternalLeak =
    msg.includes('/Users/') ||
    msg.includes('/var/task/') ||
    msg.includes('node_modules/') ||
    msg.includes('invocation in') ||
    msg.includes('at async ') ||
    /^(TypeError|ReferenceError|SyntaxError|RangeError):/.test(msg);

  if (looksLikeInternalLeak) {
    return {
      statusCode: errStatus && errStatus >= 400 ? errStatus : 500,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Serverda ichki texnik xatolik yuz berdi. Iltimos, qayta urinib ko‘ring.',
    };
  }

  return {
    statusCode: errStatus || fallbackStatus,
    code: errCode || fallbackCode,
    message: msg || 'Kutilmagan xatolik yuz berdi.',
  };
}
