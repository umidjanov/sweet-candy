import { z } from 'zod';

const phoneRegex = /^\+?[0-9\s\-()]{8,20}$/;

const optionalNormalizedEmail = z
  .string()
  .transform((val) => val.trim().toLowerCase())
  .pipe(z.union([z.literal(''), z.string().email('Invalid email address')]))
  .optional();

export const customerRegisterSchema = z
  .object({
    firstName: z.string().trim().min(2, 'First name must be at least 2 characters'),
    lastName: z.string().trim().min(2, 'Last name must be at least 2 characters'),
    phone: z.string().trim().regex(phoneRegex, 'Invalid phone number format. Example: +998901234567'),
    email: optionalNormalizedEmail,
    password: z.string().min(6, 'Password must be at least 6 characters'),
    confirmPassword: z.string().min(6, 'Please confirm your password'),
    telegramInitData: z.string().optional(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const sellerRegisterSchema = z
  .object({
    firstName: z.string().trim().min(2, 'First name must be at least 2 characters'),
    lastName: z.string().trim().min(2, 'Last name must be at least 2 characters'),
    phone: z.string().trim().regex(phoneRegex, 'Invalid phone number format. Example: +998901234567'),
    email: optionalNormalizedEmail,
    password: z.string().min(6, 'Password must be at least 6 characters'),
    confirmPassword: z.string().min(6, 'Please confirm your password'),
    storeName: z.string().trim().min(3, 'Store name must be at least 3 characters'),
    description: z.string().trim().min(10, 'Store description must be at least 10 characters'),
    address: z.string().trim().min(5, 'Store address is required'),
    city: z.string().trim().default('Tashkent'),
    serviceArea: z.string().trim().min(3, 'Service area is required (e.g. Tashkent, Mirabad district)'),
    publicPhone: z.string().trim().regex(phoneRegex, 'Invalid public phone').optional().or(z.literal('')),
    telegramInitData: z.string().optional(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export const loginSchema = z
  .object({
    phone: z.string().trim().optional(),
    email: z.string().trim().optional(),
    identifier: z.string().trim().optional(),
    password: z.string().min(1, 'Password is required'),
    telegramInitData: z.string().optional(),
  })
  .refine((data) => !!(data.phone || data.email || data.identifier), {
    message: 'Phone number or email is required',
    path: ['phone'],
  });

export const telegramWebAppAuthSchema = z.object({
  initData: z.string().min(10, 'Telegram WebApp initData is required'),
  role: z.enum(['CUSTOMER', 'SELLER']).optional(),
  phone: z
    .string()
    .trim()
    .regex(phoneRegex, 'Invalid phone number format. Example: +998901234567')
    .optional()
    .or(z.literal('')),
  email: optionalNormalizedEmail,
  storeName: z.string().trim().min(3, 'Store name must be at least 3 characters').optional(),
  description: z.string().trim().min(10, 'Store description must be at least 10 characters').optional(),
  address: z.string().trim().min(5, 'Store address is required').optional(),
  city: z.string().trim().optional(),
  serviceArea: z.string().trim().min(3, 'Service area is required').optional(),
  publicPhone: z.string().trim().regex(phoneRegex, 'Invalid public phone').optional().or(z.literal('')),
});

export const googleTokenAuthSchema = z.object({
  idToken: z.string().min(20, 'Google ID token is required'),
  role: z.enum(['CUSTOMER', 'SELLER']).optional(),
  telegramInitData: z.string().optional(),
});

export const googlePrepareWebAppSchema = z.object({
  mode: z.enum(['login', 'customer', 'seller']).default('login'),
  redirect: z.string().optional(),
  telegramInitData: z.string().optional(),
});

export const googleExchangeSchema = z.object({
  code: z.string().min(8, 'Exchange code is required'),
  telegramInitData: z.string().optional(),
});

export const googleCompleteSellerSchema = z.object({
  pendingToken: z.string().min(8, 'Pending token is required'),
  phone: z.string().trim().regex(phoneRegex, 'Invalid phone number format. Example: +998901234567'),
  storeName: z.string().trim().min(3, 'Store name must be at least 3 characters'),
  description: z.string().trim().min(10, 'Store description must be at least 10 characters'),
  address: z.string().trim().min(5, 'Store address is required'),
  city: z.string().trim().default('Tashkent'),
  serviceArea: z.string().trim().min(3, 'Service area is required'),
  publicPhone: z.string().trim().regex(phoneRegex, 'Invalid public phone').optional().or(z.literal('')),
  telegramInitData: z.string().optional(),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters'),
    confirmNewPassword: z.string().min(8, 'Please confirm your new password'),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: 'New passwords do not match',
    path: ['confirmNewPassword'],
  });

export const updateProfileSchema = z.object({
  firstName: z.string().trim().min(2, 'First name must be at least 2 characters').max(80).optional(),
  lastName: z.string().trim().min(2, 'Last name must be at least 2 characters').max(80).optional(),
  phone: z.string().trim().regex(phoneRegex, 'Invalid phone number format. Example: +998901234567').optional(),
  email: optionalNormalizedEmail,
});

export const adminResetPasswordSchema = z.object({
  password: z.string().min(6, 'Password must be at least 6 characters').max(128, 'Password too long'),
});

export const forgotPasswordSchema = z.object({
  identifier: z.string().trim().min(3, 'Phone number or email is required').max(120),
});

export const resetPasswordSchema = z
  .object({
    identifier: z.string().trim().min(3, 'Phone number or email is required').max(120),
    code: z.string().trim().regex(/^\d{6}$/, 'Verification code must be 6 digits'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
    confirmNewPassword: z.string().min(8, 'Please confirm your new password').max(128),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: 'New passwords do not match',
    path: ['confirmNewPassword'],
  });

