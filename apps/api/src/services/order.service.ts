import { prisma } from '../config/database';
import { generateOrderNumber } from '../utils/order-number';
import { TelegramService } from '../integrations/telegram/telegram.service';
import { DeliveryType, OrderStatus, Prisma } from '@prisma/client';

const STANDARD_DELIVERY_FEE_UZS = 25000;

const ALLOWED_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ['ACCEPTED', 'REJECTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'READY', 'REJECTED', 'CANCELLED'],
  PREPARING: ['READY', 'COMPLETED', 'REJECTED', 'CANCELLED'],
  READY: ['OUT_FOR_DELIVERY', 'COMPLETED', 'REJECTED', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['OUT_FOR_DELIVERY', 'COMPLETED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
};

export class OrderService {
  /**
   * Places an order for a specific seller
   * Validates product availability, seller status, computes exact pricing on backend,
   * freezes snapshots, writes status history, and dispatches Telegram notification.
   */
  static async createOrder(data: {
    customerId: string;
    sellerId: string;
    items: { productId: string; quantity: number }[];
    requestedDate: string;
    requestedTime: string;
    deliveryType: DeliveryType;
    deliveryAddress?: string;
    customerName: string;
    customerPhone: string;
    customerMessage?: string;
  }) {
    // 1. Verify seller
    const seller = await prisma.sellerProfile.findUnique({
      where: { id: data.sellerId },
      include: { user: true },
    });

    if (!seller || seller.approvalStatus !== 'APPROVED' || seller.user.status !== 'ACTIVE') {
      throw new Error('This bakery is currently unavailable to accept orders.');
    }

    // 2. Deduplicate and merge duplicate product lines before fetching
    const mergedQuantities = new Map<string, number>();
    for (const item of data.items) {
      mergedQuantities.set(item.productId, (mergedQuantities.get(item.productId) || 0) + item.quantity);
    }
    const uniqueProductIds = Array.from(mergedQuantities.keys());

    const dbProducts = await prisma.product.findMany({
      where: {
        id: { in: uniqueProductIds },
        sellerId: data.sellerId,
        isHiddenByAdmin: false,
      },
      include: {
        images: { orderBy: { displayOrder: 'asc' } },
      },
    });

    if (dbProducts.length !== uniqueProductIds.length) {
      throw new Error('One or more selected products are invalid or do not belong to this seller.');
    }

    const productMap = new Map(dbProducts.map((p) => [p.id, p]));

    // 3. Compute price snapshots
    let subtotal = new Prisma.Decimal(0);
    const orderItemsData: Prisma.OrderItemCreateWithoutOrderInput[] = [];

    let isPreOrder = false;

    for (const [productId, quantity] of Array.from(mergedQuantities.entries())) {
      const prod = productMap.get(productId);
      if (!prod) continue;

      if (prod.availabilityStatus === 'UNAVAILABLE') {
        throw new Error(`Product "${prod.name}" is currently unavailable.`);
      }

      if (prod.availabilityStatus === 'PRE_ORDER_ONLY' || prod.availabilityStatus === 'OUT_OF_STOCK') {
        isPreOrder = true;
      }

      if (quantity < prod.minimumQuantity) {
        throw new Error(`Minimum order quantity for "${prod.name}" is ${prod.minimumQuantity}.`);
      }

      const unitPrice = new Prisma.Decimal(prod.price);
      const lineTotal = unitPrice.mul(quantity);
      subtotal = subtotal.add(lineTotal);

      const coverImage = prod.images[0]?.url || null;

      orderItemsData.push({
        product: { connect: { id: prod.id } },
        productNameSnapshot: prod.name,
        productImageSnapshot: coverImage,
        unitPriceSnapshot: unitPrice,
        quantity,
        lineTotal,
      });
    }

    // Delivery fee logic
    const deliveryFee =
      data.deliveryType === 'DELIVERY' ? new Prisma.Decimal(STANDARD_DELIVERY_FEE_UZS) : new Prisma.Decimal(0);
    const total = subtotal.add(deliveryFee);
    const orderNumber = generateOrderNumber();

    // 4. ACID Transaction
    const newOrder = await prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          orderNumber,
          customerId: data.customerId,
          sellerId: data.sellerId,
          status: 'PENDING',
          subtotal,
          deliveryFee,
          total,
          currency: 'UZS',
          requestedDate: new Date(data.requestedDate),
          requestedTime: data.requestedTime,
          deliveryType: data.deliveryType,
          deliveryAddress: data.deliveryAddress || null,
          customerName: data.customerName,
          customerPhone: data.customerPhone,
          customerMessage: data.customerMessage || null,
          items: {
            create: orderItemsData,
          },
          statusHistory: {
            create: {
              toStatus: 'PENDING',
              changedByUserId: data.customerId,
              note: isPreOrder ? 'Pre-order placed by customer' : 'Order placed by customer',
            },
          },
        },
        include: {
          items: true,
          seller: true,
        },
      });

      // In-app notification for seller
      await tx.notification.create({
        data: {
          userId: seller.userId,
          type: 'ORDER_CREATED',
          title: 'New Order Received',
          message: `Order #${order.orderNumber} for ${Number(total).toLocaleString()} UZS has arrived.`,
          linkUrl: `/seller/orders/${order.id}`,
        },
      });

      // In-app notification for customer
      await tx.notification.create({
        data: {
          userId: data.customerId,
          type: 'ORDER_CREATED',
          title: 'Order Confirmed',
          message: `Your order #${order.orderNumber} has been received by ${seller.storeName}.`,
          linkUrl: `/account/orders/${order.id}`,
        },
      });

      return order;
    });

    // 5. Dispatch Telegram notifications to both seller and customer before returning
    try {
      await Promise.allSettled([
        TelegramService.sendOrderNotification(newOrder.id),
        TelegramService.sendCustomerOrderPlacedNotification(newOrder.id),
      ]);
    } catch (err) {
      console.error(`Telegram notification error for order ${newOrder.id}:`, err);
    }

    return newOrder;
  }

  static async getCustomerOrders(customerId: string) {
    return prisma.order.findMany({
      where: { customerId },
      include: {
        items: true,
        seller: {
          select: {
            id: true,
            storeName: true,
            slug: true,
            publicPhone: true,
            showPublicPhone: true,
            logoUrl: true,
          },
        },
        reviews: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  static async getSellerOrders(sellerId: string, status?: OrderStatus) {
    const where: any = { sellerId };
    if (status) {
      where.status = status;
    }

    return prisma.order.findMany({
      where,
      include: {
        items: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  static async getOrderById(orderId: string, userId: string, role: string, sellerId?: string) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        seller: true,
        statusHistory: {
          orderBy: { createdAt: 'asc' },
          include: {
            changedByUser: {
              select: { firstName: true, lastName: true, role: true },
            },
          },
        },
        reviews: true,
      },
    });

    if (!order) {
      throw new Error('Order not found');
    }

    // Role boundary checks (allow sellers/admins to view orders they placed as customers too)
    const isCustomerOwner = order.customerId === userId;
    const isSellerOwner = role === 'SELLER' && Boolean(sellerId) && order.sellerId === sellerId;
    const isAdmin = role === 'ADMIN';

    if (!isCustomerOwner && !isSellerOwner && !isAdmin) {
      throw new Error('Unauthorized to view this order');
    }

    return order;
  }

  static async updateOrderStatus(
    orderId: string,
    newStatus: OrderStatus,
    userId: string,
    sellerId?: string,
    isAdmin = false,
    options?: { rejectionReason?: string; sellerNotes?: string; trackingUrl?: string }
  ) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { seller: true },
    });

    if (!order) {
      throw new Error('Order not found');
    }

    if (!isAdmin && order.sellerId !== sellerId) {
      throw new Error('Unauthorized to modify this order');
    }

    const previousStatus = order.status;

    // Transition validation
    const terminalStatuses: OrderStatus[] = ['COMPLETED', 'REJECTED', 'CANCELLED'];
    if (terminalStatuses.includes(previousStatus)) {
      throw new Error(`Order is in terminal status "${previousStatus}" and cannot be modified.`);
    }

    const cleanTrackingUrl = options?.trackingUrl?.trim() || '';

    // Strict permission rule: Seller can dispatch delivery & send Yandex link ONLY once order is READY (or updating an already dispatched OUT_FOR_DELIVERY order)
    if (newStatus === 'OUT_FOR_DELIVERY') {
      if (previousStatus !== 'READY' && previousStatus !== 'OUT_FOR_DELIVERY') {
        throw new Error(
          "Dastafka (Yandex link yuborish) ruxsati faqat buyurtma 'Tayyor' (READY) bo'lganida ochiladi!"
        );
      }

      if (!cleanTrackingUrl) {
        throw new Error("Klientga jo'natish uchun Yandex yetkazib berish havolasini (link) kiriting!");
      }

      try {
        const parsedUrl = new URL(cleanTrackingUrl);
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          throw new Error('Invalid protocol');
        }
      } catch {
        throw new Error("Yandex havolasi to'g'ri http:// yoki https:// formatida bo'lishi kerak.");
      }
    }

    const allowedNext = ALLOWED_STATUS_TRANSITIONS[previousStatus] || [];
    if (!allowedNext.includes(newStatus)) {
      throw new Error(`Invalid order status transition from "${previousStatus}" to "${newStatus}".`);
    }

    const updated = await prisma.$transaction(async (tx) => {
      const historyNote =
        newStatus === 'OUT_FOR_DELIVERY'
          ? `Yandex yetkazib berish havolasi yuborildi: ${cleanTrackingUrl}`
          : options?.sellerNotes ||
            (newStatus === 'REJECTED' ? options?.rejectionReason : `Status updated to ${newStatus}`);

      const ord = await tx.order.update({
        where: { id: orderId },
        data: {
          status: newStatus,
          ...(options?.rejectionReason && { rejectionReason: options.rejectionReason }),
          ...(options?.sellerNotes && { sellerNotes: options.sellerNotes }),
          ...(newStatus === 'OUT_FOR_DELIVERY' && {
            trackingUrl: cleanTrackingUrl,
            dispatchedAt: order.dispatchedAt || new Date(),
          }),
          statusHistory: {
            create: {
              fromStatus: previousStatus,
              toStatus: newStatus,
              changedByUserId: userId,
              note: historyNote,
            },
          },
        },
        include: {
          items: true,
          seller: {
            select: {
              id: true,
              storeName: true,
              slug: true,
              publicPhone: true,
            },
          },
        },
      });

      // In-app notification to customer
      const statusTitleMap: Record<string, string> = {
        ACCEPTED: 'Buyurtmangiz qabul qilindi!',
        PREPARING: 'Buyurtmangiz tayyorlanmoqda!',
        READY: 'Buyurtmangiz tayyor!',
        OUT_FOR_DELIVERY: 'Buyurtmangiz yo‘lga chiqdi (Dastafka)!',
        COMPLETED: 'Buyurtmangiz topshirildi!',
        REJECTED: 'Buyurtma rad etildi',
      };

      const title = statusTitleMap[newStatus] || `Order Status: ${newStatus}`;
      const message =
        newStatus === 'REJECTED'
          ? `#${ord.orderNumber} buyurtmangiz rad etildi: ${options?.rejectionReason || 'Sotuvchi band'}`
          : newStatus === 'OUT_FOR_DELIVERY'
            ? `#${ord.orderNumber} buyurtmangiz yo'lga chiqdi! Tez orada yetib keladi. Yandex link: ${cleanTrackingUrl}`
            : `#${ord.orderNumber} buyurtmangiz holati yangilandi: ${TelegramService.formatStatusUz(newStatus)}.`;

      await tx.notification.create({
        data: {
          userId: ord.customerId,
          type: 'ORDER_READY',
          title,
          message,
          linkUrl: `/account/orders/${ord.id}`,
        },
      });

      return ord;
    });

    let telegramNotification: { delivered: boolean; reason?: string } = {
      delivered: false,
      reason: 'NOT_SENT',
    };
    try {
      telegramNotification = await TelegramService.sendCustomerOrderStatusNotification(updated.id, newStatus, {
        trackingUrl: cleanTrackingUrl || updated.trackingUrl || undefined,
        rejectionReason: options?.rejectionReason,
      });
    } catch (err: any) {
      console.error(`Customer Telegram notification error for order ${updated.id}:`, err);
      telegramNotification = { delivered: false, reason: err?.message || 'TELEGRAM_ERROR' };
    }

    return {
      ...updated,
      telegramNotification,
    };
  }

  static async cancelOrder(orderId: string, customerId: string, reason?: string) {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { seller: true },
    });

    if (!order) throw new Error('Order not found');
    if (order.customerId !== customerId) throw new Error('Unauthorized');

    // Only allow customer to cancel if status is PENDING or ACCEPTED (before PREPARING)
    if (order.status !== 'PENDING' && order.status !== 'ACCEPTED') {
      throw new Error('Order preparation has already started and cannot be cancelled online. Please contact the seller directly.');
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.order.update({
        where: { id: orderId },
        data: {
          status: 'CANCELLED',
          cancellationReason: reason || 'Cancelled by customer',
          statusHistory: {
            create: {
              fromStatus: order.status,
              toStatus: 'CANCELLED',
              changedByUserId: customerId,
              note: reason || 'Cancelled by customer',
            },
          },
        },
      });

      // Notify seller
      await tx.notification.create({
        data: {
          userId: order.seller.userId,
          type: 'ORDER_CANCELLED',
          title: 'Order Cancelled by Customer',
          message: `Order #${order.orderNumber} was cancelled.`,
          linkUrl: `/seller/orders/${order.id}`,
        },
      });

      return updated;
    });
  }
}

