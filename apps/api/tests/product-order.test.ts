import { describe, it, expect, vi } from 'vitest';
import { generateOrderNumber } from '../src/utils/order-number';
import { createProductSchema } from '../src/validators/product.validator';
import { createOrderSchema, updateOrderStatusSchema } from '../src/validators/order.validator';
import { TelegramService } from '../src/integrations/telegram/telegram.service';
import { TelegramBotRunner } from '../src/integrations/telegram/telegram-bot.runner';
import { TelegramBotTransport } from '../src/integrations/telegram/telegram-bot.transport';
import { TelegramController } from '../src/controllers/telegram.controller';
import { getPublicAppUrl } from '../src/config/env';
import { OrderService } from '../src/services/order.service';
import { AdminService } from '../src/services/admin.service';
import { prisma } from '../src/config/database';
import '../src/utils/response';

describe('SweetMarket Product, Order & Telegram Tests', () => {
  it('should generate properly formatted order numbers (SM-YYMM-XXXX)', () => {
    const num1 = generateOrderNumber();
    const num2 = generateOrderNumber();

    expect(num1).toMatch(/^SM-\d{4}-\d{4}$/);
    expect(num2).toMatch(/^SM-\d{4}-\d{4}$/);
    expect(num1).not.toBe(num2);
  });

  it('should validate dessert product creation schema', () => {
    const validProduct = createProductSchema.safeParse({
      name: 'Pistachio Raspberry Macaron Tower',
      categoryId: 'a0000000-0000-0000-0000-000000000001',
      description: 'Handcrafted French macarons with Sicilian pistachio ganache and raspberry puree.',
      price: 185000,
      currency: 'UZS',
      preparationTimeHours: 6,
      portionSize: '24 macarons',
      ingredients: [
        { name: 'Almond flour', isAllergen: true },
        { name: 'Pistachio paste', isAllergen: true },
        { name: 'Raspberries', isAllergen: false },
        { name: 'Egg whites', isAllergen: true },
      ],
      imageUrls: ['https://images.unsplash.com/photo-1558961363-fa8fdf82db35'],
    });

    expect(validProduct.success).toBe(true);

    const invalidPrice = createProductSchema.safeParse({
      name: 'Invalid Price Cake',
      categoryId: 'a0000000-0000-0000-0000-000000000001',
      description: 'Too short',
      price: -500, // Negative price invalid
    });
    expect(invalidPrice.success).toBe(false);
  });

  it('should validate order creation requirements (delivery address mandatory for DELIVERY)', () => {
    // Delivery without address -> invalid
    const invalidDelivery = createOrderSchema.safeParse({
      sellerId: 'a0000000-0000-0000-0000-000000000002',
      items: [{ productId: 'a0000000-0000-0000-0000-000000000003', quantity: 2 }],
      requestedDate: '2026-12-25',
      requestedTime: '15:00',
      deliveryType: 'DELIVERY',
      deliveryAddress: '', // Empty address should fail
      customerName: 'Aziz Rakhimov',
      customerPhone: '+998901234567',
    });
    expect(invalidDelivery.success).toBe(false);

    // Valid pickup order without delivery address -> passes
    const validPickup = createOrderSchema.safeParse({
      sellerId: 'a0000000-0000-0000-0000-000000000002',
      items: [{ productId: 'a0000000-0000-0000-0000-000000000003', quantity: 1 }],
      requestedDate: '2026-12-25',
      requestedTime: '14:00',
      deliveryType: 'PICKUP',
      customerName: 'Aziz Rakhimov',
      customerPhone: '+998901234567',
    });
    expect(validPickup.success).toBe(true);
  });

  it('should handle Telegram /start token validation safely with mocked DB', async () => {
    vi.spyOn(prisma.telegramConnection, 'findUnique').mockResolvedValue(null as any);

    const result = await TelegramService.handleTelegramStartCommand(12345678, 'test-nonexistent-token');
    expect(result.success).toBe(false);
    expect(result.message).toContain('Invalid or unrecognized');
  });

  it('should dispatch webhook updates through TelegramBotRunner in serverless webhook handler', async () => {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN';
    const handleSpy = vi.spyOn(TelegramBotRunner, 'handleUpdate').mockResolvedValue(undefined);

    const jsonMock = vi.fn();
    const res = { status: vi.fn().mockReturnValue({ json: jsonMock }) } as any;
    const req = {
      body: {
        update_id: 999,
        message: { message_id: 1, chat: { id: 42 }, from: { id: 42, is_bot: false, first_name: 'Ali' }, date: 1, text: '/start' },
      },
    } as any;

    await TelegramController.handleWebhook(req, res, vi.fn());

    expect(handleSpy).toHaveBeenCalledWith('123456:TEST_TOKEN', req.body);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(jsonMock).toHaveBeenCalledWith({ ok: true });
    handleSpy.mockRestore();
  });

  it('should send complete bot overview and escape special Markdown chars on /start', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      json: async () => ({ ok: true }),
    } as any);

    await TelegramBotRunner.handleUpdate('123456:TEST_TOKEN', {
      update_id: 1000,
      message: {
        message_id: 2,
        chat: { id: 777, type: 'private' },
        from: { id: 777, is_bot: false, first_name: 'Fayzulloh_Dev' },
        date: 1,
        text: '/start@sweet_candy_uz_bot',
      },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const firstCallBody = JSON.parse((fetchSpy.mock.calls[0][1] as any).body);
    expect(firstCallBody.text).toContain('Fayzulloh\\_Dev');
    expect(firstCallBody.text).toContain('xush kelibsiz');
    expect(firstCallBody.text).toContain('Assalomu alaykum');
    expect(firstCallBody.reply_markup.inline_keyboard[0][0].web_app.url).toMatch(/^https:\/\//);
    expect(firstCallBody.reply_markup.inline_keyboard[0][1].web_app.url).toMatch(/\/login$/);

    const secondCallBody = JSON.parse((fetchSpy.mock.calls[1][1] as any).body);
    expect(secondCallBody.reply_markup.is_persistent).toBe(true);
    const mainButtonCount = secondCallBody.reply_markup.keyboard.flat().length;
    expect(mainButtonCount).toBe(5);
    fetchSpy.mockRestore();
  });

  it('should switch to 4 contextual buttons in Prices/Products and return to 5 buttons on Ortga qaytish', async () => {
    const prodSpy = vi.spyOn(prisma.product, 'findMany').mockResolvedValue([
      {
        id: 'p-1',
        name: 'Shokoladli tort',
        price: 250000,
        currency: 'UZS',
        preparationTimeHours: 4,
        description: 'Mazali tort',
        seller: { storeName: 'SweetHome' },
        category: { name: 'Cakes' },
        images: [],
      } as any,
    ]);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      json: async () => ({ ok: true }),
    } as any);

    await TelegramBotRunner.handleUpdate('123456:TEST_TOKEN', {
      update_id: 1001,
      message: {
        message_id: 3,
        chat: { id: 777, type: 'private' },
        from: { id: 777, is_bot: false, first_name: 'Ali' },
        date: 1,
        text: '💰 Narxlar',
      },
    });

    const priceBody = JSON.parse((fetchSpy.mock.calls[0][1] as any).body);
    expect(priceBody.text).toContain('Shokoladli tort');
    expect(priceBody.text).toContain('250');

    const priceKbBody = JSON.parse((fetchSpy.mock.calls[1][1] as any).body);
    const priceButtons = priceKbBody.reply_markup.keyboard.flat();
    expect(priceButtons).toHaveLength(4);
    expect(priceButtons.some((b: any) => b.text.includes('Ortga qaytish'))).toBe(true);

    fetchSpy.mockClear();

    await TelegramBotRunner.handleUpdate('123456:TEST_TOKEN', {
      update_id: 1002,
      message: {
        message_id: 4,
        chat: { id: 777, type: 'private' },
        from: { id: 777, is_bot: false, first_name: 'Ali' },
        date: 1,
        text: '⬅️ Ortga qaytish',
      },
    });

    const backKbBody = JSON.parse((fetchSpy.mock.calls[1][1] as any).body);
    expect(backKbBody.reply_markup.keyboard.flat()).toHaveLength(5);

    prodSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('should send seller notification with Qabul qilish button and accept order on callback', async () => {
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN';

    const orderSpy = vi.spyOn(prisma.order, 'findUnique').mockResolvedValue({
      id: 'ord-1',
      orderNumber: 'SM-2611-0001',
      sellerId: 'sel-1',
      customerName: 'Dilnoza_K',
      customerPhone: '+998901112233',
      requestedDate: new Date('2026-12-01'),
      requestedTime: '14:00 - 16:00',
      deliveryType: 'DELIVERY',
      deliveryAddress: 'Chilonzor 5',
      total: 275000,
      currency: 'UZS',
      customerMessage: null,
      items: [{ productNameSnapshot: 'napalion', quantity: 1, lineTotal: 250000 }],
      seller: {
        id: 'sel-1',
        userId: 'user-sel-1',
        telegramConnected: true,
        telegramChatId: BigInt(555000),
      },
    } as any);
    const notifFindSpy = vi.spyOn(prisma.telegramNotification, 'findFirst').mockResolvedValue(null);
    const notifCreateSpy = vi.spyOn(prisma.telegramNotification, 'create').mockResolvedValue({ id: 'log-1' } as any);
    const notifUpdateSpy = vi.spyOn(prisma.telegramNotification, 'update').mockResolvedValue({ id: 'log-1' } as any);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      json: async () => ({ ok: true }),
    } as any);

    const notifyRes = await TelegramService.sendOrderNotification('ord-1');
    expect(notifyRes.delivered).toBe(true);

    const sendBody = JSON.parse((fetchSpy.mock.calls[0][1] as any).body);
    expect(sendBody.text).toContain('SIZGA YANGI BUYURTMA KELDI');
    expect(sendBody.text).toContain('Dilnoza\\_K');
    expect(sendBody.reply_markup.inline_keyboard[0][0].text).toContain('Qabul qilish');
    expect(sendBody.reply_markup.inline_keyboard[0][0].callback_data).toBe('order_accept:ord-1');
    expect(sendBody.reply_markup.inline_keyboard[0][1].callback_data).toBe('order_reject:ord-1');

    fetchSpy.mockClear();
    const updateStatusSpy = vi.spyOn(OrderService, 'updateOrderStatus').mockResolvedValue({ id: 'ord-1', status: 'ACCEPTED' } as any);

    await TelegramBotRunner.handleUpdate('123456:TEST_TOKEN', {
      update_id: 2001,
      callback_query: {
        id: 'cb-1',
        from: { id: 555000, first_name: 'Baker' },
        message: { message_id: 88, chat: { id: 555000 } },
        data: 'order_accept:ord-1',
      },
    });

    expect(updateStatusSpy).toHaveBeenCalledWith(
      'ord-1',
      'ACCEPTED',
      'user-sel-1',
      'sel-1',
      false,
      { sellerNotes: 'Telegram bot orqali qabul qilindi' }
    );
    expect(fetchSpy).toHaveBeenCalledTimes(3); // answerCallbackQuery + editMessageReplyMarkup + confirmation sendMessage

    orderSpy.mockRestore();
    notifFindSpy.mockRestore();
    notifCreateSpy.mockRestore();
    notifUpdateSpy.mockRestore();
    updateStatusSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('should serialize BigInt values safely in JSON responses', () => {
    const payload = {
      user: {
        id: 'u-1',
        sellerProfile: {
          id: 'sel-1',
          telegramChatId: BigInt('7189234567'),
        },
      },
    };
    expect(() => JSON.stringify(payload)).not.toThrow();
    expect(JSON.parse(JSON.stringify(payload)).user.sellerProfile.telegramChatId).toBe('7189234567');
  });

  it('should generate and verify compact customer Telegram link tokens (<= 64 chars)', () => {
    const userId = 'a0000000-0000-0000-0000-000000000123';
    const { token, botUrl } = TelegramService.generateCustomerLinkToken(userId);
    expect(token.length).toBeLessThanOrEqual(64);
    expect(/^[A-Za-z0-9_-]+$/.test(token)).toBe(true);
    expect(botUrl).toContain(`?start=${token}`);
    expect(TelegramService.verifyCustomerLinkToken(token)).toBe(userId);
  });

  it('should enforce READY permission before OUT_FOR_DELIVERY and send Yandex link to customer Telegram', async () => {
    expect(
      updateOrderStatusSchema.safeParse({
        status: 'OUT_FOR_DELIVERY',
        trackingUrl: 'https://go.yandex/track/12345',
      }).success
    ).toBe(true);

    // 1. Block OUT_FOR_DELIVERY when order is still PREPARING
    const preparingFindSpy = vi.spyOn(prisma.order, 'findUnique').mockResolvedValueOnce({
      id: 'ord-2',
      orderNumber: 'SM-2611-2222',
      sellerId: 'sel-1',
      status: 'PREPARING',
      seller: { id: 'sel-1', storeName: "Azizov's Cakes" },
    } as any);

    await expect(
      OrderService.updateOrderStatus('ord-2', 'OUT_FOR_DELIVERY', 'user-sel-1', 'sel-1', false, {
        trackingUrl: 'https://go.yandex/track/12345',
      })
    ).rejects.toThrow(/Tayyor/i);
    preparingFindSpy.mockRestore();

    // 2. Allow OUT_FOR_DELIVERY when READY + valid Yandex URL and notify customer on Telegram
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN';
    const readyFindSpy = vi
      .spyOn(prisma.order, 'findUnique')
      .mockResolvedValueOnce({
        id: 'ord-3',
        orderNumber: 'SM-2611-3333',
        sellerId: 'sel-1',
        customerId: 'cust-1',
        status: 'READY',
        dispatchedAt: null,
        seller: { id: 'sel-1', storeName: "Azizov's Cakes" },
      } as any)
      .mockResolvedValueOnce({
        id: 'ord-3',
        orderNumber: 'SM-2611-3333',
        customerName: 'Dilnoza',
        deliveryType: 'DELIVERY',
        trackingUrl: 'https://go.yandex/track/999',
        customer: { id: 'cust-1', firstName: 'Dilnoza', telegramChatId: BigInt(888777666) },
        seller: { id: 'sel-1', storeName: "Azizov's Cakes", publicPhone: '+998901234567' },
      } as any);

    const txSpy = vi.spyOn(prisma, '$transaction').mockImplementationOnce(async (cb: any) =>
      cb({
        order: {
          update: vi.fn().mockResolvedValue({
            id: 'ord-3',
            orderNumber: 'SM-2611-3333',
            customerId: 'cust-1',
            status: 'OUT_FOR_DELIVERY',
            trackingUrl: 'https://go.yandex/track/999',
          }),
        },
        notification: { create: vi.fn().mockResolvedValue({ id: 'n-1' }) },
      })
    );

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      json: async () => ({ ok: true }),
    } as any);

    const res: any = await OrderService.updateOrderStatus(
      'ord-3',
      'OUT_FOR_DELIVERY',
      'user-sel-1',
      'sel-1',
      false,
      { trackingUrl: 'https://go.yandex/track/999' }
    );

    expect(res.status).toBe('OUT_FOR_DELIVERY');
    expect(res.trackingUrl).toBe('https://go.yandex/track/999');
    expect(res.telegramNotification.delivered).toBe(true);

    const tgBody = JSON.parse((fetchSpy.mock.calls[0][1] as any).body);
    expect(tgBody.chat_id).toBe('888777666');
    expect(tgBody.text).toContain('tez orada keladi');
    expect(tgBody.text).toContain('https://go.yandex/track/999');
    expect(tgBody.reply_markup.inline_keyboard[0][0].url).toBe('https://go.yandex/track/999');

    readyFindSpy.mockRestore();
    txSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('should send uploaded product photo bytes and complete site details on Shirinliklar button', async () => {
    const prodSpy = vi.spyOn(prisma.product, 'findMany').mockResolvedValueOnce([
      {
        id: 'prod-cake-1',
        name: 'Napoleon Tort',
        price: 220000,
        currency: 'UZS',
        preparationTimeHours: 6,
        portionSize: '8 kishi',
        weightGrams: 1200,
        minimumQuantity: 1,
        availabilityStatus: 'AVAILABLE',
        ratingAverage: 4.9,
        ratingCount: 12,
        description: 'Uy sharoitida tabiiy sariyog‘ bilan pishirilgan Napoleon torti.',
        category: { name: 'Tortlar' },
        ingredients: [
          { name: 'Sariyog‘', isAllergen: false },
          { name: 'Sut', isAllergen: true },
        ],
        images: [{ url: 'http://localhost:4000/uploads/napoleon.jpg' }],
        seller: {
          id: 'sel-1',
          slug: 'azizov-cakes',
          storeName: 'Azizov Cakes',
          city: 'Tashkent',
          serviceArea: 'Chilonzor',
          showPublicPhone: true,
          publicPhone: '+998901234567',
        },
      } as any,
    ]);

    const uploadSpy = vi.spyOn(prisma.uploadedFile, 'findUnique').mockResolvedValueOnce({
      filename: 'napoleon.jpg',
      mimeType: 'image/jpeg',
      data: Buffer.from([0xff, 0xd8, 0xff]),
    } as any);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      json: async () => ({ ok: true }),
    } as any);

    await TelegramBotRunner.handleUpdate('123456:TEST_TOKEN', {
      update_id: 3001,
      message: {
        message_id: 10,
        chat: { id: 909 },
        from: { id: 909, is_bot: false, first_name: 'Madina' },
        date: 1,
        text: '🍰 Shirinliklar',
      },
    });

    const photoCall = fetchSpy.mock.calls.find(([url]) => String(url).endsWith('/sendPhoto'));
    expect(photoCall).toBeDefined();
    expect(uploadSpy).toHaveBeenCalledWith({ where: { filename: 'napoleon.jpg' } });
    const form = (photoCall![1] as any).body as FormData;
    const caption = String(form.get('caption'));
    expect(caption).toContain('Napoleon Tort');
    expect(caption).toContain('Tortlar');
    expect(caption).toContain('220');
    expect(caption).toContain('8 kishi');
    expect(caption).toContain('1200 g');
    expect(caption).toContain('Sariyog');
    expect(caption).toContain('+998901234567');

    prodSpy.mockRestore();
    uploadSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('should filter sweets by typed min-max price range sorted lowest to highest', async () => {
    const prodSpy = vi.spyOn(prisma.product, 'findMany').mockResolvedValueOnce([
      {
        id: 'p-10',
        name: 'Ekler',
        price: 120000,
        currency: 'UZS',
        preparationTimeHours: 2,
        description: 'Yumshoq ekler',
        availabilityStatus: 'AVAILABLE',
        images: [],
        ingredients: [],
        category: { name: 'Pishiriqlar' },
        seller: { id: 'sel-1', storeName: 'SweetHome' },
      } as any,
    ]);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      json: async () => ({ ok: true }),
    } as any);

    await TelegramBotRunner.handleUpdate('123456:TEST_TOKEN', {
      update_id: 3002,
      message: {
        message_id: 11,
        chat: { id: 909 },
        from: { id: 909, is_bot: false, first_name: 'Madina' },
        date: 1,
        text: '100000 - 200000',
      },
    });

    expect(prodSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          price: { gte: 100000, lte: 200000 },
        }),
        orderBy: { price: 'asc' },
      })
    );

    const bodies = fetchSpy.mock.calls.map(([, init]) => JSON.parse((init as any).body));
    expect(bodies.some((b) => String(b.text || '').includes('Ekler'))).toBe(true);

    prodSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('should list all bakeries with uploaded photos and details on Qandolatchi kabineti, and orders on Buyurtmalarim', async () => {
    const sellersSpy = vi.spyOn(prisma.sellerProfile, 'findMany').mockResolvedValueOnce([
      {
        id: 'sel-1',
        slug: 'malika-sweets',
        storeName: 'Malika Sweets',
        approvalStatus: 'APPROVED',
        ratingAverage: 4.8,
        ratingCount: 5,
        city: 'Tashkent',
        district: 'Mirzo Ulugbek',
        serviceArea: 'Toshkent bo‘ylab',
        address: 'Buyuk Ipak Yoli 12',
        showPublicPhone: true,
        publicPhone: '+998907778899',
        description: 'Barcha turdagi uy tortlari.',
        logoUrl: '/uploads/malika-logo.jpg',
        coverImageUrl: null,
        user: { firstName: 'Malika', lastName: 'Karimova', phone: '+998907778899' },
        products: [{ id: 'p-1', name: 'Medovik', price: 180000, currency: 'UZS', images: [] }],
        _count: { products: 4, orders: 9 },
      } as any,
    ]);
    const mySellerSpy = vi.spyOn(prisma.sellerProfile, 'findFirst').mockResolvedValue(null);
    const uploadSpy = vi.spyOn(prisma.uploadedFile, 'findUnique').mockResolvedValue({
      filename: 'malika-logo.jpg',
      mimeType: 'image/jpeg',
      data: Buffer.from([0xff, 0xd8, 0xff]),
    } as any);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      json: async () => ({ ok: true }),
    } as any);

    await TelegramBotRunner.handleUpdate('123456:TEST_TOKEN', {
      update_id: 3003,
      message: {
        message_id: 12,
        chat: { id: 909 },
        from: { id: 909, is_bot: false, first_name: 'Madina' },
        date: 1,
        text: '👨‍🍳 Qandolatchi kabineti',
      },
    });

    const sellerPhotoCall = fetchSpy.mock.calls.find(([url]) => String(url).endsWith('/sendPhoto'));
    expect(sellerPhotoCall).toBeDefined();
    const sellerCaption = String(((sellerPhotoCall![1] as any).body as FormData).get('caption'));
    expect(sellerCaption).toContain('Malika Sweets');
    expect(sellerCaption).toContain('Buyuk Ipak Yoli 12');
    expect(sellerCaption).toContain('+998907778899');
    expect(sellerCaption).toContain('Medovik');

    fetchSpy.mockClear();
    const userFindSpy = vi.spyOn(prisma.user, 'findMany').mockResolvedValueOnce([{ id: 'u-cust-1', firstName: 'Madina' } as any]);
    const orderFindSpy = vi.spyOn(prisma.order, 'findMany').mockResolvedValueOnce([
      {
        id: 'ord-55',
        orderNumber: 'SM-2612-0055',
        sellerId: 'sel-1',
        status: 'OUT_FOR_DELIVERY',
        customerName: 'Madina',
        customerPhone: '+998901112233',
        requestedDate: new Date('2026-12-02'),
        requestedTime: '14:00 - 16:00',
        deliveryType: 'DELIVERY',
        deliveryAddress: 'Yunusobod 4',
        total: 205000,
        currency: 'UZS',
        trackingUrl: 'https://go.yandex/track/55',
        seller: { storeName: 'Malika Sweets', publicPhone: '+998907778899', logoUrl: '/uploads/malika-logo.jpg' },
        items: [
          {
            productNameSnapshot: 'Medovik',
            productImageSnapshot: '/uploads/malika-logo.jpg',
            unitPriceSnapshot: 180000,
            quantity: 1,
            lineTotal: 180000,
          },
        ],
      } as any,
    ]);

    await TelegramBotRunner.handleUpdate('123456:TEST_TOKEN', {
      update_id: 3004,
      message: {
        message_id: 13,
        chat: { id: 909 },
        from: { id: 909, is_bot: false, first_name: 'Madina' },
        date: 1,
        text: '📦 Buyurtmalarim',
      },
    });

    const ordPhotoCall = fetchSpy.mock.calls.find(([url]) => String(url).endsWith('/sendPhoto'));
    expect(ordPhotoCall).toBeDefined();
    const ordCaption = String(((ordPhotoCall![1] as any).body as FormData).get('caption'));
    expect(ordCaption).toContain('SM-2612-0055');
    expect(ordCaption).toContain('Malika Sweets');
    expect(ordCaption).toContain('Yunusobod 4');
    expect(ordCaption).toContain('https://go.yandex/track/55');

    sellersSpy.mockRestore();
    mySellerSpy.mockRestore();
    uploadSpy.mockRestore();
    userFindSpy.mockRestore();
    orderFindSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('should include Telegram bot subscribers and Telegram-linked users in AdminService.getUsers without duplicates', async () => {
    const now = new Date('2026-12-17T10:00:00Z');
    const userFindSpy = vi.spyOn(prisma.user, 'findMany').mockImplementation(async (args: any) => {
      if (args?.select?.telegramChatId && !args?.select?.firstName) {
        return [{ telegramChatId: BigInt(111222) }] as any;
      }
      return [
        {
          id: 'u-tg-1',
          firstName: 'Aziza',
          lastName: 'Karimova',
          phone: 'tg_111222',
          email: null,
          role: 'CUSTOMER',
          status: 'ACTIVE',
          mustChangePassword: false,
          telegramChatId: BigInt(111222),
          telegramUsername: 'aziza_tg',
          createdAt: now,
          sellerProfile: null,
        },
        {
          id: 'u-web-1',
          firstName: 'Bobur',
          lastName: 'Valiev',
          phone: '+998901234567',
          email: 'bobur@example.com',
          role: 'CUSTOMER',
          status: 'ACTIVE',
          mustChangePassword: false,
          telegramChatId: null,
          telegramUsername: null,
          createdAt: new Date('2026-12-17T09:00:00Z'),
          sellerProfile: null,
        },
      ] as any;
    });
    const sellerFindSpy = vi.spyOn(prisma.sellerProfile, 'findMany').mockResolvedValueOnce([]);
    const settingsSpy = vi.spyOn(prisma.platformSetting, 'findMany').mockResolvedValueOnce([
      {
        key: 'tg_bot_user:111222',
        value: {
          chatId: '111222',
          firstName: 'Aziza',
          lastName: 'Karimova',
          username: 'aziza_tg',
          startedAt: '2026-12-17T08:00:00Z',
        },
        updatedAt: now,
      },
      {
        key: 'tg_bot_user:999888',
        value: {
          chatId: '999888',
          firstName: 'Jasur',
          lastName: 'BotUser',
          username: 'jasur_bot',
          startedAt: '2026-12-17T11:00:00Z',
        },
        updatedAt: new Date('2026-12-17T11:00:00Z'),
      },
    ] as any);

    const tgOnly = await AdminService.getUsers({ source: 'TELEGRAM' });
    expect(tgOnly.users).toHaveLength(2);
    expect(tgOnly.users[0]).toMatchObject({
      id: 'tg-bot-999888',
      firstName: 'Jasur',
      telegramUsername: 'jasur_bot',
      isBotOnly: true,
      registrationSource: 'TELEGRAM_BOT',
    });
    expect(tgOnly.users[1]).toMatchObject({
      id: 'u-tg-1',
      telegramChatId: '111222',
      telegramUsername: 'aziza_tg',
      telegramConnected: true,
      isBotOnly: false,
    });

    userFindSpy.mockRestore();
    sellerFindSpy.mockRestore();
    settingsSpy.mockRestore();
  });

  it('should register a new CUSTOMER user when sharing phone contact in Telegram bot', async () => {
    const findManySpy = vi.spyOn(prisma.user, 'findMany').mockResolvedValueOnce([]);
    const findFirstSpy = vi.spyOn(prisma.user, 'findFirst').mockResolvedValueOnce(null);
    const createSpy = vi.spyOn(prisma.user, 'create').mockResolvedValueOnce({ id: 'u-new-tg' } as any);

    const res = await TelegramService.linkOrRegisterCustomerByPhone(
      555444,
      '+998 90 555 44 33',
      'dilnoza_uz',
      { firstName: 'Dilnoza', lastName: 'Saidova' }
    );

    expect(res).toEqual({ matchedCount: 1, created: true });
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          firstName: 'Dilnoza',
          lastName: 'Saidova',
          phone: '+998905554433',
          role: 'CUSTOMER',
          telegramChatId: BigInt(555444),
          telegramUsername: 'dilnoza_uz',
        }),
      })
    );

    findManySpy.mockRestore();
    findFirstSpy.mockRestore();
    createSpy.mockRestore();
  });

  it('should send Telegram notifications to both seller (new order details) and customer (order sent) on createOrder', async () => {
    const sellerSpy = vi.spyOn(prisma.sellerProfile, 'findUnique').mockResolvedValueOnce({
      id: 'sel-1',
      userId: 'u-sel-1',
      storeName: 'SweetHome Bakery',
      approvalStatus: 'APPROVED',
      user: { id: 'u-sel-1', status: 'ACTIVE' },
    } as any);

    const prodSpy = vi.spyOn(prisma.product, 'findMany').mockResolvedValueOnce([
      {
        id: 'prod-1',
        name: 'Medovik Tort',
        price: 180000,
        availabilityStatus: 'AVAILABLE',
        minimumQuantity: 1,
        images: [{ url: '/uploads/medovik.jpg' }],
      } as any,
    ]);

    const createdOrderMock = {
      id: 'ord-created-1',
      orderNumber: 'SM-2612-8801',
      customerId: 'cust-1',
      sellerId: 'sel-1',
      status: 'PENDING',
      subtotal: 180000,
      deliveryFee: 25000,
      total: 205000,
      currency: 'UZS',
      requestedDate: new Date('2026-12-20'),
      requestedTime: '15:00 - 17:00',
      deliveryType: 'DELIVERY',
      deliveryAddress: 'Chilonzor 9, uy 14',
      customerName: 'Sarvar',
      customerPhone: '+998901234567',
      customerMessage: 'Tug‘ilgan kun muborak!',
      items: [
        {
          productNameSnapshot: 'Medovik Tort',
          unitPriceSnapshot: 180000,
          quantity: 1,
          lineTotal: 180000,
        },
      ],
      seller: {
        id: 'sel-1',
        storeName: 'SweetHome Bakery',
        telegramConnected: true,
        telegramChatId: BigInt(100200300),
        user: { telegramChatId: BigInt(100200300) },
      },
      customer: {
        id: 'cust-1',
        firstName: 'Sarvar',
        telegramChatId: BigInt(400500600),
      },
    };

    const txSpy = vi.spyOn(prisma, '$transaction').mockImplementationOnce(async (cb: any) =>
      cb({
        order: { create: vi.fn().mockResolvedValue(createdOrderMock) },
        notification: { create: vi.fn().mockResolvedValue({ id: 'n-1' }) },
      })
    );

    const orderFindSpy = vi.spyOn(prisma.order, 'findUnique').mockImplementation(async () => createdOrderMock as any);
    const tgNotifFindSpy = vi.spyOn(prisma.telegramNotification, 'findFirst').mockResolvedValueOnce(null);
    const tgNotifCreateSpy = vi.spyOn(prisma.telegramNotification, 'create').mockResolvedValueOnce({ id: 'tgn-1' } as any);
    const tgNotifUpdateSpy = vi.spyOn(prisma.telegramNotification, 'update').mockResolvedValueOnce({ id: 'tgn-1' } as any);

    const origToken = process.env.TELEGRAM_BOT_TOKEN;
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_TOKEN';

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      json: async () => ({ ok: true }),
    } as any);

    const result = await OrderService.createOrder({
      customerId: 'cust-1',
      sellerId: 'sel-1',
      items: [{ productId: 'prod-1', quantity: 1 }],
      requestedDate: '2026-12-20',
      requestedTime: '15:00 - 17:00',
      deliveryType: 'DELIVERY',
      deliveryAddress: 'Chilonzor 9, uy 14',
      customerName: 'Sarvar',
      customerPhone: '+998901234567',
      customerMessage: 'Tug‘ilgan kun muborak!',
    });

    expect(result.orderNumber).toBe('SM-2612-8801');
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const payloads = fetchSpy.mock.calls.map(([, init]) => JSON.parse((init as any).body));
    const sellerMsg = payloads.find((p) => p.chat_id === '100200300');
    const customerMsg = payloads.find((p) => p.chat_id === '400500600');

    expect(sellerMsg).toBeDefined();
    expect(sellerMsg.text).toContain('Yangi zakaz');
    expect(sellerMsg.text).toContain('SM-2612-8801');
    expect(sellerMsg.text).toContain('+998901234567');
    expect(sellerMsg.text).toContain('15:00 - 17:00');
    expect(sellerMsg.text).toContain('Chilonzor 9, uy 14');
    expect(sellerMsg.reply_markup.inline_keyboard[0][0].callback_data).toBe('order_accept:ord-created-1');

    expect(customerMsg).toBeDefined();
    expect(customerMsg.text).toContain('Buyurtmangiz jo‘natildi');
    expect(customerMsg.text).toContain('SM-2612-8801');

    process.env.TELEGRAM_BOT_TOKEN = origToken;
    sellerSpy.mockRestore();
    prodSpy.mockRestore();
    txSpy.mockRestore();
    orderFindSpy.mockRestore();
    tgNotifFindSpy.mockRestore();
    tgNotifCreateSpy.mockRestore();
    tgNotifUpdateSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('should sync bot keyboard gracefully when seller taps Accept on an order already accepted on the web', async () => {
    const orderSpy = vi.spyOn(prisma.order, 'findUnique').mockResolvedValueOnce({
      id: 'ord-web-acc-1',
      orderNumber: 'SM-2612-9901',
      status: 'ACCEPTED',
      sellerId: 'sel-1',
      seller: {
        id: 'sel-1',
        userId: 'u-sel-1',
        telegramChatId: BigInt(100200300),
        user: { telegramChatId: BigInt(100200300) },
      },
    } as any);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      json: async () => ({ ok: true }),
    } as any);

    await TelegramBotRunner.handleUpdate('123456:TEST_TOKEN', {
      update_id: 5001,
      callback_query: {
        id: 'cb-sync-1',
        from: { id: 100200300, first_name: 'Baker' },
        message: { message_id: 77, chat: { id: 100200300 } },
        data: 'order_accept:ord-web-acc-1',
      },
    });

    const editCall = fetchSpy.mock.calls.find(([url]) => String(url).endsWith('/editMessageReplyMarkup'));
    expect(editCall).toBeDefined();
    const editBody = JSON.parse((editCall![1] as any).body);
    const buttons = editBody.reply_markup.inline_keyboard.flat();
    expect(buttons.some((b: any) => b.callback_data === 'order_status:ord-web-acc-1:PREPARING')).toBe(true);

    orderSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('should show only active orders with full timestamp (seconds) on Buyurtmalarim, open Oldingi buyurtmalar button, and show history on click', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      json: async () => ({ ok: true }),
    } as any);
    const userFindSpy = vi.spyOn(prisma.user, 'findMany').mockResolvedValue([{ id: 'u-cust-hist', firstName: 'Aziz' } as any]);
    const sellerFindSpy = vi.spyOn(prisma.sellerProfile, 'findFirst').mockResolvedValue(null);

    const activeOrder = {
      id: 'ord-act-1',
      orderNumber: 'SM-2612-1001',
      status: 'PENDING',
      customerName: 'Aziz',
      customerPhone: '+998901110001',
      createdAt: new Date('2026-12-17T10:05:09Z'), // 15:05:09 Asia/Tashkent
      requestedDate: new Date('2026-12-18'),
      requestedTime: '12:00 - 14:00',
      deliveryType: 'DELIVERY',
      deliveryAddress: 'Chilonzor 1',
      total: 150000,
      currency: 'UZS',
      seller: { storeName: 'SweetHome', publicPhone: '+998907770001', logoUrl: null },
      items: [{ productNameSnapshot: 'Tiramisu', unitPriceSnapshot: 150000, quantity: 1, lineTotal: 150000 }],
    };

    const pastOrder = {
      id: 'ord-old-1',
      orderNumber: 'SM-2611-0500',
      status: 'COMPLETED',
      customerName: 'Aziz',
      customerPhone: '+998901110001',
      createdAt: new Date('2026-11-10T04:12:45Z'), // 09:12:45 Asia/Tashkent
      requestedDate: new Date('2026-11-11'),
      requestedTime: '10:00 - 12:00',
      deliveryType: 'PICKUP',
      deliveryAddress: null,
      total: 120000,
      currency: 'UZS',
      seller: { storeName: 'SweetHome', publicPhone: '+998907770001', logoUrl: null },
      items: [{ productNameSnapshot: 'Napoleon', unitPriceSnapshot: 120000, quantity: 1, lineTotal: 120000 }],
    };

    const orderFindSpy = vi.spyOn(prisma.order, 'findMany').mockImplementation(async (args: any) => {
      const statuses: string[] = args?.where?.status?.in || [];
      if (statuses.includes('COMPLETED')) return [pastOrder] as any;
      return [activeOrder] as any;
    });

    await TelegramBotRunner.handleUpdate('123456:TEST_TOKEN', {
      update_id: 6001,
      message: {
        message_id: 1,
        chat: { id: 321321, type: 'private' },
        from: { id: 321321, is_bot: false, first_name: 'Aziz' },
        date: 1,
        text: '📦 Buyurtmalarim',
      },
    });

    const activeCalls = fetchSpy.mock.calls.map(([, init]) => JSON.parse((init as any).body));
    expect(activeCalls.some((c) => String(c.text).includes('Faol buyurtmalaringiz (1 ta)'))).toBe(true);
    expect(activeCalls.some((c) => String(c.text).includes('17.12.2026, 15:05:09'))).toBe(true);
    expect(activeCalls.some((c) => String(c.text).includes('SM-2611-0500'))).toBe(false);
    const kbCall = activeCalls.find((c) => c.reply_markup?.keyboard);
    expect(kbCall.reply_markup.keyboard.flat().some((b: any) => b.text === '📜 Oldingi buyurtmalar')).toBe(true);

    fetchSpy.mockClear();

    await TelegramBotRunner.handleUpdate('123456:TEST_TOKEN', {
      update_id: 6002,
      message: {
        message_id: 2,
        chat: { id: 321321, type: 'private' },
        from: { id: 321321, is_bot: false, first_name: 'Aziz' },
        date: 2,
        text: '📜 Oldingi buyurtmalar',
      },
    });

    const histCalls = fetchSpy.mock.calls.map(([, init]) => JSON.parse((init as any).body));
    expect(histCalls.some((c) => String(c.text).includes('Oldingi buyurtmalaringiz (1 ta)'))).toBe(true);
    expect(histCalls.some((c) => String(c.text).includes('10.11.2026, 09:12:45'))).toBe(true);
    expect(histCalls.some((c) => String(c.text).includes('SM-2611-0500'))).toBe(true);

    orderFindSpy.mockRestore();
    userFindSpy.mockRestore();
    sellerFindSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it('should reject truncated NEXT_PUBLIC_APP_URL values and keep persistent bottom menu keyboard on /start fallback', async () => {
    const prevUrl = process.env.NEXT_PUBLIC_APP_URL;
    process.env.NEXT_PUBLIC_APP_URL = 'https://sweet-ca';
    expect(getPublicAppUrl()).toBe('https://sweet-candy-ten.vercel.app');
    process.env.NEXT_PUBLIC_APP_URL = prevUrl;

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        json: async () => ({ ok: false, error_code: 400, description: 'Bad Request: BUTTON_URL_INVALID' }),
      } as any)
      .mockResolvedValueOnce({
        json: async () => ({ ok: true }),
      } as any);

    const res = await TelegramBotTransport.sendMessageWithMarkup('123456:TEST_TOKEN', 777, 'Menyu', {
      keyboard: [[{ text: '🍰 Shirinliklar' }, { text: '🚀 Saytni ochish', web_app: { url: 'https://sweet-ca' } }]],
      resize_keyboard: true,
      one_time_keyboard: false,
      is_persistent: true,
    });

    expect(res.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const fallbackBody = JSON.parse((fetchSpy.mock.calls[1][1] as any).body);
    expect(fallbackBody.reply_markup.is_persistent).toBe(true);
    expect(fallbackBody.reply_markup.one_time_keyboard).toBe(false);
    expect(fallbackBody.reply_markup.keyboard[0]).toEqual([
      { text: '🍰 Shirinliklar' },
      { text: '🚀 Saytni ochish' },
    ]);

    fetchSpy.mockRestore();
  });
});
