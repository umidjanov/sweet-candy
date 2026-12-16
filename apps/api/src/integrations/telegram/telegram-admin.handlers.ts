import { SellerApprovalStatus } from '@prisma/client';
import { prisma } from '../../config/database';
import { AdminService } from '../../services/admin.service';
import { TelegramService } from './telegram.service';
import { TelegramBotTransport } from './telegram-bot.transport';
import { buildRoleMainKeyboard } from './telegram-keyboards';

export class TelegramAdminHandlers {
  private static esc(text: string): string {
    return TelegramService.escapeMarkdown(text);
  }

  static async sendAdminStats(token: string, chatId: number, webAppUrl: string) {
    try {
      const stats = await AdminService.getPlatformStats();
      const revenueFormatted = Number(stats.orders.totalRevenue || 0).toLocaleString('ru-RU');

      const text =
        `📊 *Sweet CANDY — Platforma Statistikasi*\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n` +
        `👥 *Foydalanuvchilar:* ${stats.users.total} ta\n` +
        `   • Xaridorlar: ${stats.users.customers} ta\n` +
        `   • Qandolatchilar: ${stats.users.sellers} ta\n\n` +
        `👨‍🍳 *Do‘konlar holati:*\n` +
        `   • ⏳ Tasdiqlash kutmoqda: *${stats.sellers.pending} ta*\n` +
        `   • ✅ Tasdiqlangan: *${stats.sellers.approved} ta*\n` +
        `   • ⛔ Bloklangan: ${stats.sellers.suspended} ta\n\n` +
        `🍰 *Shirinliklar:* ${stats.products.active} faol / ${stats.products.total} jami\n` +
        `📦 *Buyurtmalar:* ${stats.orders.total} jami\n` +
        `   • ⏳ Kutilmoqda: ${stats.orders.pending} ta\n` +
        `   • 🎉 Yakunlangan: ${stats.orders.completed} ta\n` +
        `   • ❌ Bekor/Rad: ${stats.orders.cancelled} ta\n` +
        `💰 *Yakunlangan tushum:* *${revenueFormatted} UZS*`;

      await TelegramBotTransport.sendMessageWithMarkup(token, chatId, text, {
        inline_keyboard: [
          [
            { text: `⏳ Kutilayotgan sotuvchilar (${stats.sellers.pending})`, callback_data: 'admin_sellers:PENDING:1' },
          ],
          [
            { text: '📦 Barcha buyurtmalar', callback_data: 'admin_orders:1' },
            { text: '🚩 Shikoyatlar', callback_data: 'admin_reports' },
          ],
          [{ text: '🛡️ Admin Panelni ochish', web_app: { url: `${webAppUrl}/admin` } }],
        ],
      });
    } catch (err: any) {
      await TelegramBotTransport.sendMessageWithMarkup(
        token,
        chatId,
        `⚠️ Statistikani yuklashda xatolik: ${this.esc(err?.message || 'Noma’lum xato')}`,
        buildRoleMainKeyboard('ADMIN', webAppUrl)
      );
    }
  }

