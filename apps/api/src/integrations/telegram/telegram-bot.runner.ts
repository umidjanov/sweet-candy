import { OrderStatus } from '@prisma/client';
import { prisma } from '../../config/database';
import { env, getPublicAppUrl } from '../../config/env';
import { TelegramService } from './telegram.service';
import { TelegramBotTransport } from './telegram-bot.transport';
import { OrderService } from '../../services/order.service';
import { TelegramAdminHandlers } from './telegram-admin.handlers';
import {
  BotRole,
  buildOrdersKeyboard,
  buildPricesKeyboard,
  buildProductsKeyboard,
  buildRoleMainKeyboard,
  buildSellerSubKeyboard,
  buildSiteLoginKeyboard,
} from './telegram-keyboards';

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from: {
      id: number;
      is_bot: boolean;
      first_name: string;
      last_name?: string;
      username?: string;
    };
    chat: {
      id: number;
      type: string;
      first_name?: string;
      last_name?: string;
      username?: string;
    };
    date: number;
    text?: string;
    contact?: {
      phone_number: string;
      first_name: string;
      last_name?: string;
      user_id?: number;
    };
  };
  callback_query?: {
    id: string;
    from: {
      id: number;
      first_name: string;
      username?: string;
    };
    message?: {
      message_id: number;
      chat: { id: number };
    };
    data?: string;
  };
}

export class TelegramBotRunner {
  private static isRunning = false;
  private static offset = 0;
  private static pollingAbortController: AbortController | null = null;

  /**
   * Ensures Telegram Webhook, bot slash commands, and Web App menu button are registered for 24/7 serverless mode.
   */
  public static async ensureWebhook(
    apiOrigin: string,
    forceSync = false
  ): Promise<{ ok: boolean; webhookUrl?: string; message: string }> {
    const token = process.env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      return { ok: false, message: 'TELEGRAM_BOT_TOKEN is not configured' };
    }

    const cleanOrigin = apiOrigin.replace(/\/+$/, '');
    const prodOrigin = getPublicAppUrl().replace(/\/+$/, '');
    const isPreviewOrigin = /-git-.*\.vercel\.app$/i.test(cleanOrigin) && cleanOrigin !== prodOrigin;
    if (isPreviewOrigin || !cleanOrigin.startsWith('https://')) {
      return { ok: false, message: `Skipped non-production webhook origin: ${cleanOrigin}` };
    }
    const targetWebhookUrl = `${cleanOrigin}/api/v1/telegram/webhook`;

