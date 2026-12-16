import { Router } from 'express';
import { TelegramController } from '../controllers/telegram.controller';
import { authenticate, requireRole } from '../middleware/auth';

const router = Router();

// Authenticated customer/user Telegram notification linking
router.get('/customer-status', authenticate, TelegramController.getCustomerStatus);
router.post('/customer-link-webapp', authenticate, TelegramController.linkCustomerWebApp);

// Seller Telegram configuration
router.post('/connect-token', authenticate, requireRole('SELLER'), TelegramController.getConnectToken);
router.get('/status', authenticate, requireRole('SELLER'), TelegramController.getStatus);
router.post('/disconnect', authenticate, requireRole('SELLER'), TelegramController.disconnect);

// Public webhook called by Telegram servers (verified via secret token when configured)
router.post('/webhook', TelegramController.handleWebhook);

// Admin-only webhook management helpers
router.get('/sync-webhook', authenticate, requireRole('ADMIN'), TelegramController.syncWebhook);
router.post('/sync-webhook', authenticate, requireRole('ADMIN'), TelegramController.syncWebhook);
router.get('/webhook-info', authenticate, requireRole('ADMIN'), TelegramController.getWebhookInfo);

export default router;