  static async sendAdminSellers(
    token: string,
    chatId: number,
    webAppUrl: string,
    statusFilter: 'PENDING' | 'APPROVED' | 'SUSPENDED' | 'ALL' = 'PENDING',
    page = 1
  ) {
    try {
      const limit = 4;
      const whereStatus = statusFilter === 'ALL' ? undefined : (statusFilter as SellerApprovalStatus);
      const { sellers, meta } = await AdminService.getSellers({
        status: whereStatus,
        page,
        limit,
      });

      const filterLabel =
        statusFilter === 'PENDING'
          ? '⏳ Kutilayotgan sotuvchilar'
          : statusFilter === 'APPROVED'
            ? '✅ Tasdiqlangan sotuvchilar'
            : statusFilter === 'SUSPENDED'
              ? '⛔ Bloklangan sotuvchilar'
              : '📋 Barcha sotuvchilar';

      if (sellers.length === 0) {
        await TelegramBotTransport.sendMessageWithMarkup(
          token,
          chatId,
          `👨‍🍳 *${filterLabel}*\n\nHozircha bu toifada sotuvchilar yo‘q.`,
          {
            inline_keyboard: [
              [
                { text: '⏳ Kutilayotganlar', callback_data: 'admin_sellers:PENDING:1' },
                { text: '✅ Tasdiqlanganlar', callback_data: 'admin_sellers:APPROVED:1' },
              ],
              [
                { text: '📋 Barchasi', callback_data: 'admin_sellers:ALL:1' },
                { text: '🛡️ Admin Panel', web_app: { url: `${webAppUrl}/admin/sellers` } },
              ],
            ],
          }
        );
        return;
      }

      await TelegramBotTransport.sendMessageWithMarkup(
        token,
        chatId,
        `👨‍🍳 *${filterLabel}* (${meta.total} ta • Sahifa ${meta.page}/${meta.totalPages}):`
      );

      for (const s of sellers) {
        const ownerName = [s.user?.firstName, s.user?.lastName].filter(Boolean).join(' ');
        const statusBadge =
          s.approvalStatus === 'APPROVED'
            ? '✅ Tasdiqlangan'
            : s.approvalStatus === 'PENDING'
              ? '⏳ Tekshiruv kutmoqda'
              : s.approvalStatus === 'REJECTED'
                ? '❌ Rad etilgan'
                : '⛔ Bloklangan';

        const text =
          `🏪 *${this.esc(s.storeName)}*\n` +
          `📌 Holati: *${statusBadge}*\n` +
          `👤 Egasi: ${this.esc(ownerName || 'Noma’lum')}\n` +
          `📞 Telefon: ${this.esc(s.user?.phone || s.publicPhone || '-')}\n` +
          (s.user?.email ? `✉️ Email: ${this.esc(s.user.email)}\n` : '') +
          `📍 Hudud: ${this.esc([s.city, s.serviceArea, s.address].filter(Boolean).join(', '))}\n` +
          `🍰 Mahsulotlar: ${s._count.products} ta • 📦 Buyurtmalar: ${s._count.orders} ta`;

        const actionRow: any[] = [];
        if (s.approvalStatus !== 'APPROVED') {
          actionRow.push({ text: '✅ Tasdiqlash', callback_data: `admin_seller_status:${s.id}:APPROVED` });
        }
        if (s.approvalStatus === 'PENDING') {
          actionRow.push({ text: '❌ Rad etish', callback_data: `admin_seller_status:${s.id}:REJECTED` });
        }
        if (s.approvalStatus === 'APPROVED') {
          actionRow.push({ text: '⛔ Bloklash', callback_data: `admin_seller_status:${s.id}:SUSPENDED` });
        }

        const rows: any[] = [];
        if (actionRow.length > 0) rows.push(actionRow);
        rows.push([
          { text: '🌐 Do‘kon sahifasi', web_app: { url: `${webAppUrl}/sellers/${s.slug}` } },
        ]);

        await TelegramBotTransport.sendMessageWithMarkup(token, chatId, text, { inline_keyboard: rows });
      }

      const navRow: any[] = [];
      if (meta.page > 1) {
        navRow.push({ text: '⬅️ Oldingi', callback_data: `admin_sellers:${statusFilter}:${meta.page - 1}` });
      }
      if (meta.page < meta.totalPages) {
        navRow.push({ text: `➡️ Keyingi (${meta.page + 1}/${meta.totalPages})`, callback_data: `admin_sellers:${statusFilter}:${meta.page + 1}` });
      }

      const footerRows: any[] = [];
      if (navRow.length > 0) footerRows.push(navRow);
      footerRows.push([
        { text: '⏳ Kutilmoqda', callback_data: 'admin_sellers:PENDING:1' },
        { text: '✅ Tasdiqlangan', callback_data: 'admin_sellers:APPROVED:1' },
        { text: '📋 Barchasi', callback_data: 'admin_sellers:ALL:1' },
      ]);
      footerRows.push([{ text: '🛡️ Admin Panel (Sayt)', web_app: { url: `${webAppUrl}/admin/sellers` } }]);

      await TelegramBotTransport.sendMessageWithMarkup(token, chatId, 'Boshqa toifa yoki sahifa 👇', {
        inline_keyboard: footerRows,
      });
    } catch (err: any) {
      await TelegramBotTransport.sendMessageWithMarkup(
        token,
        chatId,
        `⚠️ Sotuvchilarni yuklashda xatolik: ${this.esc(err?.message || 'Xato')}`
      );
    }
  }

