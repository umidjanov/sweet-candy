import { z } from 'zod';

export const addCartItemSchema = z.object({
  productId: z.string().uuid('Valid product ID is required'),
  quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1').max(999).default(1),
});

export const updateCartItemSchema = z.object({
  quantity: z.coerce.number().int().min(0, 'Quantity cannot be negative').max(999),
});
