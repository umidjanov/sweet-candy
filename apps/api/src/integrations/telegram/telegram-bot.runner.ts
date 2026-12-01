import fs from 'fs';
import path from 'path';
import { OrderStatus } from '@prisma/client';
import { prisma } from '../../config/database';
import { env, getPublicAppUrl } from '../../config/env';
import { uploadDir } from '../../middleware/upload';
import { TelegramService } from './telegram.service';
import { OrderService } from '../../services/order.service';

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
    const targetWebhookUrl = `${cleanOrigin}/api/v1/telegram/webhook`;

    try {
      const infoRes = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
      const infoData = await infoRes.json();

      const currentUrl: string = infoData?.result?.url || '';
      const needsWebhookSet = currentUrl !== targetWebhookUrl;

      if (needsWebhookSet) {
        const setRes = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: targetWebhookUrl,
            allowed_updates: ['message', 'callback_query'],
            drop_pending_updates: false,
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
        { command: 'start', description: 'Bosh menyu (5 ta tugma) va bot haqida' },
        { command: 'menu', description: 'Shirinliklar (barchasi rasm va ma’lumot bilan)' },
        { command: 'prices', description: 'Narxlar (shirinliklar va narxlari)' },
        { command: 'orders', description: 'Mening buyurtmalarim' },
        { command: 'seller', description: 'Qandolatchi / Sotuvchi kabineti' },
        { command: 'app', description: 'Saytni ochish va Login' },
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
   * Bottom ReplyKeyboard builders:
   * - Main menu always shows 5 clickable buttons
   * - Each sub-section swaps the bottom keyboard to 4 contextual buttons (4th = Ortga qaytish)
   */
  private static getMainKeyboard() {
    return {
      keyboard: [
        [{ text: '🍰 Shirinliklar' }, { text: '💰 Narxlar' }],
        [{ text: '📦 Buyurtmalarim' }, { text: '👨‍🍳 Qandolatchi kabineti' }],
        [{ text: '🌐 Saytni ochish & Login' }],
      ],
      resize_keyboard: true,
      is_persistent: true,
    };
  }

  private static getProductsKeyboard(webAppUrl: string) {
    return {
      keyboard: [
        [
          { text: '🛍️ To‘liq katalog (Sayt)', web_app: { url: `${webAppUrl}/explore` } },
          { text: '💰 Narxlarni ko‘rish' },
        ],
        [
          { text: '🛒 Savatcha', web_app: { url: `${webAppUrl}/cart` } },
          { text: '⬅️ Ortga qaytish' },
        ],
      ],
      resize_keyboard: true,
      is_persistent: true,
    };
  }

  private static getPricesKeyboard() {
    return {
      keyboard: [
        [{ text: '📉 Eng arzonidan' }, { text: '📈 Eng qimmatidan' }],
        [{ text: '💵 Narx belgilash' }, { text: '⬅️ Ortga qaytish' }],
      ],
      resize_keyboard: true,
      is_persistent: true,
    };
  }

  private static getOrdersKeyboard(webAppUrl: string) {
    return {
      keyboard: [
        [
          { text: '📋 Buyurtmalarimni ochish', web_app: { url: `${webAppUrl}/account/orders` } },
          { text: '🛒 Yangi buyurtma', web_app: { url: `${webAppUrl}/explore` } },
        ],
        [
          { text: '🛍️ Savatcha', web_app: { url: `${webAppUrl}/cart` } },
          { text: '⬅️ Ortga qaytish' },
        ],
      ],
      resize_keyboard: true,
      is_persistent: true,
    };
  }

  private static getSellerKeyboard(webAppUrl: string) {
    return {
      keyboard: [
        [
          { text: '📊 Sotuvchi Paneli', web_app: { url: `${webAppUrl}/seller/dashboard` } },
          { text: '➕ Shirinlik qo‘shish', web_app: { url: `${webAppUrl}/seller/products/new` } },
        ],
        [
          { text: '📦 Kelgan buyurtmalar', web_app: { url: `${webAppUrl}/seller/orders` } },
          { text: '⬅️ Ortga qaytish' },
        ],
      ],
      resize_keyboard: true,
      is_persistent: true,
    };
  }

  private static getSiteLoginKeyboard(webAppUrl: string) {
    return {
      keyboard: [
        [
          { text: '🚀 Saytni ochish', web_app: { url: webAppUrl } },
          { text: '🔐 Login (Kirish)', web_app: { url: `${webAppUrl}/login` } },
        ],
        [
          { text: '📝 Ro‘yxatdan o‘tish', web_app: { url: `${webAppUrl}/register` } },
          { text: '⬅️ Ortga qaytish' },
        ],
      ],
      resize_keyboard: true,
      is_persistent: true,
    };
  }

  /**
   * Dispatches incoming Telegram updates (called by both Webhook in cloud and Polling locally)
   */
  public static async handleUpdate(token: string, update: TelegramUpdate) {
    if (update.message) {
      const msg = update.message;
      const chatId = msg.chat.id;
      const text = msg.text?.trim() || '';
      const lower = text.toLowerCase();
      const normalizedCmd = text.split(' ')[0].split('@')[0].toLowerCase();
      const firstName = msg.from?.first_name || 'Mehmon';

      // 1. Deep linking start command: /start <token>
      if (normalizedCmd === '/start' && text.includes(' ')) {
        const connToken = text.split(/\s+/).slice(1).join(' ').trim();
        if (connToken) {
          if (connToken.startsWith('c_')) {
            const custRes = await TelegramService.handleCustomerTelegramStart(chatId, connToken, msg.from?.username);
            if (custRes.success) {
              await this.sendMessageWithMarkup(
                token,
                chatId,
                'Buyurtma va katalog bo‘limlari 👇',
                this.getMainKeyboard()
              );
            } else {
              await this.sendMessageWithMarkup(
                token,
                chatId,
                `⚠️ *Xatolik:* ${this.escapeMarkdown(custRes.message)}`,
                this.getMainKeyboard()
              );
            }
            return;
          }

          const res = await TelegramService.handleTelegramStartCommand(chatId, connToken);
          if (res.success) {
            await this.sendMessageWithMarkup(
              token,
              chatId,
              `🎉 *Tabriklaymiz!*\n\nSizning *"${this.escapeMarkdown(res.sellerName || '')}"* do‘koningiz muvaffaqiyatli ulandi!\nEndi xaridorlar shirinliklaringizga buyurtma berganda darhol shu yerga xabarnoma keladi.`,
              this.getMainKeyboard()
            );
          } else {
            await this.sendMessageWithMarkup(
              token,
              chatId,
              `⚠️ *Xatolik:* ${this.escapeMarkdown(res.message)}\n\nQaytadan ulash uchun do‘kon boshqaruv panelingizdan yangi token oling.`,
              this.getMainKeyboard()
            );
          }
          return;
        }
      }

      // 1b. Handle shared phone contact for automatic customer order notifications
      if (msg.contact?.phone_number) {
        const linkRes = await TelegramService.linkCustomerByPhone(
          chatId,
          msg.contact.phone_number,
          msg.from?.username
        );
        if (linkRes.matchedCount > 0) {
          await this.sendMessageWithMarkup(
            token,
            chatId,
            `✅ *Telefon raqamingiz ulandi!*\nEndi buyurtmalaringiz holati va Yandex dastafka havolasi darhol shu botga keladi.`,
            this.getMainKeyboard()
          );
          await this.sendMyOrders(token, chatId);
        } else {
          await this.sendMessageWithMarkup(
            token,
            chatId,
            `Bu raqam bilan ro‘yxatdan o‘tgan akkaunt topilmadi. Avval saytda shu raqam bilan ro‘yxatdan o‘ting yoki saytdagi "Buyurtmalarim" bo‘limidan Telegramni ulang.`,
            this.getMainKeyboard()
          );
        }
        return;
      }

      // 2. Back to Main / Start command (shows 5 main buttons + website/login access)
      if (
        normalizedCmd === '/start' ||
        text === '⬅️ Ortga qaytish' ||
        lower.includes('ortga qaytish') ||
        lower === 'bosh menyu'
      ) {
        await this.sendWelcomeMessage(token, chatId, firstName);
        return;
      }

      // 3. Prices section (sorted ascending / descending + custom budget/range filter)
      if (text === '📉 Eng arzonidan' || text === '📉 Arzondan qimmatga') {
        await this.sendPricesCatalog(token, chatId, { order: 'asc' });
        return;
      }
      if (text === '📈 Eng qimmatidan' || text === '📈 Qimmatdan arzonga') {
        await this.sendPricesCatalog(token, chatId, { order: 'desc' });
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
        text === '🍰 Rasmlar bilan ko‘rish' ||
        lower.includes('shirinlik')
      ) {
        await this.sendProductsCatalog(token, chatId);
        return;
      }

      // 5. My orders
      if (normalizedCmd === '/orders' || text === '📦 Buyurtmalarim' || lower.includes('buyurtma')) {
        await this.sendMyOrders(token, chatId, msg.from?.username);
        return;
      }

      // 6. Seller cabinet (ALL confectioners + seller controls)
      if (
        normalizedCmd === '/seller' ||
        text === '👨‍🍳 Qandolatchi kabineti' ||
        lower.includes('qandolatchi') ||
        lower.includes('sotuvchi')
      ) {
        await this.sendSellerMenu(token, chatId);
        return;
      }

      // 7. Site & Login
      if (
        normalizedCmd === '/app' ||
        normalizedCmd === '/login' ||
        text === '🌐 Saytni ochish & Login' ||
        lower.includes('saytni ochish') ||
        lower.includes('ilovani ochish') ||
        lower.includes('login')
      ) {
        await this.sendSiteAndLoginMenu(token, chatId);
        return;
      }

      // 8. Help & About
      if (normalizedCmd === '/help' || lower.includes('haqimizda') || lower.includes('yordam')) {
        await this.sendHelpMessage(token, chatId);
        return;
      }

      // Default fallback returns main 5-button menu
      await this.sendWelcomeMessage(token, chatId, firstName);
    } else if (update.callback_query) {
      const cb = update.callback_query;
      const chatId = cb.message?.chat.id;
      const data = cb.data;

      if (!chatId || !data) return;

      // Handle Seller order action callbacks directly inside Telegram
      if (
        data.startsWith('order_accept:') ||
        data.startsWith('order_reject:') ||
        data.startsWith('order_status:')
      ) {
        await this.handleSellerOrderCallback(token, cb, data);
        return;
      }

      await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callback_query_id: cb.id }),
      });

      if (data === 'open_menu') {
        await this.sendProductsCatalog(token, chatId);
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
          sendCards: minPrice !== undefined || maxPrice !== undefined,
        });
      } else if (data.startsWith('seller_products:')) {
        const sellerId = data.replace('seller_products:', '').trim();
        await this.sendProductsCatalog(token, chatId, sellerId);
      } else if (data === 'open_help') {
        await this.sendHelpMessage(token, chatId);
      } else if (data === 'open_main') {
        await this.sendWelcomeMessage(token, chatId, cb.from?.first_name || 'Mehmon');
      } else if (data === 'link_customer_notifications') {
        await this.sendMessageWithMarkup(
          token,
          chatId,
          `📲 *Buyurtma holati va Yandex link xabarlarini yoqish*\n\nSaytda ro‘yxatdan o‘tgan telefon raqamingizni ulash uchun quyidagi tugmani bosing (yoki saytdagi *Buyurtmalarim* sahifasidagi "Telegram botga ulanish" tugmasini bosing):`,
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
      });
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
        include: { seller: true },
      });

      if (!order) {
        await answerCb('Buyurtma topilmadi.', true);
        return;
      }

      if (!order.seller.telegramChatId || order.seller.telegramChatId.toString() !== String(chatId)) {
        await answerCb('Bu buyurtmani faqat bog‘langan do‘kon egasi boshqara oladi.', true);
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

      const webAppUrl = this.getWebAppBaseUrl();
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

      const nextInlineKeyboard =
        targetStatus === 'COMPLETED' || targetStatus === 'REJECTED' || targetStatus === 'CANCELLED'
          ? {
              inline_keyboard: [
                [
                  {
                    text: '📋 Saytda buyurtmani ko‘rish',
                    web_app: { url: `${webAppUrl}/seller/orders/${order.id}` },
                  },
                ],
              ],
            }
          : targetStatus === 'READY'
            ? {
                inline_keyboard: [
                  [
                    {
                      text: '🚚 Dastafka qilindi (Yandex link yuborish)',
                      web_app: { url: `${webAppUrl}/seller/orders/${order.id}?dispatch=1` },
                    },
                  ],
                  [
                    { text: '🎉 Topshirildi (Yakunlash)', callback_data: `order_status:${order.id}:COMPLETED` },
                  ],
                  [
                    {
                      text: '📋 Saytda boshqarish',
                      web_app: { url: `${webAppUrl}/seller/orders/${order.id}` },
                    },
                  ],
                ],
              }
            : {
                inline_keyboard: [
                  [
                    ...(targetStatus === 'ACCEPTED'
                      ? [{ text: '👨‍🍳 Tayyorlanmoqda', callback_data: `order_status:${order.id}:PREPARING` }]
                      : []),
                    ...(targetStatus === 'ACCEPTED' || targetStatus === 'PREPARING'
                      ? [{ text: '📦 Tayyor', callback_data: `order_status:${order.id}:READY` }]
                      : []),
                  ],
                  [
                    {
                      text: '📋 Saytda boshqarish',
                      web_app: { url: `${webAppUrl}/seller/orders/${order.id}` },
                    },
                  ],
                ],
              };

      if (messageId) {
        await fetch(`https://api.telegram.org/bot${token}/editMessageReplyMarkup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            message_id: messageId,
            reply_markup: nextInlineKeyboard,
          }),
        });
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
   * Sends the primary Sweet CANDY Main Menu (5 clickable bottom buttons + inline site/login actions)
   */
  private static async sendWelcomeMessage(token: string, chatId: number, firstName: string) {
    const webAppUrl = this.getWebAppBaseUrl();
    const safeName = this.escapeMarkdown(firstName || 'Mehmon');

    const welcomeText =
      `🍭 *Sweet CANDY — Shirinliklar va Tortlar Platformasi*\n\n` +
      `Assalomu alaykum, *${safeName}*! Sweet CANDY rasmiy Telegram botiga xush kelibsiz.\n\n` +
      `ℹ️ *Bot haqida ma’lumot va bo‘limlar:*\n` +
      `• *🍰 Shirinliklar* (/menu) — Barcha shirinliklarni rasmi va tarkibi bilan ko‘rish\n` +
      `• *💰 Narxlar* (/prices) — Shirinliklar va ularning narxlar ro‘yxati\n` +
      `• *📦 Buyurtmalarim* (/orders) — Buyurtmalaringiz holatini kuzatish\n` +
      `• *👨‍🍳 Qandolatchi kabineti* (/seller) — Do‘kon boshqaruvi va buyurtma xabarnomalari\n` +
      `• *🌐 Saytni ochish & Login* (/app) — Saytga kirish, akkauntga login qilish va ro‘yxatdan o‘tish\n\n` +
      `🌐 *Sayt:* ${webAppUrl}\n` +
      `📞 *Aloqa:* +998 71 200 00 00`;

    const inlineMarkup = {
      inline_keyboard: [
        [
          { text: '🚀 Saytni ochish (Web App)', web_app: { url: webAppUrl } },
          { text: '🔐 Login (Kirish)', web_app: { url: `${webAppUrl}/login` } },
        ],
        [
          { text: '🍰 Shirinliklar', callback_data: 'open_menu' },
          { text: '💰 Narxlar', callback_data: 'open_prices' },
        ],
        [
          { text: 'ℹ️ Bot haqida & Yordam', callback_data: 'open_help' },
        ],
      ],
    };

    await this.sendMessageWithMarkup(token, chatId, welcomeText, inlineMarkup);
    await this.sendMessageWithMarkup(
      token,
      chatId,
      '👇 Pastdagi 5 ta asosiy tugmadan kerakli bo‘limni tanlang:',
      this.getMainKeyboard()
    );
  }

  /**
   * Sends Site & Login section with 4 contextual bottom buttons
   */
  private static async sendSiteAndLoginMenu(token: string, chatId: number) {
    const webAppUrl = this.getWebAppBaseUrl();
    const text =
      `🌐 *Saytni ochish va Tizimga kirish (Login)*\n\n` +
      `Sayt orqali to‘liq katalogni ko‘rishingiz, akkauntingizga kirishingiz (Login) yoki yangi xaridor/qandolatchi sifatida ro‘yxatdan o‘tishingiz mumkin:`;

    const inlineMarkup = {
      inline_keyboard: [
        [
          { text: '🚀 Saytni ochish (Web App)', web_app: { url: webAppUrl } },
          { text: '🔐 Login (Tizimga kirish)', web_app: { url: `${webAppUrl}/login` } },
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
      this.getSiteLoginKeyboard(webAppUrl)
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

      // When user explicitly filters by a custom price/budget, also send each matching sweet with photo & full details
      if (options?.sendCards) {
        for (const prod of products.slice(0, 15)) {
          await this.sendProductCard(token, chatId, prod, webAppUrl);
        }
      }

      await this.sendMessageWithMarkup(token, chatId, 'Narxlar bo‘limi (4 ta tugma) 👇', pricesKeyboard);
    } catch (err: any) {
      console.error('Error fetching prices for Telegram bot:', err);
      await this.sendMessageWithMarkup(token, chatId, `Narxlarni yuklashda xatolik yuz berdi. Sayt: ${webAppUrl}/explore`, pricesKeyboard);
    }
  }

  /**
   * Sends ALL products (or products of one specific seller) with uploaded photos & ALL site details
   */
  private static async sendProductsCatalog(token: string, chatId: number, sellerId?: string) {
    const webAppUrl = this.getWebAppBaseUrl();
    const productsKeyboard = this.getProductsKeyboard(webAppUrl);

    try {
      const products = await prisma.product.findMany({
        where: {
          isHiddenByAdmin: false,
          availabilityStatus: { not: 'UNAVAILABLE' },
          ...(sellerId ? { sellerId } : {}),
          seller: {
            approvalStatus: { notIn: ['REJECTED', 'SUSPENDED'] },
            user: { status: 'ACTIVE' },
          },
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
        take: 100,
      });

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
        await this.sendMessageWithMarkup(token, chatId, 'Shirinliklar bo‘limi (4 ta tugma) 👇', productsKeyboard);
        return;
      }

      const titlePrefix = sellerId && products[0]?.seller?.storeName
        ? `🏪 *"${this.escapeMarkdown(products[0].seller.storeName)}" shirinliklari (${products.length} ta):*`
        : `✨ *Saytdagi barcha shirinliklarimiz (${products.length} ta):*`;

      await this.sendMessage(
        token,
        chatId,
        `${titlePrefix}\nHar bir shirinlikning rasmi, tarkibi, narxi va tayyorlanish ma’lumotlari 👇`
      );

      for (const prod of products) {
        await this.sendProductCard(token, chatId, prod, webAppUrl);
      }

      await this.sendMessageWithMarkup(
        token,
        chatId,
        'Shirinliklar bo‘limi (4 ta tugma) 👇',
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
   * Sends ALL orders linked to this Telegram user (customer orders + seller incoming orders) with product photos & full details
   */
  private static async sendMyOrders(token: string, chatId: number, telegramUsername?: string) {
    const webAppUrl = this.getWebAppBaseUrl();
    const ordersKeyboard = this.getOrdersKeyboard(webAppUrl);

    try {
      const chatBigInt = BigInt(chatId);

      // Auto-match by telegramUsername if not yet linked by chatId
      if (telegramUsername) {
        await prisma.user.updateMany({
          where: {
            telegramChatId: null,
            telegramUsername: { equals: telegramUsername, mode: 'insensitive' },
          },
          data: { telegramChatId: chatBigInt },
        }).catch(() => {});
      }

      const [linkedUsers, linkedSeller] = await Promise.all([
        prisma.user.findMany({
          where: { telegramChatId: chatBigInt },
          select: { id: true, firstName: true },
        }),
        prisma.sellerProfile.findFirst({
          where: { telegramChatId: chatBigInt },
          select: { id: true, storeName: true },
        }),
      ]);

      const userIds = linkedUsers.map((u) => u.id);

      if (userIds.length > 0 || linkedSeller) {
        const orClauses: any[] = [];
        if (userIds.length > 0) orClauses.push({ customerId: { in: userIds } });
        if (linkedSeller) orClauses.push({ sellerId: linkedSeller.id });

        const orders = await prisma.order.findMany({
          where: { OR: orClauses },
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
          take: 15,
        });

        if (orders.length === 0) {
          await this.sendMessageWithMarkup(
            token,
            chatId,
            `📦 *Buyurtmalaringiz hozircha yo‘q.*\n\nSayt yoki menyudan birinchi shirinligingizni buyurtma qilishingiz mumkin!`,
            {
              inline_keyboard: [
                [{ text: '🍰 Shirinliklarni ko‘rish', callback_data: 'open_menu' }],
                [{ text: '🛍️ Saytda buyurtma berish', web_app: { url: `${webAppUrl}/explore` } }],
              ],
            }
          );
          await this.sendMessageWithMarkup(token, chatId, 'Buyurtmalar bo‘limi (4 ta tugma) 👇', ordersKeyboard);
          return;
        }

        await this.sendMessage(
          token,
          chatId,
          `📦 *Barcha buyurtmalaringiz (${orders.length} ta):*\nHar bir buyurtma rasmi, tarkibi va holati bilan 👇`
        );

        for (const ord of orders) {
          const isSellerIncoming = Boolean(linkedSeller && ord.sellerId === linkedSeller.id);
          const statusTxt = TelegramService.formatStatusUz(ord.status);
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
            `🏪 *Do‘kon:* ${this.escapeMarkdown(ord.seller.storeName)}` +
            (ord.seller.publicPhone ? ` (${this.escapeMarkdown(ord.seller.publicPhone)})` : '') + `\n` +
            `👤 *Xaridor:* ${this.escapeMarkdown(ord.customerName)} (${this.escapeMarkdown(ord.customerPhone)})\n\n` +
            `🍰 *Tarkibi:*\n${itemsLines}\n\n` +
            `📅 *Sana va vaqt:* ${this.escapeMarkdown(formattedDate)} (${this.escapeMarkdown(ord.requestedTime)})\n` +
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
          `Barcha buyurtmalaringizni rasmlari, tayyorlanish holati va *Yandex dastafka havolasini* shu botda ko‘rish uchun telefon raqamingizni ulang:`;

        const inlineMarkup = {
          inline_keyboard: [
            [{ text: '🔔 Telegram xabarnomalarni yoqish', callback_data: 'link_customer_notifications' }],
            [{ text: '📦 Buyurtmalarimni ko‘rish (Sayt)', web_app: { url: `${webAppUrl}/account/orders` } }],
            [{ text: '🛍️ Yangi shirinlik buyurtma qilish', web_app: { url: webAppUrl } }],
          ],
        };

        await this.sendMessageWithMarkup(token, chatId, text, inlineMarkup);
      }

      await this.sendMessageWithMarkup(
        token,
        chatId,
        'Buyurtmalar bo‘limi (4 ta tugma) 👇',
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
   * Sends ALL confectioners / bakery cabinets with their uploaded photos & full details + Seller controls
   */
  private static async sendSellerMenu(token: string, chatId: number) {
    const webAppUrl = this.getWebAppBaseUrl();
    const sellerKeyboard = this.getSellerKeyboard(webAppUrl);

    try {
      const chatBigInt = BigInt(chatId);
      const [sellers, myConnectedStore] = await Promise.all([
        prisma.sellerProfile.findMany({
          where: {
            approvalStatus: { notIn: ['REJECTED', 'SUSPENDED'] },
            user: { status: 'ACTIVE' },
          },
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
          take: 50,
        }),
        prisma.sellerProfile.findFirst({
          where: { telegramChatId: chatBigInt },
          include: {
            _count: { select: { products: true, orders: true } },
          },
        }),
      ]);

      if (myConnectedStore) {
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
          `👨‍🍳 *Platformadagi barcha qandolatchilik kabinetlari (${sellers.length} ta):*\nHar bir qandolatchining rasmi, manzili, telefoni va shirinliklari 👇`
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
            : s.user?.phone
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
        'Qandolatchi kabineti (4 ta tugma) 👇',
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
  private static async sendHelpMessage(token: string, chatId: number) {
    const webAppUrl = this.getWebAppBaseUrl();

    const text =
      `ℹ️ *Sweet CANDY haqida va Yordam*\n\n` +
      `Sweet CANDY — uy qandolatchilari, shirinlik ustalari va shirinlik ixlosmandlarini birlashtiruvchi zamonaviy platforma.\n\n` +
      `🧁 *Qanday buyurtma beriladi?*\n` +
      `1. "Saytni ochish" tugmasini bosing\n` +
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
      'Sayt va yordam tugmalari (4 ta tugma) 👇',
      this.getSiteLoginKeyboard(webAppUrl)
    );
  }

  /**
   * Helper to send plain text with optional inline markup
   */
  private static async sendMessage(token: string, chatId: number, text: string, replyMarkup?: any) {
    return this.sendMessageWithMarkup(token, chatId, text, replyMarkup);
  }

  /**
   * Splits texts longer than Telegram's 4096-character message limit into clean chunks.
   */
  private static async sendLongMessageWithMarkup(
    token: string,
    chatId: number,
    text: string,
    replyMarkup?: any
  ) {
    const MAX_LEN = 3800;
    if (text.length <= MAX_LEN) {
      return this.sendMessageWithMarkup(token, chatId, text, replyMarkup);
    }

    const chunks: string[] = [];
    let remaining = text;
    while (remaining.length > MAX_LEN) {
      let splitIdx = remaining.lastIndexOf('\n\n', MAX_LEN);
      if (splitIdx < 1000) splitIdx = remaining.lastIndexOf('\n', MAX_LEN);
      if (splitIdx < 500) splitIdx = MAX_LEN;
      chunks.push(remaining.slice(0, splitIdx).trim());
      remaining = remaining.slice(splitIdx).trim();
    }
    if (remaining) chunks.push(remaining);

    for (let i = 0; i < chunks.length; i++) {
      const isLast = i === chunks.length - 1;
      await this.sendMessageWithMarkup(token, chatId, chunks[i], isLast ? replyMarkup : undefined);
    }
  }

  private static async sendMessageWithMarkup(token: string, chatId: number, text: string, replyMarkup?: any) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          parse_mode: 'Markdown',
          reply_markup: replyMarkup,
        }),
      });
      const data = await res.json();
      if (!data.ok) {
        console.warn(`[Telegram Bot] sendMessage error (${data.error_code}): ${data.description}`);
        // Retry without parse_mode in case dynamic characters broke Markdown entity parsing
        if (String(data.description || '').includes('parse entities')) {
          await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              text: text.replace(/[*_`]/g, ''),
              reply_markup: replyMarkup,
            }),
          });
        }
      }
    } catch (err: any) {
      console.error(`Error sending message to chat ${chatId}:`, err.message);
    }
  }

  /**
   * Resolves image bytes directly from UploadedFile Postgres table, local disk, or data URI
   * so uploaded site images ALWAYS deliver cleanly to Telegram (even from localhost/relative URLs).
   */
  private static async resolveUploadedPhotoBytes(
    rawUrl: string
  ): Promise<{ buffer: Buffer; filename: string; mimeType: string } | null> {
    if (!rawUrl) return null;

    if (rawUrl.startsWith('data:image/')) {
      const match = rawUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (match) {
        return {
          mimeType: match[1],
          buffer: Buffer.from(match[2], 'base64'),
          filename: 'image.jpg',
        };
      }
    }

    const uploadMatch = rawUrl.match(/\/uploads\/([^/?#]+)/i);
    if (uploadMatch) {
      let filename = uploadMatch[1];
      try {
        filename = path.basename(decodeURIComponent(uploadMatch[1]));
      } catch {
        filename = path.basename(uploadMatch[1]);
      }

      try {
        const stored = await prisma.uploadedFile.findUnique({ where: { filename } });
        if (stored) {
          return {
            buffer: Buffer.from(stored.data),
            filename: stored.filename,
            mimeType: stored.mimeType || 'image/jpeg',
          };
        }
      } catch {
        // Ignore if database lookup unavailable
      }

      try {
        const diskPath = path.join(uploadDir, filename);
        const buf = await fs.promises.readFile(diskPath);
        return { buffer: buf, filename, mimeType: 'image/jpeg' };
      } catch {
        // Continue to URL resolution
      }
    }

    if (rawUrl.startsWith('/')) {
      const rel = rawUrl.slice(1).split('?')[0];
      const candidates = [
        path.resolve(process.cwd(), 'public', rel),
        path.resolve(process.cwd(), '../web/public', rel),
        path.resolve(process.cwd(), 'apps/web/public', rel),
      ];
      for (const candidate of candidates) {
        try {
          const buf = await fs.promises.readFile(candidate);
          return { buffer: buf, filename: path.basename(candidate), mimeType: 'image/jpeg' };
        } catch {
          // Try next path
        }
      }
    }

    return null;
  }

  private static async uploadPhotoMultipart(
    token: string,
    chatId: number,
    photo: { buffer: Buffer; filename: string; mimeType: string },
    caption: string,
    replyMarkup?: any
  ): Promise<boolean> {
    const attemptSend = async (useMarkdown: boolean) => {
      const form = new FormData();
      form.append('chat_id', String(chatId));
      form.append('caption', useMarkdown ? caption : caption.replace(/[*_`]/g, ''));
      if (useMarkdown) form.append('parse_mode', 'Markdown');
      if (replyMarkup) form.append('reply_markup', JSON.stringify(replyMarkup));
      const blob = new Blob([new Uint8Array(photo.buffer)], { type: photo.mimeType || 'image/jpeg' });
      form.append('photo', blob, photo.filename || 'image.jpg');

      const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
        method: 'POST',
        body: form,
      });
      return res.json();
    };

    try {
      const data = await attemptSend(true);
      if (data.ok) return true;
      if (String(data.description || '').includes('parse entities')) {
        const plain = await attemptSend(false);
        return Boolean(plain.ok);
      }
      return false;
    } catch {
      return false;
    }
  }

  /**
   * Helper to send photo with caption (split cleanly at 1024-char limit) & inline buttons
   */
  private static async sendPhoto(
    token: string,
    chatId: number,
    rawPhotoUrl: string,
    fullCaption: string,
    replyMarkup?: any
  ) {
    const CAPTION_LIMIT = 980;
    let photoCaption = fullCaption;
    let overflowText = '';

    if (fullCaption.length > CAPTION_LIMIT) {
      let cut = fullCaption.lastIndexOf('\n', CAPTION_LIMIT);
      if (cut < 300) cut = CAPTION_LIMIT;
      photoCaption = fullCaption.slice(0, cut).trim();
      overflowText = fullCaption.slice(cut).trim();
    }

    const photoMarkup = overflowText ? undefined : replyMarkup;

    try {
      // 1. Prefer direct UploadedFile bytes / local disk bytes (works even for /uploads/... or localhost URLs)
      const localBytes = await this.resolveUploadedPhotoBytes(rawPhotoUrl);
      if (localBytes) {
        const sent = await this.uploadPhotoMultipart(token, chatId, localBytes, photoCaption, photoMarkup);
        if (sent) {
          if (overflowText) {
            await this.sendLongMessageWithMarkup(token, chatId, overflowText, replyMarkup);
          }
          return;
        }
      }

      // 2. Otherwise normalize relative URL -> public HTTPS URL and ask Telegram to fetch
      const targetUrl =
        rawPhotoUrl.startsWith('http://') || rawPhotoUrl.startsWith('https://')
          ? rawPhotoUrl
          : `${this.getWebAppBaseUrl()}${rawPhotoUrl.startsWith('/') ? '' : '/'}${rawPhotoUrl}`;

      if (!targetUrl.includes('localhost') && !targetUrl.includes('127.0.0.1')) {
        const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            photo: targetUrl,
            caption: photoCaption,
            parse_mode: 'Markdown',
            reply_markup: photoMarkup,
          }),
        });
        const data = await res.json();
        if (data.ok) {
          if (overflowText) {
            await this.sendLongMessageWithMarkup(token, chatId, overflowText, replyMarkup);
          }
          return;
        }
        if (String(data.description || '').includes('parse entities')) {
          const retryRes = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              photo: targetUrl,
              caption: photoCaption.replace(/[*_`]/g, ''),
              reply_markup: photoMarkup,
            }),
          });
          const retryData = await retryRes.json();
          if (retryData.ok) {
            if (overflowText) {
              await this.sendLongMessageWithMarkup(token, chatId, overflowText, replyMarkup);
            }
            return;
          }
        }
      }

      // 3. Last resort: download via server fetch and upload multipart
      const imgRes = await fetch(targetUrl);
      if (imgRes.ok) {
        const arrBuf = await imgRes.arrayBuffer();
        const mime = imgRes.headers.get('content-type') || 'image/jpeg';
        const uploaded = await this.uploadPhotoMultipart(
          token,
          chatId,
          { buffer: Buffer.from(arrBuf), filename: 'image.jpg', mimeType: mime },
          photoCaption,
          photoMarkup
        );
        if (uploaded) {
          if (overflowText) {
            await this.sendLongMessageWithMarkup(token, chatId, overflowText, replyMarkup);
          }
          return;
        }
      }

      // Fallback to text card if image cannot be fetched at all
      await this.sendLongMessageWithMarkup(token, chatId, fullCaption, replyMarkup);
    } catch {
      await this.sendLongMessageWithMarkup(token, chatId, fullCaption, replyMarkup);
    }
  }

  /**
   * Stops polling
   */
  static stop() {
    this.isRunning = false;
    this.pollingAbortController?.abort();
  }
}