  static async sendAdminOrders(token: string, chatId: number, webAppUrl: string, page = 1) {
    try {
      const { orders, meta } = await AdminService.getAllOrders({ page, limit: 6 });

      if (orders.length === 0) {
        await TelegramBotTransport.sendMessageWithMarkup(
          token,
          chatId,
          '📦 *Platformadagi buyurtmalar*\n\nHozircha buyurtmalar yo‘q.',
          {
            inline_keyboard: [
              [{ text: '🛡️ Admin Panel (Buyurtmalar)', web_app: { url: `${webAppUrl}/admin/orders` } }],
            ],
          }
        );
        return;
      }

      const lines = orders.map((o: any, idx: number) => {
        const num = (meta.page - 1) * meta.limit + idx + 1;
        const statusTxt = TelegramService.formatStatusUz(o.status);
        const totalTxt = Number(o.total).toLocaleString('ru-RU');
        return (
          `${num}. *#${this.esc(o.orderNumber)}* — *${totalTxt} ${o.currency}*\n` +
          `   📌 ${statusTxt}\n` +
          `   🏪 ${this.esc(o.seller?.storeName || '-')} • 👤 ${this.esc(o.customerName)} (${this.esc(o.customerPhone)})`
        );
      });

      const navRow: any[] = [];
      if (meta.page > 1) navRow.push({ text: '⬅️ Oldingi', callback_data: `admin_orders:${meta.page - 1}` });
      if (meta.page < meta.totalPages) navRow.push({ text: '➡️ Keyingi', callback_data: `admin_orders:${meta.page + 1}` });

      const rows: any[] = [];
      if (navRow.length > 0) rows.push(navRow);
      rows.push([{ text: '🛡️ Admin Panel (Barcha buyurtmalar)', web_app: { url: `${webAppUrl}/admin/orders` } }]);

      await TelegramBotTransport.sendLongMessageWithMarkup(
        token,
        chatId,
        `📦 *Platformadagi buyurtmalar (${meta.total} ta • Sahifa ${meta.page}/${meta.totalPages}):*\n\n${lines.join('\n\n')}`,
        { inline_keyboard: rows }
      );
    } catch (err: any) {
      await TelegramBotTransport.sendMessageWithMarkup(
        token,
        chatId,
        `⚠️ Buyurtmalarni yuklashda xatolik: ${this.esc(err?.message || 'Xato')}`
      );
    }
  }

  static async sendAdminReports(token: string, chatId: number, webAppUrl: string) {
    try {
      const reports = await prisma.report.findMany({
        where: { status: 'PENDING' },
        include: {
          reporterUser: { select: { firstName: true, lastName: true, phone: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 6,
      });

      if (reports.length === 0) {
        await TelegramBotTransport.sendMessageWithMarkup(
          token,
          chatId,
          '🚩 *Shikoyatlar (Reports)*\n\n✅ Hozircha ko‘rib chiqilmagan yangi shikoyatlar yo‘q.',
          {
            inline_keyboard: [
              [{ text: '🛡️ Admin Panel (Shikoyatlar)', web_app: { url: `${webAppUrl}/admin/reports` } }],
            ],
          }
        );
        return;
      }

      for (const r of reports) {
        const reporter = r.reporterUser
          ? `${r.reporterUser.firstName} ${r.reporterUser.lastName} (${r.reporterUser.phone})`
          : 'Noma’lum';
        const text =
          `🚩 *Yangi shikoyat*\n` +
          `🎯 Turi: *${this.esc(r.targetType)}* (ID: \`${r.targetId.slice(0, 8)}\`)\n` +
          `👤 Yuboruvchi: ${this.esc(reporter)}\n` +
          `📝 Sabab: ${this.esc(r.reason)}`;

        await TelegramBotTransport.sendMessageWithMarkup(token, chatId, text, {
          inline_keyboard: [
            [
              { text: '✅ Hal qilindi', callback_data: `admin_report:${r.id}:RESOLVED` },
              { text: '🗑️ Rad etish', callback_data: `admin_report:${r.id}:DISMISSED` },
            ],
            [{ text: '🛡️ Panelda ko‘rish', web_app: { url: `${webAppUrl}/admin/reports` } }],
          ],
        });
      }
    } catch (err: any) {
      await TelegramBotTransport.sendMessageWithMarkup(
        token,
        chatId,
        `⚠️ Shikoyatlarni yuklashda xatolik: ${this.esc(err?.message || 'Xato')}`
      );
    }
  }

  static async handleAdminCallback(
    token: string,
    cbId: string,
    chatId: number,
    messageId: number | undefined,
    data: string,
    adminUserId: string,
    webAppUrl: string
  ) {
    const answerCb = async (text: string, showAlert = false) => {
      await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callback_query_id: cbId, text, show_alert: showAlert }),
      }).catch(() => {});
    };

