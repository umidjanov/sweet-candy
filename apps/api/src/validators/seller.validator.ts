import { z } from 'zod';

const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;

const imagePathOrUrl = z
  .string()
  .trim()
  .refine(
    (val) => val.startsWith('/uploads/') || /^https?:\/\/.+/.test(val),
    'Must be a valid http/https URL or /uploads/ path'
  );

export const updateSellerProfileSchema = z.object({
  storeName: z.string().trim().min(3).max(120).optional(),
  description: z.string().trim().min(10).max(2000).optional(),
  address: z.string().trim().min(5).max(300).optional(),
  city: z.string().trim().min(2).max(100).optional(),
  serviceArea: z.string().trim().min(3).max(300).optional(),
  publicPhone: z.string().trim().max(30).nullable().optional(),
  showPublicPhone: z.boolean().optional(),
  logoUrl: imagePathOrUrl.nullable().optional().or(z.literal('')),
  coverImageUrl: imagePathOrUrl.nullable().optional().or(z.literal('')),
});

export const setAvailabilitySchema = z.object({
  schedule: z
    .array(
      z.object({
        dayOfWeek: z.coerce.number().int().min(0).max(6),
        isOpen: z.boolean(),
        openTime: z.string().trim().regex(timeRegex, 'Invalid time format (HH:MM)'),
        closeTime: z.string().trim().regex(timeRegex, 'Invalid time format (HH:MM)'),
      })
    )
    .min(1, 'Schedule must contain at least one day')
    .max(7),
});
