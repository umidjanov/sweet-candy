import { Request, Response, NextFunction } from 'express';
import { sendError } from '../utils/response';

interface HttpErrorLike {
  type?: string;
  statusCode?: number;
  message?: string;
  code?: string;
  stack?: string;
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  next: NextFunction
) {
  const errorObj = (typeof err === 'object' && err !== null ? err : {}) as HttpErrorLike;
  const rawMessage = err instanceof Error ? err.message : errorObj.message || String(err);

  console.error('Unhandled API Error:', {
    method: req.method,
    url: req.originalUrl,
    error: rawMessage,
    stack: process.env.NODE_ENV === 'development' ? errorObj.stack : undefined,
  });

  if (errorObj.type === 'entity.parse.failed') {
    return sendError(res, 'Malformed JSON payload', 400, 'INVALID_JSON');
  }

  const statusCode = typeof errorObj.statusCode === 'number' ? errorObj.statusCode : 500;
  const isProdServerError = process.env.NODE_ENV === 'production' && statusCode >= 500;
  const message = isProdServerError
    ? 'An unexpected internal server error occurred'
    : rawMessage || 'An unexpected internal server error occurred';
  const code = errorObj.code || 'INTERNAL_SERVER_ERROR';

  return sendError(res, message, statusCode, code);
}

