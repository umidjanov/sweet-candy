import { Request, Response, NextFunction } from 'express';
import { sendError } from '../utils/response';
import { classifyError } from '../utils/error-classifier';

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

  const fallbackStatus = typeof errorObj.statusCode === 'number' ? errorObj.statusCode : 500;
  const classified = classifyError(err, fallbackStatus, errorObj.code || 'INTERNAL_SERVER_ERROR');

  return sendError(res, classified.message, classified.statusCode, classified.code);
}

