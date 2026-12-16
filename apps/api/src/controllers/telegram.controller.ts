import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { TelegramService } from '../integrations/telegram/telegram.service';
import { TelegramBotRunner } from '../integrations/telegram/telegram-bot.runner';
import { sendSuccess, sendError } from '../utils/response';
import { prisma } from '../config/database';
import { env, getPublicApiOrigin } from '../config/env';

export class TelegramController {
  static async getConnectToken(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user?.sellerId) return sendError(res, 'Seller account required', 403, 'FORBIDDEN');
      const data = await TelegramService.generateConnectionToken(req.user.sellerId);
      return sendSuccess(res, data, 'Connection token generated (valid for 15 minutes)');
    } catch (err: any) {
      return sendError(res, err.message, 400, 'TOKEN_GENERATION_FAILED');
    }
  }

  static async getStatus(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user?.sellerId) return sendError(res, 'Seller account required', 403, 'FORBIDDEN');

      const seller = await prisma.sellerProfile.findUnique({
        where: { id: req.user.sellerId },
        select: {
          telegramConnected: true,
          telegramChatId: true,
        },
      });

      const logs = await prisma.telegramNotification.findMany({
        where: { sellerId: req.user.sellerId },
        orderBy: { createdAt: 'desc' },
        take: 10,
      });

      return sendSuccess(res, {
        connected: !!seller?.telegramConnected,
        chatId: seller?.telegramChatId ? String(seller.telegramChatId) : null,
        recentNotifications: logs,
      });
    } catch (err) {
      next(err);
    }
  }

  static async getCustomerStatus(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
      const user = await prisma.user.findUnique({
        where: { id: req.user.userId },
        select: {
          telegramChatId: true,
          telegramUsername: true,
        },
      });
      const { botUrl } = TelegramService.generateCustomerLinkToken(req.user.userId);
      return sendSuccess(res, {
        connected: Boolean(user?.telegramChatId),
        username: user?.telegramUsername || null,
        botUrl,
      });
    } catch (err) {
      next(err);
    }
  }

  static async linkCustomerWebApp(req: Request, res: Response) {
    try {
      if (!req.user) return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
      const initData = typeof req.body?.initData === 'string' ? req.body.initData : '';
      const verified = TelegramService.verifyWebAppInitData(initData);
      if (!verified) {
        return sendError(res, 'Invalid Telegram WebApp initData', 400, 'INVALID_TELEGRAM_DATA');
      }

      const linked = await TelegramService.linkCustomerChatId(req.user.userId, verified.telegramId, verified.username);
      const role = linked.role === 'ADMIN' ? 'ADMIN' : linked.role === 'SELLER' ? 'SELLER' : 'CUSTOMER';
      await TelegramService.pushRoleMenuToChat(
        verified.telegramId,
        role,
        linked.firstName,
        linked.sellerProfile?.storeName
      );
      return sendSuccess(res, { connected: true, username: verified.username || null }, 'Telegram linked');
    } catch (err: any) {
      return sendError(res, err.message || 'Failed to link Telegram', 400, 'LINK_FAILED');
    }
  }

  static async disconnect(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user?.sellerId) return sendError(res, 'Seller account required', 403, 'FORBIDDEN');

      await prisma.sellerProfile.update({
        where: { id: req.user.sellerId },
        data: {
          telegramConnected: false,
          telegramChatId: null,
        },
      });

      return sendSuccess(res, null, 'Telegram unlinked successfully');
    } catch (err: any) {
      return sendError(res, err.message, 400, 'DISCONNECT_FAILED');
    }
  }

  /**
   * Public Telegram Bot Webhook endpoint for 24/7 serverless operation.
   * Handles all bot commands, menu buttons, callbacks, and seller deep-linking.
   */
  static async handleWebhook(req: Request, res: Response, _next: NextFunction) {
    try {
      const configuredSecret = process.env.TELEGRAM_WEBHOOK_SECRET || env.TELEGRAM_WEBHOOK_SECRET;
      if (configuredSecret) {
        const headerVal =
          typeof req.get === 'function'
            ? req.get('x-telegram-bot-api-secret-token')
            : req.headers?.['x-telegram-bot-api-secret-token'];
        const provided = typeof headerVal === 'string' ? headerVal : '';
        const a = Buffer.from(provided);
        const b = Buffer.from(configuredSecret);
        if (a.length === 0 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          return res.status(401).json({ ok: false, error: 'Unauthorized webhook request' });
        }
      }

      const update = req.body;
      const token = process.env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN;

      if (!update || (!update.message && !update.callback_query)) {
        return res.status(200).json({ ok: true });
      }

      if (!token) {
        // Fallback: still process seller or customer /start <token> deep links if bot token isn't configured
        const text = update.message?.text?.trim() || '';
        const chatId = update.message?.chat?.id;
        if (chatId && text.startsWith('/start ')) {
          const connToken = text.replace('/start ', '').trim();
          const result = connToken.startsWith('c_')
            ? await TelegramService.handleCustomerTelegramStart(chatId, connToken, update.message?.from?.username)
            : await TelegramService.handleTelegramStartCommand(chatId, connToken, { silent: true });
          return res.status(200).json({ ok: true, result });
        }
        return res.status(200).json({ ok: false, error: 'TELEGRAM_BOT_TOKEN not configured' });
      }

      const updateResult = await TelegramBotRunner.handleUpdate(token, update);
      const isDebug = req.query?.debug === '1' || req.headers?.['x-debug-webhook'] === '1';
      if (isDebug && updateResult) {
        return res.status(200).json({ ok: true, debug: updateResult });
      }
      return res.status(200).json({ ok: true });
    } catch (err: any) {
      console.error('Telegram webhook error:', err);
      // Always return 200 to Telegram so it doesn't endlessly retry a malformed update
      return res.status(200).json({ ok: false, error: err.message });
    }
  }

  /**
   * Syncs/registers Telegram Webhook, slash commands, and Web App menu button for the active cloud origin.
   */
  static async syncWebhook(_req: Request, res: Response) {
    const origin = getPublicApiOrigin();
    const result = await TelegramBotRunner.ensureWebhook(origin, true);
    return sendSuccess(res, result, result.message, result.ok ? 200 : 400);
  }

  /**
   * Reports live Telegram getWebhookInfo status.
   */
  static async getWebhookInfo(_req: Request, res: Response) {
    const token = process.env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      return sendError(res, 'TELEGRAM_BOT_TOKEN not configured', 400, 'BOT_TOKEN_MISSING');
    }
    try {
      const response = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
      const data = await response.json();
      return sendSuccess(res, data.result || data);
    } catch (err: any) {
      return sendError(res, err.message, 500, 'WEBHOOK_INFO_FAILED');
    }
  }
}
