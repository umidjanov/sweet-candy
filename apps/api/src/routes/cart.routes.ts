import { Router } from 'express';
import { CartController } from '../controllers/cart.controller';
import { authenticate, requireRole } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { addCartItemSchema, updateCartItemSchema } from '../validators/cart.validator';

const router = Router();

router.use(authenticate, requireRole('CUSTOMER', 'SELLER', 'ADMIN'));
router.get('/', CartController.getCart);
router.post('/items', validate({ body: addCartItemSchema }), CartController.addItem);
router.patch('/items/:id', validate({ body: updateCartItemSchema }), CartController.updateItem);
router.delete('/items/:id', CartController.removeItem);
router.delete('/', CartController.clearCart);

export default router;

