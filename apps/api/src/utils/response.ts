import { Response } from 'express';

declare global {
  interface BigInt {
    toJSON?: () => string;
  }
}

export function ensureBigIntJsonSerialization(): void {
  if (!BigInt.prototype.toJSON) {
    BigInt.prototype.toJSON = function (this: bigint) {
      return this.toString();
    };
  }
}

ensureBigIntJsonSerialization();

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  message?: string;
  meta?: {
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
    [key: string]: unknown;
  };
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export function sendSuccess<T>(
  res: Response,
  data: T,
  message?: string,
  statusCode = 200,
  meta?: ApiResponse['meta']
): Response {
  const payload: ApiResponse<T> = {
    success: true,
    data,
    ...(message && { message }),
    ...(meta && { meta }),
  };
  return res.status(statusCode).json(payload);
}

export function sendError(
  res: Response,
  message: string,
  statusCode = 400,
  code = 'BAD_REQUEST',
  details?: unknown
): Response {
  const isDbMissing = String(message || '').includes('Environment variable not found: DATABASE_URL');
  const finalStatus = isDbMissing ? 503 : statusCode;
  const finalCode = isDbMissing ? 'DATABASE_NOT_CONFIGURED' : code;
  const finalMessage = isDbMissing
    ? 'Vercel-da bulutli baza (DATABASE_URL) ulanmagan. Vercel -> Storage -> Neon Postgres ulab, Redeploy qiling.'
    : message;

  const payload: ApiResponse = {
    success: false,
    error: {
      code: finalCode,
      message: finalMessage,
      ...(details !== undefined ? { details } : {}),
    },
  };
  return res.status(finalStatus).json(payload);
}

