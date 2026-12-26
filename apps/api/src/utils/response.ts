import { Response } from 'express';
import { classifyError } from './error-classifier';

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
  const classified = classifyError(message, statusCode, code);
  if (classified.message !== message) {
    console.error('[API Error Classified]:', {
      originalCode: code,
      classifiedCode: classified.code,
      statusCode: classified.statusCode,
      rawMessage: message,
    });
  }

  const payload: ApiResponse = {
    success: false,
    error: {
      code: classified.code,
      message: classified.message,
      ...(details !== undefined ? { details } : {}),
    },
  };
  return res.status(classified.statusCode).json(payload);
}

