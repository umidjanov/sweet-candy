import { Router } from 'express';
import { AuthController } from '../controllers/auth.controller';
import { validate } from '../middleware/validate';
import { authenticate } from '../middleware/auth';
import {
  customerRegisterSchema,
  sellerRegisterSchema,
  loginSchema,
  changePasswordSchema,
  updateProfileSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  telegramWebAppAuthSchema,
  googlePrepareWebAppSchema,
  googleExchangeSchema,
  googleCompleteSellerSchema,
  googleTokenAuthSchema,
} from '../validators/auth.validator';

const router = Router();

router.get('/check-email', AuthController.checkEmail);
router.post('/register/customer', validate({ body: customerRegisterSchema }), AuthController.registerCustomer);
router.post('/register/seller', validate({ body: sellerRegisterSchema }), AuthController.registerSeller);
router.post('/login', validate({ body: loginSchema }), AuthController.login);
router.post('/telegram-webapp', validate({ body: telegramWebAppAuthSchema }), AuthController.telegramWebAppAuth);
router.get('/google/config', AuthController.googleConfig);
router.post('/google/prepare-webapp', validate({ body: googlePrepareWebAppSchema }), AuthController.googlePrepareWebApp);
router.get('/google/start', AuthController.googleStart);
router.get('/google/callback', AuthController.googleCallback);
router.post('/google/exchange', validate({ body: googleExchangeSchema }), AuthController.googleExchange);
router.get('/google/pending', AuthController.googlePending);
router.post('/google/complete-seller', validate({ body: googleCompleteSellerSchema }), AuthController.googleCompleteSeller);
router.post('/google', validate({ body: googleTokenAuthSchema }), AuthController.googleIdToken);
router.post('/forgot-password', validate({ body: forgotPasswordSchema }), AuthController.forgotPassword);
router.post('/reset-password', validate({ body: resetPasswordSchema }), AuthController.resetPassword);
router.post('/refresh', AuthController.refresh);
router.post('/logout', AuthController.logout);
router.get('/me', authenticate, AuthController.me);
router.patch('/me', authenticate, validate({ body: updateProfileSchema }), AuthController.updateMe);
router.post('/change-password', authenticate, validate({ body: changePasswordSchema }), AuthController.changePassword);

export default router;