    if (data.startsWith('admin_sellers:')) {
      await answerCb('Yuklanmoqda...');
      const [, statusStr, pageStr] = data.split(':');
      const status = (statusStr as 'PENDING' | 'APPROVED' | 'SUSPENDED' | 'ALL') || 'PENDING';
      const page = Math.max(1, Number(pageStr) || 1);
      await this.sendAdminSellers(token, chatId, webAppUrl, status, page);
      return;
    }

    if (data.startsWith('admin_orders:')) {
      await answerCb('Yuklanmoqda...');
      const page = Math.max(1, Number(data.split(':')[1]) || 1);
      await this.sendAdminOrders(token, chatId, webAppUrl, page);
      return;
    }

    if (data === 'admin_reports') {
      await answerCb('Yuklanmoqda...');
      await this.sendAdminReports(token, chatId, webAppUrl);
      return;
    }

    if (data.startsWith('admin_seller_status:')) {
      const [, sellerId, statusStr] = data.split(':');
      const nextStatus = statusStr as SellerApprovalStatus;
      try {
        const updated = await AdminService.updateSellerApproval(adminUserId, sellerId, nextStatus);
        const label =
          nextStatus === 'APPROVED'
            ? `✅ "${updated.storeName}" tasdiqlandi!`
            : nextStatus === 'REJECTED'
              ? `❌ "${updated.storeName}" rad etildi.`
              : `⛔ "${updated.storeName}" bloklandi.`;

        await answerCb(label);

        if (messageId) {
          await fetch(`https://api.telegram.org/bot${token}/editMessageReplyMarkup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              message_id: messageId,
              reply_markup: {
                inline_keyboard: [
                  [{ text: '🌐 Do‘kon sahifasi', web_app: { url: `${webAppUrl}/sellers/${updated.slug}` } }],
                ],
              },
            }),
          }).catch(() => {});
        }

        await TelegramBotTransport.sendMessageWithMarkup(token, chatId, label);

        // Also notify the seller on Telegram if connected
        if (updated.telegramChatId) {
          const sellerMsg =
            nextStatus === 'APPROVED'
              ? `🎉 *Tabriklaymiz!* Sizning *"${this.esc(updated.storeName)}"* do‘koningiz admin tomonidan tasdiqlandi! Endi shirinliklaringiz katalogda ko‘rinadi.`
              : nextStatus === 'REJECTED'
                ? `❌ *"${this.esc(updated.storeName)}"* do‘kon arizangiz rad etildi. Ma’lumotlarni tekshirib admin bilan bog‘laning.`
                : `⛔ *"${this.esc(updated.storeName)}"* do‘koningiz vaqtincha bloklandi.`;
          await TelegramService.sendDirectMessage(updated.telegramChatId.toString(), sellerMsg).catch(() => {});
        }
      } catch (err: any) {
        await answerCb(err?.message || 'Xatolik yuz berdi', true);
      }
      return;
    }

    if (data.startsWith('admin_report:')) {
      const [, reportId, nextStatus] = data.split(':');
      try {
        await prisma.report.update({
          where: { id: reportId },
          data: {
            status: nextStatus === 'RESOLVED' ? 'RESOLVED' : 'DISMISSED',
            resolvedByUserId: adminUserId,
            resolutionNotes: 'Telegram bot orqali ko‘rib chiqildi',
          },
        });
        const label = nextStatus === 'RESOLVED' ? '✅ Shikoyat hal qilindi deb belgilandi.' : '🗑️ Shikoyat rad etildi.';
        await answerCb(label);
        if (messageId) {
          await fetch(`https://api.telegram.org/bot${token}/editMessageReplyMarkup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              message_id: messageId,
              reply_markup: { inline_keyboard: [] },
            }),
          }).catch(() => {});
        }
        await TelegramBotTransport.sendMessageWithMarkup(token, chatId, label);
      } catch (err: any) {
        await answerCb(err?.message || 'Xatolik', true);
      }
    }
  }
}