    try {
      const infoRes = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
      const infoData = await infoRes.json();

      const secretToken = process.env.TELEGRAM_WEBHOOK_SECRET || env.TELEGRAM_WEBHOOK_SECRET;
      const currentUrl: string = infoData?.result?.url || '';
      const needsWebhookSet = currentUrl !== targetWebhookUrl || forceSync;

      if (needsWebhookSet) {
        const setRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: targetWebhookUrl,
            allowed_updates: ['message', 'callback_query'],
            drop_pending_updates: false,
            ...(secretToken ? { secret_token: secretToken } : {}),
          }),
        });
        const setData = await setRes.json();
        if (!setData.ok) {
          return { ok: false, webhookUrl: currentUrl, message: setData.description || 'setWebhook failed' };
        }
      }

      if (needsWebhookSet || forceSync) {
        await Promise.all([this.setupCommands(token), this.setupMenuButton(token)]);
      }

      return { ok: true, webhookUrl: targetWebhookUrl, message: 'Telegram 24/7 webhook active' };
    } catch (err: any) {
      return { ok: false, message: err.message };
    }
  }

  /**
   * Initializes and starts the Telegram Bot polling loop (for local dev only when cloud webhook isn't active)
   */
  static async start(): Promise<void> {
    const token = process.env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN;

    if (!token) {
      console.log('----------------------------------------------------');
      console.log('🤖 [Telegram Bot] TELEGRAM_BOT_TOKEN sozlanmagan.');
      console.log('ℹ️ Botni faollashtirish uchun .env faylida TELEGRAM_BOT_TOKEN ni kiriting.');
      console.log('ℹ️ Bot tokeningizni Telegram-dagi @BotFather orqali olishingiz mumkin.');
      console.log('----------------------------------------------------');
      return;
    }

    // Do not hijack an active 24/7 cloud HTTPS webhook from local laptop polling unless explicitly forced
    if (process.env.TELEGRAM_FORCE_POLLING !== 'true') {
      try {
        const infoRes = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
        const infoData = await infoRes.json();
        const activeWebhook: string = infoData?.result?.url || '';
        if (activeWebhook && activeWebhook.startsWith('https://') && !activeWebhook.includes('trycloudflare.com') && !activeWebhook.includes('loca.lt')) {
          console.log(`🤖 [Telegram Bot] 24/7 Cloud Webhook allaqachon aktiv (${activeWebhook}). Lokal polling o'tkazib yuborildi.`);
          return;
        }
      } catch {
        // Continue to polling check
      }
    }

    if (this.isRunning) {
      return;
    }

    this.isRunning = true;
    this.pollingAbortController = new AbortController();

    try {
      // 1. Verify Bot Token & Get Bot Info (with 429 retry handling)
      let botUser: any = null;
      let consecutive429 = 0;
      while (!botUser && this.isRunning) {
        try {
          const meRes = await fetch(`https://api.telegram.org/bot${token}/getMe`);
          const meData = await meRes.json();

          if (meData.ok) {
            botUser = meData.result;
            break;
          } else if (meData.error_code === 429) {
            consecutive429++;
            const waitSec = consecutive429 > 2 ? 60 : (meData.parameters?.retry_after || 30) + 5;
            if (consecutive429 > 2) {
              console.warn(`[Telegram Bot] ⚠️ Telegram ushbu token uchun flood-control (429) qo‘ymoqda. 60 soniya kutilmoqda... (Agar davom etsa, @BotFather orqali token qayta olinadi)`);
            } else {
              console.warn(`[Telegram Bot] 429 Telegram cheklovi: ${waitSec} soniya kutilmoqda...`);
            }
            await new Promise((r) => setTimeout(r, waitSec * 1000));
          } else {
            console.error('❌ [Telegram Bot] Token noto‘g‘ri yoki Telegram API ulanmadi:', meData.description);
            this.isRunning = false;
            return;
          }
        } catch (e: any) {
          await new Promise((r) => setTimeout(r, 15000));
        }
      }

      if (!botUser) {
        console.error('❌ [Telegram Bot] Bot ma’lumotlarini olib bo‘lmadi.');
        this.isRunning = false;
        return;
      }

      console.log(`🤖 [Telegram Bot] @${botUser.username} muvaffaqiyatli ishga tushdi!`);

      // 2. Configure Telegram Menu Commands
      await this.setupCommands(token);

      // 3. Configure Telegram Chat Menu Web App Button
      await this.setupMenuButton(token);

      // 4. Start polling in background loop
      this.poll(token).catch((err) => {
        console.error('[Telegram Bot Polling Error]:', err);
      });
    } catch (err: any) {
      console.error('❌ [Telegram Bot] Ishga tushirishda xatolik:', err.message);
      this.isRunning = false;
    }
  }

  /**
   * Escapes Telegram legacy Markdown v1 special characters in dynamic user/product values.
   */
  private static escapeMarkdown(text: string): string {
    return TelegramService.escapeMarkdown(text);
  }

  /**
   * Registers default slash commands and bot descriptions
   */
  private static async setupCommands(token: string) {
    try {
      const commands = [
        { command: 'start', description: 'Bosh menyu va rolingizga mos tugmalar' },
        { command: 'menu', description: 'Shirinliklar katalogi (rasm va tarkibi bilan)' },
        { command: 'prices', description: 'Narxlar va byudjet bo‘yicha qidiruv' },
        { command: 'orders', description: 'Mening buyurtmalarim / Kelgan buyurtmalar' },
        { command: 'seller', description: 'Qandolatchilar va sotuvchi kabineti' },
        { command: 'admin', description: 'Admin tekshiruv va statistika (Admin)' },
        { command: 'app', description: 'Saytni ochish va Telegram/Google kirish' },
        { command: 'help', description: 'Bot haqida va Yordam' },
      ];

      await Promise.all([
        fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ commands }),
        }),
        fetch(`https://api.telegram.org/bot${token}/setMyShortDescription`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            short_description:
              'Sweet CANDY — uy qandolatchilari, maxsus tortlar va shirinliklarga 24/7 onlayn buyurtma berish boti.',
          }),
        }),
        fetch(`https://api.telegram.org/bot${token}/setMyDescription`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            description:
              '🍭 Sweet CANDY rasmiy Telegram botiga xush kelibsiz!\n\n' +
              '• Tayyor va buyurtmaga maxsus tortlar, desertlar hamda pishiriqlar katalogi\n' +
              '• Telegram Web App orqali 24/7 qulay onlayn buyurtma berish\n' +
              '• Buyurtma holatini kuzatish va qandolatchilar uchun tezkor xabarnomalar\n\n' +
              'Boshlash uchun /start tugmasini bosing!',
          }),
        }),
      ]);
    } catch (err: any) {
      console.warn('Telegram setMyCommands warning:', err.message);
    }
  }

  /**
   * Helper to resolve the active HTTPS Web App URL
   */
  public static getWebAppBaseUrl(): string {
    return getPublicAppUrl();
  }

  /**
   * Sets the permanent Web App button in the Telegram chat input
   */
  private static async setupMenuButton(token: string) {
    try {
      const webAppUrl = this.getWebAppBaseUrl();
      await fetch(`https://api.telegram.org/bot${token}/setChatMenuButton`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          menu_button: {
            type: 'web_app',
            text: '🧁 Ilovani ochish',
            web_app: { url: webAppUrl },
          },
        }),
      });
    } catch (err: any) {
      console.warn('Telegram setChatMenuButton warning:', err.message);
    }
  }

  /**
   * Continuous Long-Polling worker
   */
  private static async poll(token: string) {
    while (this.isRunning) {
      try {
        const url = `https://api.telegram.org/bot${token}/getUpdates?offset=${this.offset}&timeout=20`;
        const res = await fetch(url, { signal: this.pollingAbortController?.signal });
        const data = await res.json();

        if (data.ok && Array.isArray(data.result)) {
          for (const update of data.result as TelegramUpdate[]) {
            this.offset = update.update_id + 1;
            await this.handleUpdate(token, update).catch((e) => {
              console.error('[Telegram Update Handle Error]:', e);
            });
          }
        } else if (data.error_code === 429) {
          const waitSec = data.parameters?.retry_after || 15;
          console.warn(`[Telegram Bot] 429 Rate limit: ${waitSec} soniya kutilmoqda...`);
          await new Promise((r) => setTimeout(r, waitSec * 1000));
        } else if (data.error_code === 409) {
          // Conflict: webhook or other polling instance running
          console.warn('[Telegram Bot] 409 Conflict: boshqa bot instansiyasi ishlab turibdi. 5 soniya kutilmoqda...');
          await new Promise((r) => setTimeout(r, 5000));
        } else {
          await new Promise((r) => setTimeout(r, 1000));
        }
      } catch (err: any) {
        if (err.name === 'AbortError') break;
        // Wait before reconnecting to prevent thrashing
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  /**
   * Role-aware keyboard builders (delegated to shared telegram-keyboards.ts)
   */
  private static getMainKeyboard(role: BotRole, webAppUrl = this.getWebAppBaseUrl()) {
    return buildRoleMainKeyboard(role, webAppUrl);
  }

  private static getProductsKeyboard(webAppUrl: string) {
    return buildProductsKeyboard(webAppUrl);
  }

  private static getPricesKeyboard() {
    return buildPricesKeyboard();
  }

  private static getOrdersKeyboard(webAppUrl: string, role: BotRole = 'CUSTOMER') {
    return buildOrdersKeyboard(webAppUrl, role);
  }

  private static getSellerKeyboard(webAppUrl: string) {
    return buildSellerSubKeyboard(webAppUrl);
  }

  private static getSiteLoginKeyboard(webAppUrl: string) {
    return buildSiteLoginKeyboard(webAppUrl);
  }

  /**
   * Dispatches incoming Telegram updates (called by both Webhook in cloud and Polling locally)
   */
  public static async handleUpdate(token: string, update: TelegramUpdate) {
    const webAppUrl = this.getWebAppBaseUrl();

    if (update.message) {
      const msg = update.message;
      const chatId = msg.chat.id;
      const text = msg.text?.trim() || '';
      const lower = text.toLowerCase();
      const normalizedCmd = text.split(' ')[0].split('@')[0].toLowerCase();
      const firstName = msg.from?.first_name || 'Mehmon';
      const username = msg.from?.username;

      if (!msg.from?.is_bot && chatId > 0) {
        await TelegramService.recordBotSubscriber({
          chatId,
          firstName: msg.from?.first_name || msg.chat.first_name,
          lastName: msg.from?.last_name || msg.chat.last_name,
          username,
        });
      }

      // 1. Deep linking start command: /start <token>
      if (normalizedCmd === '/start' && text.includes(' ')) {
        const connToken = text.split(/\s+/).slice(1).join(' ').trim();
        if (connToken) {
          if (connToken.startsWith('c_')) {
            const custRes = await TelegramService.handleCustomerTelegramStart(chatId, connToken, username);
            const targetRole: BotRole = custRes.role || 'CUSTOMER';
            if (custRes.success) {
              await this.sendMessageWithMarkup(
                token,
                chatId,
                'Menyu bo‘limlari tayyor 👇',
                this.getMainKeyboard(targetRole, webAppUrl)
              );
            } else {
              const ctx = await TelegramService.resolveChatRole(chatId, username);
              await this.sendMessageWithMarkup(
                token,
                chatId,
                `⚠️ *Xatolik:* ${this.escapeMarkdown(custRes.message)}`,
                this.getMainKeyboard(ctx.role, webAppUrl)
              );
            }
            return;
          }

          const res = await TelegramService.handleTelegramStartCommand(chatId, connToken, { silent: true });
          if (res.success) {
            await this.sendMessageWithMarkup(
              token,
              chatId,
              `🎉 *Tabriklaymiz!*\n\nSizning *"${this.escapeMarkdown(res.sellerName || '')}"* do‘koningiz muvaffaqiyatli ulandi!\nEndi xaridorlar buyurtma berganda darhol shu yerga xabar keladi va pastdagi sotuvchi menyusi faollashdi 👇`,
              this.getMainKeyboard('SELLER', webAppUrl)
            );
          } else {
            const ctx = await TelegramService.resolveChatRole(chatId, username);
            await this.sendMessageWithMarkup(
              token,
              chatId,
              `⚠️ *Xatolik:* ${this.escapeMarkdown(res.message)}\n\nQaytadan ulash uchun do‘kon boshqaruv panelingizdan yangi havola oling.`,
              this.getMainKeyboard(ctx.role, webAppUrl)
            );
          }
          return;
        }
      }

      // 1b. Handle shared phone contact for automatic customer/seller order notifications
      if (msg.contact?.phone_number) {
        if (msg.contact.user_id && msg.from?.id && msg.contact.user_id !== msg.from.id) {
          const ctx = await TelegramService.resolveChatRole(chatId, username);
          await this.sendMessageWithMarkup(
            token,
            chatId,
            `⚠️ Iltimos, faqat o‘zingizning shaxsiy telefon raqamingizni ulashing.`,
            this.getMainKeyboard(ctx.role, webAppUrl)
          );
          return;
        }
        const linkRes = await TelegramService.linkOrRegisterCustomerByPhone(
          chatId,
          msg.contact.phone_number,
          username,
          {
            firstName: msg.contact.first_name || msg.from?.first_name,
            lastName: msg.contact.last_name || msg.from?.last_name,
          }
        );
        const ctx = await TelegramService.resolveChatRole(chatId, username);
        if (linkRes.created) {
          await this.sendMessageWithMarkup(
            token,
            chatId,
            `✅ *Ro‘yxatdan o‘tdingiz va telefon raqamingiz ulandi!*\nEndi buyurtmalar berishingiz va buyurtma holatlarini shu botda kuzatishingiz mumkin.`,
            this.getMainKeyboard(ctx.role, webAppUrl)
          );
        } else if (linkRes.matchedCount > 0) {
          await this.sendMessageWithMarkup(
            token,
            chatId,
            `✅ *Telefon raqamingiz ulandi!*\nEndi buyurtmalaringiz holati va Yandex dastafka havolasi darhol shu botga keladi.`,
            this.getMainKeyboard(ctx.role, webAppUrl)
          );
          await this.sendMyOrders(token, chatId, username, ctx);
        } else {
          await this.sendMessageWithMarkup(
            token,
            chatId,
            `Telefon raqam formati noto‘g‘ri ko‘rindi. Pastdagi *"🔐 Kirish / Ro‘yxat"* tugmasini bosib Telegram yoki Google orqali ro‘yxatdan o‘tishingiz mumkin 👇`,
            this.getMainKeyboard(ctx.role, webAppUrl)
          );
        }
        return;
      }

      // Resolve current user's role context for all menu/button interactions
      const ctx = await TelegramService.resolveChatRole(chatId, username);

      // 2. Back to Main / Start command (role-specific menu)
      if (
        normalizedCmd === '/start' ||
        text === '⬅️ Ortga qaytish' ||
        lower.includes('ortga qaytish') ||
        lower === 'bosh menyu'
      ) {
        const results = await this.sendWelcomeMessage(token, chatId, firstName, ctx);
        return { handled: 'welcome', role: ctx.role, results };
      }

      // 2b. Admin-only commands & buttons
      if (
        normalizedCmd === '/admin' ||
        normalizedCmd === '/stats' ||
        text === '📊 Platforma statistikasi' ||
        text === '👨‍🍳 Sotuvchilarni tekshirish' ||
        text === '📦 Barcha buyurtmalar' ||
        text === '🚩 Shikoyatlar'
      ) {
        if (!ctx.isAdmin) {
          await this.sendMessageWithMarkup(
            token,
            chatId,
            `⛔ Ushbu bo‘lim faqat *Administrator* hisobiga ulangan foydalanuvchilar uchun.\nAgar siz admin bo‘lsangiz, avval Web App orqali Admin hisobingizga kiring — bot avtomatik ulanadi.`,
            this.getMainKeyboard(ctx.role, webAppUrl)
          );
          return;
        }
        if (text === '📊 Platforma statistikasi' || normalizedCmd === '/stats') {
          await TelegramAdminHandlers.sendAdminStats(token, chatId, webAppUrl);
        } else if (text === '📦 Barcha buyurtmalar') {
          await TelegramAdminHandlers.sendAdminOrders(token, chatId, webAppUrl, 1);
        } else if (text === '🚩 Shikoyatlar') {
          await TelegramAdminHandlers.sendAdminReports(token, chatId, webAppUrl);
        } else {
          await TelegramAdminHandlers.sendAdminSellers(token, chatId, webAppUrl, 'PENDING', 1);
        }
        return;
      }

      // 3. Prices section (sorted ascending / descending + custom budget/range filter)
      if (text === '📉 Eng arzonidan' || text === '📉 Arzondan qimmatga') {
        await this.sendPricesCatalog(token, chatId, { order: 'asc', sendCards: true });
        return;
      }
      if (text === '📈 Eng qimmatidan' || text === '📈 Qimmatdan arzonga') {
        await this.sendPricesCatalog(token, chatId, { order: 'desc', sendCards: true });
        return;
      }
      if (text === '💵 Narx belgilash' || lower.includes('narx belgilash')) {
        await this.promptPriceFilter(token, chatId);
        return;
      }

      // Parse typed price budget / range like "200000" or "100000-300000"
      const cleanedRangeText = text.replace(/\s+/g, '');
      const rangeMatch = cleanedRangeText.match(/^(\d{3,9})[-–—](\d{3,9})$/);
      if (rangeMatch) {
        const a = Number(rangeMatch[1]);
        const b = Number(rangeMatch[2]);
        await this.sendPricesCatalog(token, chatId, {
          order: 'asc',
          minPrice: Math.min(a, b),
          maxPrice: Math.max(a, b),
          sendCards: true,
        });
        return;
      }
      const singlePriceMatch = cleanedRangeText.match(/^(\d{4,9})$/);
      if (singlePriceMatch) {
        const maxPrice = Number(singlePriceMatch[1]);
        await this.sendPricesCatalog(token, chatId, {
          order: 'asc',
          maxPrice,
          sendCards: true,
        });
        return;
      }

      if (
        normalizedCmd === '/prices' ||
        text === '💰 Narxlar' ||
        text === '💰 Narxlarni ko‘rish' ||
        lower.includes('narx')
      ) {
        await this.sendPricesCatalog(token, chatId, { order: 'asc' });
        return;
      }

      // 4. All sweets / Products menu
      if (
        normalizedCmd === '/menu' ||
        text === '🍰 Shirinliklar' ||
        text === '🍰 Katalog & Narxlar' ||
        text === '🍰 Rasmlar bilan ko‘rish' ||
        lower.includes('shirinlik') ||
        lower.includes('katalog')
      ) {
        await this.sendProductsCatalog(token, chatId, { page: 1 });
        return;
      }

      // 5. My orders / Past orders / Seller incoming orders
      if (text === '📜 Oldingi buyurtmalar' || lower.includes('oldingi buyurtma')) {
        await this.sendMyOrders(token, chatId, username, ctx, 'history');
        return;
      }

      if (
        normalizedCmd === '/orders' ||
        text === '📦 Buyurtmalarim' ||
        text === '📥 Kelgan buyurtmalar' ||
        lower.includes('buyurtma')
      ) {
        await this.sendMyOrders(token, chatId, username, ctx, 'active');
        return;
      }

      // 6. Seller cabinet (ALL confectioners + seller controls)
      if (
        normalizedCmd === '/seller' ||
        text === '👨‍🍳 Qandolatchi kabineti' ||
        lower.includes('qandolatchi') ||
        lower.includes('sotuvchi')
      ) {
        await this.sendSellerMenu(token, chatId, 1, ctx);
        return;
      }

      // 7. Site & Login
      if (
        normalizedCmd === '/app' ||
        normalizedCmd === '/login' ||
        text === '🌐 Saytni ochish & Login' ||
        lower.includes('saytni ochish') ||
        lower.includes('ilovani ochish') ||
        lower.includes('login') ||
        lower.includes('kirish')
      ) {
        await this.sendSiteAndLoginMenu(token, chatId, ctx);
        return;
      }

      // 8. Help & About
      if (
        normalizedCmd === '/help' ||
        text === 'ℹ️ Bot haqida & Yordam' ||
        lower.includes('haqimizda') ||
        lower.includes('haqida') ||
        lower.includes('yordam')
      ) {
        await this.sendHelpMessage(token, chatId, ctx);
        return;
      }

      // 9. Search sweets by name/description/category if user typed a query (e.g. "napalion", "tort")
      if (text && !text.startsWith('/') && text.length >= 2 && text.length <= 60) {
        const found = await this.searchAndSendProducts(token, chatId, text, ctx);
        if (found) return;
      }

      // Default fallback returns role-specific main menu
      const results = await this.sendWelcomeMessage(token, chatId, firstName, ctx);
      return { handled: 'welcome', role: ctx.role, results };
    } else if (update.callback_query) {
      const cb = update.callback_query;
      const chatId = cb.message?.chat.id;
      const data = cb.data;

      if (!chatId || !data) return;

      if (chatId > 0) {
        await TelegramService.recordBotSubscriber({
          chatId,
          firstName: cb.from?.first_name,
          username: cb.from?.username,
        });
      }

      // Handle Seller order action callbacks directly inside Telegram
      if (
        data.startsWith('order_accept:') ||
        data.startsWith('order_reject:') ||
        data.startsWith('order_status:')
      ) {
        await this.handleSellerOrderCallback(token, cb, data);
        return;
      }

      // Handle Admin moderation/stats callbacks
      if (data.startsWith('admin_')) {
        const ctx = await TelegramService.resolveChatRole(chatId, cb.from?.username);
        const adminUser = ctx.users.find((u) => u.role === 'ADMIN');
        if (!ctx.isAdmin || !adminUser) {
          await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              callback_query_id: cb.id,
              text: '⛔ Faqat Administratorlar uchun ruxsat berilgan.',
              show_alert: true,
            }),
          }).catch(() => {});
          return;
        }
        await TelegramAdminHandlers.handleAdminCallback(
          token,
          cb.id,
          chatId,
          cb.message?.message_id,
          data,
          adminUser.id,
          webAppUrl
        );
        return;
      }

      await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callback_query_id: cb.id }),
      }).catch(() => {});

      const ctx = await TelegramService.resolveChatRole(chatId, cb.from?.username);

      if (data === 'open_menu') {
        await this.sendProductsCatalog(token, chatId, { page: 1 });
      } else if (data.startsWith('menu_page:')) {
        const [, pageStr, sellerIdRaw] = data.split(':');
        const page = Math.max(1, Number(pageStr) || 1);
        const sellerId = sellerIdRaw?.trim() || undefined;
        await this.sendProductsCatalog(token, chatId, { page, sellerId });
      } else if (data.startsWith('sellers_page:')) {
        const page = Math.max(1, Number(data.split(':')[1]) || 1);
        await this.sendSellerMenu(token, chatId, page, ctx);
      } else if (data === 'open_prices') {
        await this.sendPricesCatalog(token, chatId, { order: 'asc' });
      } else if (data === 'price_filter_prompt') {
        await this.promptPriceFilter(token, chatId);
      } else if (data.startsWith('price_range:')) {
        const [, minStr, maxStr, sortStr] = data.split(':');
        const minPrice = Number(minStr) > 0 ? Number(minStr) : undefined;
        const maxPrice = Number(maxStr) > 0 ? Number(maxStr) : undefined;
        const order: 'asc' | 'desc' = sortStr === 'desc' ? 'desc' : 'asc';
        await this.sendPricesCatalog(token, chatId, {
          order,
          minPrice,
          maxPrice,
          sendCards: true,
        });
      } else if (data.startsWith('seller_products:')) {
        const sellerId = data.replace('seller_products:', '').trim();
        await this.sendProductsCatalog(token, chatId, { sellerId, page: 1 });
      } else if (data === 'open_help') {
        await this.sendHelpMessage(token, chatId, ctx);
      } else if (data === 'open_main') {
        await this.sendWelcomeMessage(token, chatId, cb.from?.first_name || 'Mehmon', ctx);
      } else if (data === 'link_customer_notifications') {
        await this.sendMessageWithMarkup(
          token,
          chatId,
          `📲 *Buyurtma holati va Yandex link xabarlarini yoqish*\n\nSaytda ro‘yxatdan o‘tgan telefon raqamingizni ulash uchun quyidagi tugmani bosing (yoki Web App ichida Telegram / Google bilan kiring):`,
          {
            keyboard: [
              [{ text: '📱 Telefon raqamni ulash', request_contact: true }],
              [{ text: '⬅️ Ortga qaytish' }],
            ],
            resize_keyboard: true,
            one_time_keyboard: true,
          }
        );
      }
    }
  }

  private static buildSellerOrderInlineKeyboard(orderId: string, status: OrderStatus, webAppUrl: string) {
    if (status === 'COMPLETED' || status === 'REJECTED' || status === 'CANCELLED') {
      return {
        inline_keyboard: [
          [
            {
              text: '📋 Saytda buyurtmani ko‘rish',
              web_app: { url: `${webAppUrl}/seller/orders/${orderId}` },
            },
          ],
        ],
      };
    }

    if (status === 'READY') {
      return {
        inline_keyboard: [
          [
            {
              text: '🚚 Dastafka qilindi (Yandex link yuborish)',
              web_app: { url: `${webAppUrl}/seller/orders/${orderId}?dispatch=1` },
            },
          ],
          [{ text: '🎉 Topshirildi (Yakunlash)', callback_data: `order_status:${orderId}:COMPLETED` }],
          [
            {
              text: '📋 Saytda boshqarish',
              web_app: { url: `${webAppUrl}/seller/orders/${orderId}` },
            },
          ],
        ],
      };
    }

    if (status === 'OUT_FOR_DELIVERY') {
      return {
        inline_keyboard: [
          [{ text: '🎉 Topshirildi (Yakunlash)', callback_data: `order_status:${orderId}:COMPLETED` }],
          [
            {
              text: '📋 Saytda boshqarish',
              web_app: { url: `${webAppUrl}/seller/orders/${orderId}` },
            },
          ],
        ],
      };
    }

    if (status === 'PENDING') {
      return {
        inline_keyboard: [
          [
            { text: '✅ Qabul qilish', callback_data: `order_accept:${orderId}` },
            { text: '❌ Rad etish', callback_data: `order_reject:${orderId}` },
          ],
          [
            {
              text: '📋 Saytda boshqarish',
              web_app: { url: `${webAppUrl}/seller/orders/${orderId}` },
            },
          ],
        ],
      };
    }

    return {
      inline_keyboard: [
        [
          ...(status === 'ACCEPTED'
            ? [{ text: '👨‍🍳 Tayyorlanmoqda', callback_data: `order_status:${orderId}:PREPARING` }]
            : []),
          ...(status === 'ACCEPTED' || status === 'PREPARING'
            ? [{ text: '📦 Tayyor', callback_data: `order_status:${orderId}:READY` }]
            : []),
        ],
        [
          {
            text: '📋 Saytda boshqarish',
            web_app: { url: `${webAppUrl}/seller/orders/${orderId}` },
          },
        ],
      ],
    };
  }

  /**
   * Handles inline seller actions ("✅ Qabul qilish", "❌ Rad etish", and lifecycle transitions)
   */
  private static async handleSellerOrderCallback(
    token: string,
    cb: NonNullable<TelegramUpdate['callback_query']>,
    data: string
  ) {
    const chatId = cb.message?.chat.id;
    const messageId = cb.message?.message_id;
    if (!chatId) return;

    const answerCb = async (text: string, showAlert = false) => {
      await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callback_query_id: cb.id, text, show_alert: showAlert }),
      }).catch(() => {});
    };

    try {
      let orderId = '';
      let targetStatus: OrderStatus = 'ACCEPTED';
      let note = '';

      if (data.startsWith('order_accept:')) {
        orderId = data.replace('order_accept:', '').trim();
        targetStatus = 'ACCEPTED';
        note = 'Telegram bot orqali qabul qilindi';
      } else if (data.startsWith('order_reject:')) {
        orderId = data.replace('order_reject:', '').trim();
        targetStatus = 'REJECTED';
        note = 'Sotuvchi tomonidan Telegram orqali rad etildi';
      } else if (data.startsWith('order_status:')) {
        const [, id, statusStr] = data.split(':');
        orderId = id || '';
        targetStatus = statusStr as OrderStatus;
        note = `Telegram bot orqali holat ${targetStatus} ga o‘zgartirildi`;
      }

      const order = await prisma.order.findUnique({
        where: { id: orderId },
        include: {
          seller: {
            include: {
              user: {
                select: { telegramChatId: true },
              },
            },
          },
        },
      });

      if (!order) {
        await answerCb('Buyurtma topilmadi.', true);
        return;
      }

      const sellerChatId = order.seller.telegramChatId || order.seller.user?.telegramChatId;
      if (!sellerChatId || sellerChatId.toString() !== String(chatId)) {
        await answerCb('Bu buyurtmani faqat bog‘langan do‘kon egasi boshqara oladi.', true);
        return;
      }

      const webAppUrl = this.getWebAppBaseUrl();

      // If order status was already updated (e.g. from the web dashboard), sync the bot keyboard cleanly
      if (
        order.status &&
        (order.status === targetStatus ||
          (order.status !== 'PENDING' && (targetStatus === 'ACCEPTED' || targetStatus === 'REJECTED')))
      ) {
        const syncedKeyboard = this.buildSellerOrderInlineKeyboard(order.id, order.status, webAppUrl);
        if (messageId) {
          await fetch(`https://api.telegram.org/bot${token}/editMessageReplyMarkup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              message_id: messageId,
              reply_markup: syncedKeyboard,
            }),
          }).catch(() => {});
        }
        await answerCb(`Buyurtma #${order.orderNumber} allaqachon "${TelegramService.formatStatusUz(order.status)}" holatida.`);
        return;
      }

      const statusResult = await OrderService.updateOrderStatus(
        order.id,
        targetStatus,
        order.seller.userId,
        order.sellerId,
        false,
        targetStatus === 'REJECTED' ? { rejectionReason: note } : { sellerNotes: note }
      );

      const statusMessages: Record<string, string> = {
        ACCEPTED: `✅ Buyurtma #${order.orderNumber} qabul qilindi!`,
        PREPARING: `👨‍🍳 Buyurtma #${order.orderNumber} tayyorlanmoqda!`,
        READY: `📦 Buyurtma #${order.orderNumber} tayyor! Endi Dastafka (Yandex link) yuborish ruxsati ochildi.`,
        OUT_FOR_DELIVERY: `🚚 Buyurtma #${order.orderNumber} yetkazilmoqda!`,
        COMPLETED: `🎉 Buyurtma #${order.orderNumber} tugatildi!`,
        REJECTED: `❌ Buyurtma #${order.orderNumber} rad etildi.`,
      };

      const toastMsg = statusMessages[targetStatus] || `Holat yangilandi: ${targetStatus}`;
      await answerCb(toastMsg);

      const nextInlineKeyboard = this.buildSellerOrderInlineKeyboard(order.id, targetStatus, webAppUrl);

      if (messageId) {
        await fetch(`https://api.telegram.org/bot${token}/editMessageReplyMarkup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            message_id: messageId,
            reply_markup: nextInlineKeyboard,
          }),
        }).catch(() => {});
      }

      const clientNotifNote = (statusResult as any)?.telegramNotification?.delivered
        ? '\n📩 Mijozga ham Telegram bot orqali xabar yuborildi!'
        : '\nℹ️ Mijozning saytdagi "Buyurtmalarim" bo‘limida holat yangilandi.';

      await this.sendMessageWithMarkup(
        token,
        chatId,
        `${toastMsg}${clientNotifNote}`
      );
    } catch (err: any) {
      await answerCb(err?.message || 'Holatni yangilashda xatolik', true);
    }
  }

  /**
   * Sends role-aware primary Sweet CANDY Main Menu
   */
  private static async sendWelcomeMessage(
    token: string,
    chatId: number,
    firstName: string,
    ctx?: Awaited<ReturnType<typeof TelegramService.resolveChatRole>>
  ) {
    const webAppUrl = this.getWebAppBaseUrl();
    const roleCtx = ctx || (await TelegramService.resolveChatRole(chatId));
    const safeName = this.escapeMarkdown(firstName || 'Mehmon');

    let welcomeText = '';
    let inlineMarkup: any = {};

    if (roleCtx.role === 'ADMIN') {
      welcomeText =
        `🛡️ *Sweet CANDY — Administrator Kabineti*\n\n` +
        `Assalomu alaykum, *${safeName}*! Siz Admin sifatida ulangansiz.\n\n` +
        `• *👨‍🍳 Sotuvchilarni tekshirish* (/admin) — Yangi do‘konlarni tasdiqlash yoki rad etish\n` +
        `• *📊 Platforma statistikasi* (/stats) — Foydalanuvchilar, buyurtmalar va tushum\n` +
        `• *📦 Barcha buyurtmalar* — Platformadagi barcha buyurtmalarni nazorat qilish\n` +
        `• *🚩 Shikoyatlar* — Foydalanuvchi murojaatlarini hal qilish\n` +
        `• *🍰 Shirinliklar / 💰 Narxlar* — Katalog va narxlarni ko‘rish`;

      inlineMarkup = {
        inline_keyboard: [
          [
            { text: '🛡️ Admin Panel (Web App)', web_app: { url: `${webAppUrl}/admin` } },
            { text: '⏳ Sotuvchilarni tekshirish', callback_data: 'admin_sellers:PENDING:1' },
          ],
          [
            { text: '📦 Barcha buyurtmalar', callback_data: 'admin_orders:1' },
            { text: '🚩 Shikoyatlar', callback_data: 'admin_reports' },
          ],
          [
            { text: '🍰 Shirinliklar', callback_data: 'open_menu' },
            { text: '💰 Narxlar', callback_data: 'open_prices' },
          ],
        ],
      };
    } else if (roleCtx.role === 'SELLER') {
      const storeName = roleCtx.sellerProfile?.storeName
        ? ` (*${this.escapeMarkdown(roleCtx.sellerProfile.storeName)}*)`
        : '';
      const approvalText =
        roleCtx.sellerProfile?.approvalStatus === 'APPROVED'
          ? '✅ Tasdiqlangan do‘kon'
          : '⏳ Admin tekshiruvida';

      welcomeText =
        `👨‍🍳 *Sweet CANDY — Qandolatchi Kabineti${storeName}*\n` +
        `📌 Holat: ${approvalText}\n\n` +
        `Assalomu alaykum, *${safeName}*! Do‘koningizni boshqarish bo‘limlari:\n` +
        `• *📥 Kelgan buyurtmalar* (/orders) — Buyurtmalarni qabul qilish va Yandex link yuborish\n` +
        `• *➕ Shirinlik qo‘shish* — Yangi tort/shirinlik joylash\n` +
        `• *📊 Sotuvchi Paneli* — Daromad va do‘kon statistikasi\n` +
        `• *🍰 Katalog & Narxlar* — Platforma mahsulotlari`;

      inlineMarkup = {
        inline_keyboard: [
          [
            { text: '📊 Sotuvchi Paneli (Web App)', web_app: { url: `${webAppUrl}/seller/dashboard` } },
            { text: '➕ Shirinlik qo‘shish', web_app: { url: `${webAppUrl}/seller/products/new` } },
          ],
          [
            { text: '📦 Kelgan buyurtmalar', web_app: { url: `${webAppUrl}/seller/orders` } },
            { text: '🍰 Katalog', callback_data: 'open_menu' },
          ],
        ],
      };
    } else if (roleCtx.role === 'CUSTOMER') {
      welcomeText =
        `🍭 *Sweet CANDY — Xaridor Kabineti*\n\n` +
        `Assalomu alaykum, *${safeName}*! Akkauntingiz botga ulangan.\n\n` +
        `• *🍰 Shirinliklar* (/menu) — Tortlar va pishiriqlar katalogi\n` +
        `• *💰 Narxlar* (/prices) — Narx va byudjet bo‘yicha tanlash\n` +
        `• *📦 Buyurtmalarim* (/orders) — Buyurtma holati va Yandex dastafka\n` +
        `• *🛒 Savatcha / Sayt* — Web App orqali tezkor buyurtma`;

      inlineMarkup = {
        inline_keyboard: [
          [
            { text: '🚀 Saytni ochish (Web App)', web_app: { url: webAppUrl } },
            { text: '🛒 Savatcha', web_app: { url: `${webAppUrl}/cart` } },
          ],
          [
            { text: '🍰 Shirinliklar', callback_data: 'open_menu' },
            { text: '💰 Narxlar', callback_data: 'open_prices' },
          ],
        ],
      };
    } else {
      welcomeText =
        `🍭 *Sweet CANDY — Shirinliklar va Tortlar Platformasi*\n\n` +
        `Assalomu alaykum, *${safeName}*! Sweet CANDY rasmiy Telegram botiga xush kelibsiz.\n\n` +
        `📲 *Tezkor kirish:* Saytni ochib *Telegram* yoki *Google* hisobingiz bilan 1 soniyada ro‘yxatdan o‘ting — bot akkauntingizga avtomatik ulanadi!\n\n` +
        `ℹ️ *Bot haqida ma’lumot va bo‘limlar:*\n` +
        `• *🍰 Shirinliklar* (/menu) — Barcha shirinliklar rasm va tarkibi bilan\n` +
        `• *💰 Narxlar* (/prices) — Narxlar va byudjet bo‘yicha qidiruv\n` +
        `• *📦 Buyurtmalarim* (/orders) — Buyurtmalar holatini kuzatish\n` +
        `• *👨‍🍳 Qandolatchi kabineti* (/seller) — Qandolatchilar va do‘kon boshqaruvi\n` +
        `• *🌐 Saytni ochish & Login* (/app) — Telegram va Google orqali kirish`;

      inlineMarkup = {
        inline_keyboard: [
          [
            { text: '🚀 Saytni ochish (Web App)', web_app: { url: webAppUrl } },
            { text: '🔐 Telegram / Google kirish', web_app: { url: `${webAppUrl}/login` } },
          ],
          [
            { text: '📝 Ro‘yxatdan o‘tish', web_app: { url: `${webAppUrl}/register` } },
            { text: '📱 Raqamni ulash', callback_data: 'link_customer_notifications' },
          ],
          [
            { text: '🍰 Shirinliklar', callback_data: 'open_menu' },
            { text: '💰 Narxlar', callback_data: 'open_prices' },
          ],
        ],
      };
    }

    const r1 = await this.sendMessageWithMarkup(token, chatId, welcomeText, inlineMarkup);
    const r2 = await this.sendMessageWithMarkup(
      token,
      chatId,
      '👇 Pastdagi menyudan kerakli bo‘limni tanlang:',
      this.getMainKeyboard(roleCtx.role, webAppUrl)
    );
    return [r1, r2];
  }

  /**
   * Sends Site & Login section with contextual bottom buttons
   */
  private static async sendSiteAndLoginMenu(
    token: string,
    chatId: number,
    ctx?: Awaited<ReturnType<typeof TelegramService.resolveChatRole>>
  ) {
    const webAppUrl = this.getWebAppBaseUrl();
    const role = ctx?.role || 'GUEST';
    const text =
      `🌐 *Saytni ochish va Tizimga kirish*\n\n` +
      `Sayt orqali to‘liq katalogni ko‘rishingiz, *Telegram* yoki *Google* hisobingiz bilan kirishingiz va ro‘yxatdan o‘tishingiz mumkin (bot avtomatik ulanadi):`;

    const inlineMarkup = {
      inline_keyboard: [
        [
          { text: '🚀 Saytni ochish (Web App)', web_app: { url: webAppUrl } },
          { text: '🔐 Kirish (Telegram / Google)', web_app: { url: `${webAppUrl}/login` } },
        ],
        [
          { text: '🛍️ Xaridor sifatida ro‘yxat', web_app: { url: `${webAppUrl}/register/customer` } },
          { text: '👨‍🍳 Do‘kon ochish', web_app: { url: `${webAppUrl}/register/seller` } },
        ],
      ],
    };

    await this.sendMessageWithMarkup(token, chatId, text, inlineMarkup);
    await this.sendMessageWithMarkup(
      token,
      chatId,
      'Sayt va kirish bo‘limi tugmalari 👇',
      role === 'GUEST' ? this.getSiteLoginKeyboard(webAppUrl) : this.getMainKeyboard(role, webAppUrl)
    );
  }

  /**
   * Formats product availability status in clear Uzbek
   */
  private static formatAvailabilityUz(status?: string): string {
    switch (status) {
      case 'AVAILABLE':
        return '✅ Sotuvda mavjud';
      case 'PRE_ORDER_ONLY':
        return '📅 Buyurtma asosida tayyorlanadi';
      case 'OUT_OF_STOCK':
        return '⏳ Vaqtincha tugagan';
      default:
        return '✅ Sotuvda';
    }
  }

  /**
   * Builds full Uzbek product card text with every site field
   */
  private static buildProductDetailsText(prod: any): string {
    const formattedPrice = Number(prod.price).toLocaleString('ru-RU');
    const currency = prod.currency || 'UZS';
    const prepTime = prod.preparationTimeHours ? `${prod.preparationTimeHours} soat` : 'Darhol';
    const categoryName = prod.category?.name ? this.escapeMarkdown(prod.category.name) : null;
    const statusLabel = this.formatAvailabilityUz(prod.availabilityStatus);

    const specs: string[] = [];
    if (prod.portionSize) specs.push(`🍽️ Porsiya: ${this.escapeMarkdown(prod.portionSize)}`);
    if (prod.weightGrams) specs.push(`⚖️ Og‘irligi: ${prod.weightGrams} g`);
    if (prod.minimumQuantity && Number(prod.minimumQuantity) > 1) {
      specs.push(`📦 Min. buyurtma: ${prod.minimumQuantity} dona`);
    }

    const ingredientsText =
      Array.isArray(prod.ingredients) && prod.ingredients.length > 0
        ? prod.ingredients
            .map((ing: any) => `${this.escapeMarkdown(ing.name)}${ing.isAllergen ? ' (⚠️ allergen)' : ''}`)
            .join(', ')
        : '';

    const sellerName = prod.seller?.storeName ? this.escapeMarkdown(prod.seller.storeName) : 'Sweet CANDY';
    const sellerLocation = [prod.seller?.city, prod.seller?.serviceArea]
      .filter(Boolean)
      .map((v: string) => this.escapeMarkdown(v))
      .join(', ');
    const sellerPhone =
      prod.seller?.showPublicPhone && prod.seller?.publicPhone
        ? this.escapeMarkdown(prod.seller.publicPhone)
        : '';
    const ratingVal = Number(prod.ratingAverage || 0);

    return (
      `🍰 *${this.escapeMarkdown(prod.name)}*\n` +
      (categoryName ? `📂 *Bo‘lim:* ${categoryName}\n` : '') +
      `💰 *Narxi:* *${formattedPrice} ${currency}*\n` +
      `📌 *Holat:* ${statusLabel}\n` +
      `⏱️ *Tayyorlanish vaqti:* ${prepTime}\n` +
      (specs.length > 0 ? `${specs.join(' • ')}\n` : '') +
      (ratingVal > 0 ? `⭐ *Reyting:* ${ratingVal.toFixed(1)} (${prod.ratingCount || 0} ta baho)\n` : '') +
      (ingredientsText ? `🥣 *Tarkibi:* ${ingredientsText}\n` : '') +
      (prod.description ? `\n📝 *Batafsil:* ${this.escapeMarkdown(prod.description)}\n` : '') +
      `\n🏪 *Qandolatchi:* ${sellerName}` +
      (sellerLocation ? ` (${sellerLocation})` : '') +
      (sellerPhone ? `\n📞 *Aloqa:* ${sellerPhone}` : '')
    );
  }

  /**
   * Sends a single rich product card with its uploaded photo and full details
   */
  private static async sendProductCard(token: string, chatId: number, prod: any, webAppUrl: string) {
    const rawImageUrl =
      prod.images && prod.images.length > 0
        ? prod.images[0].url
        : prod.seller?.logoUrl || prod.seller?.coverImageUrl || null;

    const fullText = this.buildProductDetailsText(prod);
    const sellerSlug = prod.seller?.slug || prod.seller?.id;

    const inlineKeyboard = {
      inline_keyboard: [
        [
          {
            text: '🛒 Buyurtma berish',
            web_app: { url: `${webAppUrl}/products/${prod.id}` },
          },
          ...(sellerSlug
            ? [
                {
                  text: '🏪 Do‘kon',
                  web_app: { url: `${webAppUrl}/sellers/${sellerSlug}` },
                },
              ]
            : []),
        ],
        [
          {
            text: '🛍️ To‘liq menyuni ko‘rish',
            web_app: { url: `${webAppUrl}/explore` },
          },
        ],
      ],
    };

    if (rawImageUrl) {
      await this.sendPhoto(token, chatId, rawImageUrl, fullText, inlineKeyboard);
    } else {
      await this.sendLongMessageWithMarkup(token, chatId, fullText, inlineKeyboard);
    }
  }

  /**
   * Prompts user to pick or type a custom price range/budget
   */
  private static async promptPriceFilter(token: string, chatId: number) {
    const pricesKeyboard = this.getPricesKeyboard();
    const text =
      `💵 *Shirinlik narxini belgilash va saralash*\n\n` +
      `Quyidagi tayyor narx oraliqlaridan birini bosing yoki chatga o‘zingiz istagan narx chegarasini yozib yuboring:\n` +
      `• Masalan: \`200000\` (200 000 UZS gacha bo‘lgan shirinliklar)\n` +
      `• Yoki oraliq: \`100000-350000\` (100 mingdan 350 minggacha)\n\n` +
      `Barcha mos shirinliklar eng arzonidan balandiga qarab rasmi va to‘liq ma’lumoti bilan chiqariladi 👇`;

    await this.sendMessageWithMarkup(token, chatId, text, {
      inline_keyboard: [
        [
          { text: '📉 Eng arzon -> Qimmat', callback_data: 'price_range:0:0:asc' },
          { text: '📈 Eng qimmat -> Arzon', callback_data: 'price_range:0:0:desc' },
        ],
        [
          { text: '💵 150 000 gacha', callback_data: 'price_range:0:150000:asc' },
          { text: '💵 150 000 – 300 000', callback_data: 'price_range:150000:300000:asc' },
        ],
        [
          { text: '💵 300 000 – 600 000', callback_data: 'price_range:300000:600000:asc' },
          { text: '💎 600 000+', callback_data: 'price_range:600000:0:asc' },
        ],
      ],
    });
    await this.sendMessageWithMarkup(token, chatId, 'Narxlar bo‘limi (4 ta tugma) 👇', pricesKeyboard);
  }

  /**
   * Sends ALL sweets sorted by price (lowest->highest by default) with budget filter controls
   */
  private static async sendPricesCatalog(
    token: string,
    chatId: number,
    options?: {
      order?: 'asc' | 'desc';
      minPrice?: number;
      maxPrice?: number;
      sendCards?: boolean;
    }
  ) {
    const webAppUrl = this.getWebAppBaseUrl();
    const pricesKeyboard = this.getPricesKeyboard();
    const order: 'asc' | 'desc' = options?.order || 'asc';
    const minPrice = options?.minPrice;
    const maxPrice = options?.maxPrice;

    try {
      const where: any = {
        isHiddenByAdmin: false,
        availabilityStatus: { not: 'UNAVAILABLE' },
        seller: {
          approvalStatus: { notIn: ['REJECTED', 'SUSPENDED'] },
          user: { status: 'ACTIVE' },
        },
      };

      if (minPrice !== undefined || maxPrice !== undefined) {
        where.price = {};
        if (minPrice !== undefined) where.price.gte = minPrice;
        if (maxPrice !== undefined) where.price.lte = maxPrice;
      }

      const products = await prisma.product.findMany({
        where,
        include: {
          seller: true,
          category: true,
          ingredients: true,
          images: {
            orderBy: [{ isCover: 'desc' }, { displayOrder: 'asc' }],
          },
        },
        orderBy: { price: order },
        take: 100,
      });

      const rangeText =
        minPrice !== undefined && maxPrice !== undefined
          ? ` (${minPrice.toLocaleString('ru-RU')} – ${maxPrice.toLocaleString('ru-RU')} UZS)`
          : maxPrice !== undefined
            ? ` (${maxPrice.toLocaleString('ru-RU')} UZS gacha)`
            : minPrice !== undefined
              ? ` (${minPrice.toLocaleString('ru-RU')} UZS dan yuqori)`
              : '';

      if (!products || products.length === 0) {
        await this.sendMessageWithMarkup(
          token,
          chatId,
          `💰 *Shirinliklar narxlari${rangeText}*\n\nUshbu narx oralig‘ida faol shirinlik topilmadi. Boshqa narx yozib ko‘ring yoki barchasini ko‘rish tugmasini bosing.`,
          {
            inline_keyboard: [
              [{ text: '📉 Barchasini ko‘rish (Arzondan qimmatga)', callback_data: 'price_range:0:0:asc' }],
              [{ text: '🧁 Saytni ochish (Web App)', web_app: { url: `${webAppUrl}/explore` } }],
              [{ text: '➕ Shirinlik qo‘shish', web_app: { url: `${webAppUrl}/seller/products/new` } }],
            ],
          }
        );
        await this.sendMessageWithMarkup(token, chatId, 'Narxlar bo‘limi tugmalari 👇', pricesKeyboard);
        return;
      }

      const sortLabel = order === 'asc' ? 'Eng pastdan balandga' : 'Eng balanddan pastga';
      const lines = products.map((prod, idx) => {
        const formattedPrice = Number(prod.price).toLocaleString('ru-RU');
        const prep = prod.preparationTimeHours ? `${prod.preparationTimeHours} soat` : 'Darhol';
        const cat = prod.category?.name ? ` • 📂 ${this.escapeMarkdown(prod.category.name)}` : '';
        return (
          `${idx + 1}. 🍰 *${this.escapeMarkdown(prod.name)}* — *${formattedPrice} ${prod.currency || 'UZS'}*\n` +
          `   🏪 ${this.escapeMarkdown(prod.seller?.storeName || 'Sweet CANDY')}${cat} • ⏱️ ${prep}`
        );
      });

      const priceText =
        `💰 *Shirinliklar va narxlar${rangeText} (${sortLabel}, ${products.length} ta):*\n\n` +
        `${lines.join('\n\n')}\n\n` +
        `💡 Istagan narx chegarangizni chatga yozishingiz mumkin (masalan: \`250000\` yoki \`100000-350000\`).`;

      await this.sendLongMessageWithMarkup(token, chatId, priceText, {
        inline_keyboard: [
          [
            { text: '📉 Eng arzon -> Qimmat', callback_data: 'price_range:0:0:asc' },
            { text: '📈 Eng qimmat -> Arzon', callback_data: 'price_range:0:0:desc' },
          ],
          [
            { text: '💵 150 minggacha', callback_data: 'price_range:0:150000:asc' },
            { text: '💵 150–300 ming', callback_data: 'price_range:150000:300000:asc' },
          ],
          [
            { text: '💵 300–600 ming', callback_data: 'price_range:300000:600000:asc' },
            { text: '💎 600 ming+', callback_data: 'price_range:600000:0:asc' },
          ],
          [
            { text: '🍰 Rasmlari bilan ko‘rish', callback_data: 'open_menu' },
            { text: '🛒 Saytda buyurtma', web_app: { url: `${webAppUrl}/explore` } },
          ],
        ],
      });

      // When user explicitly filters by a custom price/budget, also send matching sweets with photo & full details (capped at 6 to avoid flood limits)
      if (options?.sendCards) {
        for (const prod of products.slice(0, 6)) {
          await this.sendProductCard(token, chatId, prod, webAppUrl);
        }
      }

      await this.sendMessageWithMarkup(token, chatId, 'Narxlar bo‘limi tugmalari 👇', pricesKeyboard);
    } catch (err: any) {
      console.error('Error fetching prices for Telegram bot:', err);
      await this.sendMessageWithMarkup(token, chatId, `Narxlarni yuklashda xatolik yuz berdi. Sayt: ${webAppUrl}/explore`, pricesKeyboard);
    }
  }

  /**
   * Sends paginated products (5 per page) with uploaded photos & ALL site details
   */
  private static async sendProductsCatalog(
    token: string,
    chatId: number,
    options?: { sellerId?: string; page?: number }
  ) {
    const webAppUrl = this.getWebAppBaseUrl();
    const productsKeyboard = this.getProductsKeyboard(webAppUrl);
    const page = Math.max(1, options?.page || 1);
    const pageSize = 5;
    const sellerId = options?.sellerId;

    try {
      const where: any = {
        isHiddenByAdmin: false,
        availabilityStatus: { not: 'UNAVAILABLE' },
        ...(sellerId ? { sellerId } : {}),
        seller: {
          approvalStatus: { notIn: ['REJECTED', 'SUSPENDED'] },
          user: { status: 'ACTIVE' },
        },
      };

      const rawProducts = await prisma.product.findMany({
        where,
        include: {
          seller: true,
          category: true,
          ingredients: true,
          images: {
            orderBy: [{ isCover: 'desc' }, { displayOrder: 'asc' }],
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize + 1,
      });

      const hasNextPage = rawProducts.length > pageSize;
      const products = rawProducts.slice(0, pageSize);

      if (!products || products.length === 0) {
        await this.sendMessage(
          token,
          chatId,
          `🧁 *Hozircha shirinliklar ro‘yxati bo‘sh.*\n\nBarcha shirinliklarni ko‘rish uchun ilovani oching:`,
          {
            inline_keyboard: [
              [{ text: '🛍️ Ilovani ochish (Web App)', web_app: { url: `${webAppUrl}/explore` } }],
            ],
          }
        );
        await this.sendMessageWithMarkup(token, chatId, 'Shirinliklar bo‘limi tugmalari 👇', productsKeyboard);
        return;
      }

      const titlePrefix =
        sellerId && products[0]?.seller?.storeName
          ? `🏪 *"${this.escapeMarkdown(products[0].seller.storeName)}" shirinliklari (${products.length} ta):*`
          : `✨ *Saytdagi shirinliklar (Sahifa ${page}):*`;

      await this.sendMessage(
        token,
        chatId,
        `${titlePrefix}\nHar bir shirinlikning rasmi, tarkibi, narxi va tayyorlanish ma’lumotlari 👇`
      );

      for (const prod of products) {
        await this.sendProductCard(token, chatId, prod, webAppUrl);
      }

      const navRow: any[] = [];
      if (page > 1) {
        navRow.push({ text: '⬅️ Oldingi', callback_data: `menu_page:${page - 1}:${sellerId || ''}` });
      }
      if (hasNextPage) {
        navRow.push({
          text: `➡️ Keyingi (${page + 1}-sahifa)`,
          callback_data: `menu_page:${page + 1}:${sellerId || ''}`,
        });
      }

      if (navRow.length > 0) {
        await this.sendMessageWithMarkup(token, chatId, `Sahifa ${page} — ko‘proq ko‘rish 👇`, {
          inline_keyboard: [
            navRow,
            [{ text: '🛍️ To‘liq katalog (Sayt)', web_app: { url: `${webAppUrl}/explore` } }],
          ],
        });
      }

      await this.sendMessageWithMarkup(
        token,
        chatId,
        'Shirinliklar bo‘limi tugmalari 👇',
        productsKeyboard
      );
    } catch (err: any) {
      console.error('Error fetching products for Telegram bot:', err);
      await this.sendMessageWithMarkup(
        token,
        chatId,
        `Xatolik yuz berdi. Iltimos, ilovani oching: ${webAppUrl}`,
        productsKeyboard
      );
    }
  }

  /**
   * Searches website sweets by query text and sends matching cards with photos
   */
  private static async searchAndSendProducts(
    token: string,
    chatId: number,
    query: string,
    ctx?: Awaited<ReturnType<typeof TelegramService.resolveChatRole>>
  ): Promise<boolean> {
    const webAppUrl = this.getWebAppBaseUrl();
    try {
      const products = await prisma.product.findMany({
        where: {
          isHiddenByAdmin: false,
          availabilityStatus: { not: 'UNAVAILABLE' },
          seller: {
            approvalStatus: { notIn: ['REJECTED', 'SUSPENDED'] },
            user: { status: 'ACTIVE' },
          },
          OR: [
            { name: { contains: query, mode: 'insensitive' } },
            { description: { contains: query, mode: 'insensitive' } },
            { category: { name: { contains: query, mode: 'insensitive' } } },
            { seller: { storeName: { contains: query, mode: 'insensitive' } } },
          ],
        },
        include: {
          seller: true,
          category: true,
          ingredients: true,
          images: {
            orderBy: [{ isCover: 'desc' }, { displayOrder: 'asc' }],
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        take: 5,
      });

      if (!products || products.length === 0) {
        return false;
      }

      await this.sendMessage(
        token,
        chatId,
        `🔍 *"${this.escapeMarkdown(query)}" bo‘yicha topilgan shirinliklar (${products.length} ta):*`
      );

      for (const prod of products) {
        await this.sendProductCard(token, chatId, prod, webAppUrl);
      }

      await this.sendMessageWithMarkup(
        token,
        chatId,
        'Yana shirinlik qidirishingiz yoki menyudan tanlashingiz mumkin 👇',
        this.getMainKeyboard(ctx?.role || 'GUEST', webAppUrl)
      );
      return true;
    } catch {
      return false;
    }
  }

  private static formatOrderPlacedTimestamp(dateValue?: Date | string | null): string {
    const dt = dateValue ? new Date(dateValue) : new Date();
    const safeDate = Number.isNaN(dt.getTime()) ? new Date() : dt;
    // Format consistently in Asia/Tashkent (UTC+5) as DD.MM.YYYY, HH:mm:ss
    const tashkent = new Date(safeDate.getTime() + 5 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const dd = pad(tashkent.getUTCDate());
    const mm = pad(tashkent.getUTCMonth() + 1);
    const yyyy = tashkent.getUTCFullYear();
    const hh = pad(tashkent.getUTCHours());
    const min = pad(tashkent.getUTCMinutes());
    const ss = pad(tashkent.getUTCSeconds());
    return `${dd}.${mm}.${yyyy}, ${hh}:${min}:${ss}`;
  }

  /**
   * Sends active or past orders linked to this Telegram user with full timestamp (date, year, time & seconds).
   */
  private static async sendMyOrders(
    token: string,
    chatId: number,
    telegramUsername?: string,
    ctx?: Awaited<ReturnType<typeof TelegramService.resolveChatRole>>,
    mode: 'active' | 'history' = 'active'
  ) {
    const webAppUrl = this.getWebAppBaseUrl();
    const roleCtx = ctx || (await TelegramService.resolveChatRole(chatId, telegramUsername));
    const ordersKeyboard = this.getOrdersKeyboard(webAppUrl, roleCtx.role);
    const activeStatuses: OrderStatus[] = ['PENDING', 'ACCEPTED', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY'];
    const pastStatuses: OrderStatus[] = ['COMPLETED', 'REJECTED', 'CANCELLED'];
    const targetStatuses = mode === 'history' ? pastStatuses : activeStatuses;

    try {
      const userIds = roleCtx.users.map((u) => u.id);
      const linkedSeller = roleCtx.sellerProfile;

      if (userIds.length > 0 || linkedSeller) {
        const orClauses: any[] = [];
        if (userIds.length > 0) orClauses.push({ customerId: { in: userIds } });
        if (linkedSeller) orClauses.push({ sellerId: linkedSeller.id });

        const orders = await prisma.order.findMany({
          where: {
            OR: orClauses,
            status: { in: targetStatuses },
          },
          include: {
            seller: true,
            items: {
              include: {
                product: {
                  include: {
                    images: { orderBy: [{ isCover: 'desc' }, { displayOrder: 'asc' }], take: 1 },
                  },
                },
              },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        });

        if (orders.length === 0) {
          const emptyText =
            mode === 'history'
              ? `📜 *Oldingi buyurtmalaringiz hozircha yo‘q.*\n\nFaol buyurtmalaringizni ko‘rish uchun *"📦 Buyurtmalarim"* tugmasini bosing.`
              : linkedSeller
                ? `📦 *Hozircha faol buyurtmalar yo‘q.*\n\nOldingi buyurtmalarni ko‘rish uchun pastdagi *"📜 Oldingi buyurtmalar"* tugmasidan yoki sotuvchi panelidan foydalanishingiz mumkin:`
                : `📦 *Hozirda faol buyurtmalaringiz yo‘q.*\n\nOldingi yakunlangan buyurtmalaringizni ko‘rish uchun pastdagi *"📜 Oldingi buyurtmalar"* tugmasini bosing 👇`;

          await this.sendMessageWithMarkup(
            token,
            chatId,
            emptyText,
            {
              inline_keyboard: linkedSeller
                ? [
                    [{ text: '📊 Sotuvchi Paneli', web_app: { url: `${webAppUrl}/seller/dashboard` } }],
                    [{ text: '➕ Shirinlik qo‘shish', web_app: { url: `${webAppUrl}/seller/products/new` } }],
                  ]
                : [
                    [{ text: '🍰 Shirinliklarni ko‘rish', callback_data: 'open_menu' }],
                    [{ text: '🛍️ Saytda buyurtma berish', web_app: { url: `${webAppUrl}/explore` } }],
                  ],
            }
          );
          await this.sendMessageWithMarkup(token, chatId, 'Buyurtmalar bo‘limi tugmalari 👇', ordersKeyboard);
          return;
        }

        await this.sendMessage(
          token,
          chatId,
          mode === 'history'
            ? `📜 *Oldingi buyurtmalaringiz (${orders.length} ta):*\nTugallangan va bekor qilingan buyurtmalar 👇`
            : `📦 *Faol buyurtmalaringiz (${orders.length} ta):*\nHar bir buyurtma qachon qilingani, tarkibi va holati bilan 👇`
        );

        for (const ord of orders) {
          const isSellerIncoming = Boolean(linkedSeller && ord.sellerId === linkedSeller.id);
          const statusTxt = TelegramService.formatStatusUz(ord.status);
          const placedAtTxt = this.formatOrderPlacedTimestamp(ord.createdAt || ord.requestedDate);
          const itemsLines = ord.items
            .map((item) => {
              const unit = Number(item.unitPriceSnapshot ?? Number(item.lineTotal) / Math.max(1, item.quantity));
              return `• ${this.escapeMarkdown(item.productNameSnapshot)} x${item.quantity} × ${unit.toLocaleString('ru-RU')} = ${Number(item.lineTotal).toLocaleString('ru-RU')} ${ord.currency}`;
            })
            .join('\n');

          const formattedDate = new Date(ord.requestedDate).toLocaleDateString('uz-UZ', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          });

          const caption =
            `${isSellerIncoming ? '📥 *KELGAN BUYURTMA*' : '📦 *BUYURTMA*'} *#${this.escapeMarkdown(ord.orderNumber)}*\n` +
            `📌 *Holati:* *${statusTxt}*\n` +
            `🕒 *Buyurtma qilingan vaqt:* ${this.escapeMarkdown(placedAtTxt)}\n` +
            `🏪 *Do‘kon:* ${this.escapeMarkdown(ord.seller.storeName)}` +
            (ord.seller.publicPhone ? ` (${this.escapeMarkdown(ord.seller.publicPhone)})` : '') + `\n` +
            `👤 *Xaridor:* ${this.escapeMarkdown(ord.customerName)} (${this.escapeMarkdown(ord.customerPhone)})\n\n` +
            `🍰 *Tarkibi:*\n${itemsLines}\n\n` +
            `📅 *Yetkazish sana va vaqti:* ${this.escapeMarkdown(formattedDate)} (${this.escapeMarkdown(ord.requestedTime)})\n` +
            `🚚 *Usul:* ${ord.deliveryType === 'DELIVERY' ? 'Yetkazib berish' : 'Olib ketish'}` +
            (ord.deliveryAddress ? `\n📍 *Manzil:* ${this.escapeMarkdown(ord.deliveryAddress)}` : '') +
            `\n💰 *Jami:* *${Number(ord.total).toLocaleString('ru-RU')} ${ord.currency}*` +
            (ord.customerMessage ? `\n📝 *Izoh:* _${this.escapeMarkdown(ord.customerMessage)}_` : '') +
            (ord.rejectionReason ? `\n❌ *Sabab:* _${this.escapeMarkdown(ord.rejectionReason)}_` : '') +
            (ord.trackingUrl ? `\n\n📍 *Yandex yetkazib berish:* ${ord.trackingUrl}` : '');

          const inlineRows: any[] = [];
          if (isSellerIncoming) {
            if (ord.status === 'PENDING') {
              inlineRows.push([
                { text: '✅ Qabul qilish', callback_data: `order_accept:${ord.id}` },
                { text: '❌ Rad etish', callback_data: `order_reject:${ord.id}` },
              ]);
            } else if (ord.status === 'ACCEPTED') {
              inlineRows.push([
                { text: '👨‍🍳 Tayyorlanmoqda', callback_data: `order_status:${ord.id}:PREPARING` },
                { text: '📦 Tayyor', callback_data: `order_status:${ord.id}:READY` },
              ]);
            } else if (ord.status === 'PREPARING') {
              inlineRows.push([{ text: '📦 Tayyor', callback_data: `order_status:${ord.id}:READY` }]);
            } else if (ord.status === 'READY') {
              inlineRows.push([
                {
                  text: '🚚 Dastafka qilindi (Yandex link)',
                  web_app: { url: `${webAppUrl}/seller/orders/${ord.id}?dispatch=1` },
                },
              ]);
            }
            inlineRows.push([
              { text: '📋 Buyurtmani boshqarish', web_app: { url: `${webAppUrl}/seller/orders/${ord.id}` } },
            ]);
          } else {
            if (ord.trackingUrl && /^https?:\/\//i.test(ord.trackingUrl)) {
              inlineRows.push([{ text: '📍 Yandex xaritadan kuzatish', url: ord.trackingUrl }]);
            }
            inlineRows.push([
              { text: '📋 Buyurtma tafsiloti (Sayt)', web_app: { url: `${webAppUrl}/account/orders/${ord.id}` } },
            ]);
          }

          const firstImageUrl =
            ord.items[0]?.productImageSnapshot ||
            ord.items[0]?.product?.images?.[0]?.url ||
            ord.seller?.logoUrl ||
            null;

          if (firstImageUrl) {
            await this.sendPhoto(token, chatId, firstImageUrl, caption, { inline_keyboard: inlineRows });
          } else {
            await this.sendLongMessageWithMarkup(token, chatId, caption, { inline_keyboard: inlineRows });
          }
        }
      } else {
        const text =
          `📦 *Sizning buyurtmalaringiz*\n\n` +
          `Buyurtmalaringizni ko‘rish va Telegram bildirishnomalarni yoqish uchun saytga *Telegram* yoki *Google* bilan kiring, yoki telefon raqamingizni ulang:`;

        const inlineMarkup = {
          inline_keyboard: [
            [{ text: '🔐 Telegram / Google bilan kirish', web_app: { url: `${webAppUrl}/login` } }],
            [{ text: '🔔 Telefon raqamni ulash', callback_data: 'link_customer_notifications' }],
            [{ text: '📦 Buyurtmalarimni ko‘rish (Sayt)', web_app: { url: `${webAppUrl}/account/orders` } }],
          ],
        };

        await this.sendMessageWithMarkup(token, chatId, text, inlineMarkup);
      }

      await this.sendMessageWithMarkup(
        token,
        chatId,
        'Buyurtmalar bo‘limi tugmalari 👇',
        ordersKeyboard
      );
    } catch (err: any) {
      console.error('Error fetching orders for Telegram bot:', err);
      await this.sendMessageWithMarkup(
        token,
        chatId,
        `Buyurtmalarni yuklashda xatolik yuz berdi. Saytda ko‘ring: ${webAppUrl}/account/orders`,
        ordersKeyboard
      );
    }
  }

  /**
   * Sends paginated confectioners / bakery cabinets + Seller controls
   */
  private static async sendSellerMenu(
    token: string,
    chatId: number,
    page = 1,
    ctx?: Awaited<ReturnType<typeof TelegramService.resolveChatRole>>
  ) {
    const webAppUrl = this.getWebAppBaseUrl();
    const sellerKeyboard = this.getSellerKeyboard(webAppUrl);
    const pageSize = 5;
    const roleCtx = ctx || (await TelegramService.resolveChatRole(chatId));

    try {
      const where = {
        approvalStatus: { notIn: ['REJECTED', 'SUSPENDED'] as any },
        user: { status: 'ACTIVE' as any },
      };

      const [rawSellers, myConnectedStore] = await Promise.all([
        prisma.sellerProfile.findMany({
          where,
          include: {
            user: {
              select: { firstName: true, lastName: true, phone: true },
            },
            products: {
              where: { isHiddenByAdmin: false, availabilityStatus: { not: 'UNAVAILABLE' } },
              include: {
                images: { orderBy: [{ isCover: 'desc' }, { displayOrder: 'asc' }], take: 1 },
              },
              orderBy: { createdAt: 'desc' },
              take: 5,
            },
            _count: {
              select: { products: true, orders: true },
            },
          },
          orderBy: [{ ratingAverage: 'desc' }, { createdAt: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize + 1,
        }),
        roleCtx.sellerProfile
          ? prisma.sellerProfile
              .findUnique({
                where: { id: roleCtx.sellerProfile.id },
                include: {
                  _count: { select: { products: true, orders: true } },
                },
              })
              .catch(() => null)
          : null,
      ]);

      const hasNextPage = rawSellers.length > pageSize;
      const sellers = rawSellers.slice(0, pageSize);

      if (page === 1 && myConnectedStore) {
        await this.sendMessageWithMarkup(
          token,
          chatId,
          `🏪 *Sizning ulangan do‘koningiz: ${this.escapeMarkdown(myConnectedStore.storeName)}*\n` +
            `🍰 Shirinliklar: *${myConnectedStore._count.products} ta* • 📦 Buyurtmalar: *${myConnectedStore._count.orders} ta*`,
          {
            inline_keyboard: [
              [
                { text: '📊 Sotuvchi Paneli', web_app: { url: `${webAppUrl}/seller/dashboard` } },
                { text: '➕ Shirinlik qo‘shish', web_app: { url: `${webAppUrl}/seller/products/new` } },
              ],
              [{ text: '📦 Kelgan buyurtmalar', web_app: { url: `${webAppUrl}/seller/orders` } }],
            ],
          }
        );
      }

      if (sellers.length > 0) {
        await this.sendMessage(
          token,
          chatId,
          `👨‍🍳 *Platformadagi qandolatchilik kabinetlari (Sahifa ${page}):*`
        );

        for (const s of sellers) {
          const ratingVal = Number(s.ratingAverage || 0);
          const ownerName = [s.user?.firstName, s.user?.lastName].filter(Boolean).join(' ');
          const approvalLabel =
            s.approvalStatus === 'APPROVED' ? '✅ Tasdiqlangan qandolatchi' : '⏳ Tekshiruv jarayonida';
          const locationText = [s.city, s.district, s.serviceArea, s.address]
            .filter(Boolean)
            .map((v) => this.escapeMarkdown(v!))
            .join(', ');
          const phoneText = s.showPublicPhone && s.publicPhone
            ? this.escapeMarkdown(s.publicPhone)
            : s.user?.phone && !s.user.phone.startsWith('tg_') && !s.user.phone.startsWith('google_')
              ? this.escapeMarkdown(s.user.phone)
              : '';

          const sampleProducts =
            s.products && s.products.length > 0
              ? '\n\n🧁 *Shirinliklaridan namunalar:*\n' +
                s.products
                  .map(
                    (p) =>
                      `• ${this.escapeMarkdown(p.name)} — *${Number(p.price).toLocaleString('ru-RU')} ${p.currency || 'UZS'}*`
                  )
                  .join('\n')
              : '';

          const caption =
            `🏪 *${this.escapeMarkdown(s.storeName)}*\n` +
            `📌 ${approvalLabel}\n` +
            (ownerName ? `👨‍🍳 *Qandolatchi:* ${this.escapeMarkdown(ownerName)}\n` : '') +
            (ratingVal > 0 ? `⭐ *Reyting:* ${ratingVal.toFixed(1)} (${s.ratingCount} ta baho)\n` : '') +
            (locationText ? `📍 *Manzil / Hudud:* ${locationText}\n` : '') +
            (phoneText ? `📞 *Telefon:* ${phoneText}\n` : '') +
            `🍰 *Shirinliklar soni:* ${s._count.products} ta • 📦 *Buyurtmalar:* ${s._count.orders} ta\n` +
            (s.description ? `\n📝 ${this.escapeMarkdown(s.description)}` : '') +
            sampleProducts;

          const storePhoto =
            s.logoUrl || s.coverImageUrl || s.products?.[0]?.images?.[0]?.url || null;

          const storeMarkup = {
            inline_keyboard: [
              [
                {
                  text: `🧁 Shirinliklarini ko‘rish (${s._count.products})`,
                  callback_data: `seller_products:${s.id}`,
                },
              ],
              [
                {
                  text: '🌐 Do‘konni saytda ochish',
                  web_app: { url: `${webAppUrl}/sellers/${s.slug || s.id}` },
                },
              ],
            ],
          };

          if (storePhoto) {
            await this.sendPhoto(token, chatId, storePhoto, caption, storeMarkup);
          } else {
            await this.sendLongMessageWithMarkup(token, chatId, caption, storeMarkup);
          }
        }

        const navRow: any[] = [];
        if (page > 1) navRow.push({ text: '⬅️ Oldingi', callback_data: `sellers_page:${page - 1}` });
        if (hasNextPage) navRow.push({ text: `➡️ Keyingi (${page + 1}-sahifa)`, callback_data: `sellers_page:${page + 1}` });
        if (navRow.length > 0) {
          await this.sendMessageWithMarkup(token, chatId, `Qandolatchilar • Sahifa ${page}`, {
            inline_keyboard: [navRow],
          });
        }
      }

      const cabinetText =
        `👨‍🍳 *Qandolatchi va Sotuvchilar boshqaruvi*\n\n` +
        `O‘z do‘koningizni ochish, yangi shirinlik joylash yoki kelgan buyurtmalarni boshqarish uchun quyidagi tugmalardan foydalaning:`;

      const inlineMarkup = {
        inline_keyboard: [
          [
            { text: '📊 Sotuvchi Boshqaruv Paneli', web_app: { url: `${webAppUrl}/seller/dashboard` } },
          ],
          [
            { text: '➕ Yangi shirinlik qo‘shish', web_app: { url: `${webAppUrl}/seller/products/new` } },
            { text: '📦 Jami buyurtmalar', web_app: { url: `${webAppUrl}/seller/orders` } },
          ],
          [
            { text: '🔗 Telegram xabarnomani ulash', web_app: { url: `${webAppUrl}/seller/telegram` } },
          ],
        ],
      };

      await this.sendMessageWithMarkup(token, chatId, cabinetText, inlineMarkup);
      await this.sendMessageWithMarkup(
        token,
        chatId,
        'Qandolatchi kabineti tugmalari 👇',
        sellerKeyboard
      );
    } catch (err: any) {
      console.error('Error fetching seller cabinet menu for Telegram bot:', err);
      await this.sendMessageWithMarkup(
        token,
        chatId,
        `Qandolatchilar bo‘limi uchun saytni oching: ${webAppUrl}/sellers`,
        sellerKeyboard
      );
    }
  }

  /**
   * Sends help & contact info
   */
  private static async sendHelpMessage(
    token: string,
    chatId: number,
    ctx?: Awaited<ReturnType<typeof TelegramService.resolveChatRole>>
  ) {
    const webAppUrl = this.getWebAppBaseUrl();
    const role = ctx?.role || 'GUEST';

    const text =
      `ℹ️ *Sweet CANDY haqida va Yordam*\n\n` +
      `Sweet CANDY — uy qandolatchilari, shirinlik ustalari va shirinlik ixlosmandlarini birlashtiruvchi zamonaviy platforma.\n\n` +
      `🧁 *Qanday buyurtma beriladi?*\n` +
      `1. "Saytni ochish" tugmasini bosing va Telegram/Google orqali kiring\n` +
      `2. O‘zingizga yoqqan shirinlikni savatchaga qo‘shing\n` +
      `3. Yetkazib berish sanasi va manzilini kiritib buyurtmani tasdiqlang\n` +
      `4. Qandolatchi buyurtmangizni qabul qiladi va tayyorlaydi!\n\n` +
      `📞 *Aloqa & Qo‘llab-quvvatlash:*\n` +
      `Telefon: +998 71 200 00 00\n` +
      `Sayt: ${webAppUrl}`;

    const inlineMarkup = {
      inline_keyboard: [
        [
          { text: '🚀 Saytni ochish (Web App)', web_app: { url: webAppUrl } },
          { text: '🔐 Login (Kirish)', web_app: { url: `${webAppUrl}/login` } },
        ],
      ],
    };

    await this.sendMessageWithMarkup(token, chatId, text, inlineMarkup);
    await this.sendMessageWithMarkup(
      token,
      chatId,
      'Menyu tugmalari 👇',
      role === 'GUEST' ? this.getSiteLoginKeyboard(webAppUrl) : this.getMainKeyboard(role, webAppUrl)
    );
  }

  /**
   * Helper to send plain text with optional inline markup
   */
  private static async sendMessage(token: string, chatId: number, text: string, replyMarkup?: unknown) {
    return TelegramBotTransport.sendMessageWithMarkup(token, chatId, text, replyMarkup);
  }

  /**
   * Splits texts longer than Telegram's 4096-character message limit into clean chunks.
   */
  private static async sendLongMessageWithMarkup(
    token: string,
    chatId: number,
    text: string,
    replyMarkup?: unknown
  ) {
    return TelegramBotTransport.sendLongMessageWithMarkup(token, chatId, text, replyMarkup);
  }

  private static async sendMessageWithMarkup(token: string, chatId: number, text: string, replyMarkup?: unknown) {
    return TelegramBotTransport.sendMessageWithMarkup(token, chatId, text, replyMarkup);
  }

  /**
   * Helper to send photo with caption (split cleanly at 1024-char limit) & inline buttons
   */
  private static async sendPhoto(
    token: string,
    chatId: number,
    rawPhotoUrl: string,
    fullCaption: string,
    replyMarkup?: unknown
  ) {
    return TelegramBotTransport.sendPhoto(
      token,
      chatId,
      rawPhotoUrl,
      fullCaption,
      this.getWebAppBaseUrl(),
      replyMarkup
    );
  }

  /**
   * Stops polling
   */
  static stop() {
    this.isRunning = false;
    this.pollingAbortController?.abort();
  }
}
