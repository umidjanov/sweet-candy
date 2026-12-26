import { Request, Response, NextFunction } from 'express';
import { ZodTypeAny, ZodError, ZodIssue } from 'zod';
import { sendError } from '../utils/response';

interface ValidationSchema {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

const FIELD_LABELS: Record<string, string> = {
  phone: 'Telefon raqami',
  email: 'Email',
  identifier: 'Telefon raqami yoki email',
  password: 'Parol',
  confirmPassword: 'Parolni tasdiqlash',
  currentPassword: 'Joriy parol',
  newPassword: 'Yangi parol',
  confirmNewPassword: 'Yangi parolni tasdiqlash',
  firstName: 'Ism',
  lastName: 'Familiya',
  storeName: 'Do‘kon nomi',
  description: 'Tavsif',
  address: 'Manzil',
  city: 'Shahar',
  serviceArea: 'Xizmat hududi',
  deliveryAddress: 'Yetkazib berish manzili',
  customerName: 'Xaridor ismi',
  customerPhone: 'Xaridor telefoni',
  requestedDate: 'Sana',
  requestedTime: 'Vaqt',
  name: 'Nomi',
  price: 'Narx',
  code: 'Tasdiqlash kodi',
  trackingUrl: 'Yandex havolasi',
};

function formatZodIssue(issue: ZodIssue): { field: string; message: string } {
  const fieldKey = issue.path.join('.');
  const lastSegment = String(issue.path[issue.path.length - 1] || '');
  const label = FIELD_LABELS[fieldKey] || FIELD_LABELS[lastSegment] || fieldKey;

  let msg = issue.message;
  if (issue.code === 'too_small' && issue.type === 'string' && !msg.includes('kerak')) {
    msg = `kamida ${issue.minimum} ta belgidan iborat bo‘lishi kerak`;
  } else if (issue.code === 'invalid_string' && issue.validation === 'email' && msg === 'Invalid email') {
    msg = 'email manzili formati noto‘g‘ri';
  } else if (msg === 'Required') {
    msg = 'kiritilishi shart';
  }

  return {
    field: fieldKey,
    message: label ? `${label}: ${msg}` : msg,
  };
}

export function validate(schema: ValidationSchema) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (schema.body) {
        req.body = await schema.body.parseAsync(req.body);
      }
      if (schema.query) {
        req.query = await schema.query.parseAsync(req.query);
      }
      if (schema.params) {
        req.params = await schema.params.parseAsync(req.params);
      }
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const details = error.errors.map(formatZodIssue);
        const primaryMessage = details[0]?.message || 'Kiritilgan ma’lumotlar noto‘g‘ri';
        return sendError(res, primaryMessage, 422, 'VALIDATION_ERROR', details);
      }
      return sendError(res, 'So‘rov ma’lumotlari noto‘g‘ri formatda yuborildi', 400, 'BAD_REQUEST');
    }
  };
}
