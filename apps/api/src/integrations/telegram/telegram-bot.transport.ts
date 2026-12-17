import fs from 'fs';
import path from 'path';
import { prisma } from '../../config/database';
import { uploadDir } from '../../middleware/upload';

export interface UploadedPhotoPayload {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}

export class TelegramBotTransport {
  static async sendLongMessageWithMarkup(
    token: string,
    chatId: number,
    text: string,
    replyMarkup?: unknown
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

  private static sanitizeReplyMarkupFallback(replyMarkup: unknown): unknown | undefined {
    if (!replyMarkup || typeof replyMarkup !== 'object') return undefined;
    const raw = replyMarkup as { keyboard?: unknown[][] };
    if (!Array.isArray(raw.keyboard)) return undefined;

    return {
      ...raw,
      keyboard: raw.keyboard.map((row) =>
        Array.isArray(row)
          ? row.map((btn) => {
              if (btn && typeof btn === 'object' && 'text' in btn) {
                return { text: String((btn as { text: unknown }).text) };
              }
              return btn;
            })
          : row
      ),
    };
  }

  static async sendMessageWithMarkup(
    token: string,
    chatId: number,
    text: string,
    replyMarkup?: unknown
  ): Promise<{ ok: boolean; error_code?: number; description?: string }> {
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
      const data: any = await res.json();
      if (!data.ok) {
        console.warn(`[Telegram Bot] sendMessage error (${data.error_code}): ${data.description}`);
        if (String(data.description || '').includes('parse entities')) {
          const fallbackRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              text: text.replace(/[*_`]/g, ''),
              reply_markup: replyMarkup,
            }),
          });
          return await fallbackRes.json();
        }
        if (
          data.error_code === 400 &&
          replyMarkup &&
          !String(data.description || '').toLowerCase().includes('chat not found')
        ) {
          const safeKeyboard = this.sanitizeReplyMarkupFallback(replyMarkup);
          const plainRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              text: text.replace(/[*_`]/g, ''),
              ...(safeKeyboard ? { reply_markup: safeKeyboard } : {}),
            }),
          });
          return await plainRes.json();
        }
      }
      return data;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`Error sending message to chat ${chatId}:`, msg);
      return { ok: false, description: msg };
    }
  }

  private static async resolveUploadedPhotoBytes(rawUrl: string): Promise<UploadedPhotoPayload | null> {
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
    photo: UploadedPhotoPayload,
    caption: string,
    replyMarkup?: unknown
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

  static async sendPhoto(
    token: string,
    chatId: number,
    rawPhotoUrl: string,
    fullCaption: string,
    webAppBaseUrl: string,
    replyMarkup?: unknown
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

      const targetUrl =
        rawPhotoUrl.startsWith('http://') || rawPhotoUrl.startsWith('https://')
          ? rawPhotoUrl
          : `${webAppBaseUrl}${rawPhotoUrl.startsWith('/') ? '' : '/'}${rawPhotoUrl}`;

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

      const imgRes = await fetch(targetUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; SweetCandyBot/1.0)',
          Accept: 'image/*,*/*;q=0.8',
        },
      });
      if (imgRes.ok) {
        const arrBuf = await imgRes.arrayBuffer();
        const mime = (imgRes.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
        const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
        const uploaded = await this.uploadPhotoMultipart(
          token,
          chatId,
          { buffer: Buffer.from(arrBuf), filename: `image.${ext}`, mimeType: mime },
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

      await this.sendLongMessageWithMarkup(token, chatId, fullCaption, replyMarkup);
    } catch {
      await this.sendLongMessageWithMarkup(token, chatId, fullCaption, replyMarkup);
    }
  }
}
