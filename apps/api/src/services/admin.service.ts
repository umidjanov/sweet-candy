import { prisma } from '../config/database';
import { SellerApprovalStatus, UserRole, UserStatus } from '@prisma/client';
import { hashPassword } from '../utils/password';

export class AdminService {
  static async logAction(data: {
    userId?: string;
    action: string;
    entity: string;
    entityId: string;
    metadata?: any;
    ipAddress?: string;
  }) {
    return prisma.auditLog.create({
      data: {
        userId: data.userId || null,
        action: data.action,
        entity: data.entity,
        entityId: data.entityId,
        metadata: data.metadata || null,
        ipAddress: data.ipAddress || null,
      },
    });
  }

  private static async getLinkedTelegramChatIds(): Promise<Set<string>> {
    const [users, sellers] = await Promise.all([
      prisma.user
        .findMany({
          where: { telegramChatId: { not: null } },
          select: { telegramChatId: true },
        })
        .catch(() => []),
      prisma.sellerProfile
        .findMany({
          where: { telegramChatId: { not: null } },
          select: { telegramChatId: true },
        })
        .catch(() => []),
    ]);

    const ids = new Set<string>();
    for (const u of users) {
      if (u.telegramChatId) ids.add(u.telegramChatId.toString());
    }
    for (const s of sellers) {
      if (s.telegramChatId) ids.add(s.telegramChatId.toString());
    }
    return ids;
  }

  private static async getUnlinkedTelegramBotUsers(linkedChatIds?: Set<string>) {
    const existingIds = linkedChatIds || (await this.getLinkedTelegramChatIds());
    const rows = await prisma.platformSetting
      .findMany({
        where: { key: { startsWith: 'tg_bot_user:' } },
      })
      .catch(() => []);

    const results: Array<{
      id: string;
      firstName: string;
      lastName: string;
      phone: string;
      email: string | null;
      role: UserRole;
      status: UserStatus;
      mustChangePassword: boolean;
      telegramChatId: string;
      telegramUsername: string | null;
      telegramConnected: boolean;
      isBotOnly: boolean;
      registrationSource: 'TELEGRAM_BOT';
      createdAt: Date;
      sellerProfile: null;
    }> = [];

    for (const row of rows) {
      const val = (row.value as Record<string, any> | null) || {};
      const chatId = String(val.chatId || row.key.replace('tg_bot_user:', '')).trim();
      if (!chatId || existingIds.has(chatId)) continue;

      const startedAtRaw = val.startedAt || val.lastSeenAt || row.updatedAt;
      const createdAt = startedAtRaw ? new Date(startedAtRaw) : row.updatedAt;

      results.push({
        id: `tg-bot-${chatId}`,
        firstName: String(val.firstName || 'Telegram').trim(),
        lastName: String(val.lastName || '').trim(),
        phone: `tg_${chatId}`,
        email: null,
        role: 'CUSTOMER',
        status: 'ACTIVE',
        mustChangePassword: false,
        telegramChatId: chatId,
        telegramUsername: val.username ? String(val.username) : null,
        telegramConnected: true,
        isBotOnly: true,
        registrationSource: 'TELEGRAM_BOT',
        createdAt: Number.isNaN(createdAt.getTime()) ? row.updatedAt : createdAt,
        sellerProfile: null,
      });
    }

    return results;
  }

  private static serializeAdminUser(u: {
    id: string;
    firstName: string;
    lastName: string;
    phone: string;
    email: string | null;
    role: UserRole;
    status: UserStatus;
    mustChangePassword: boolean;
    telegramChatId: bigint | null;
    telegramUsername: string | null;
    createdAt: Date;
    sellerProfile: {
      id: string;
      storeName: string;
      approvalStatus: SellerApprovalStatus;
      telegramConnected?: boolean;
    } | null;
  }) {
    const telegramConnected = Boolean(u.telegramChatId || u.sellerProfile?.telegramConnected);
    const registrationSource: 'GOOGLE' | 'TELEGRAM' | 'WEB' = u.phone.startsWith('google_')
      ? 'GOOGLE'
      : u.phone.startsWith('tg_') || telegramConnected
        ? 'TELEGRAM'
        : 'WEB';

    return {
      id: u.id,
      firstName: u.firstName,
      lastName: u.lastName,
      phone: u.phone,
      email: u.email,
      role: u.role,
      status: u.status,
      mustChangePassword: u.mustChangePassword,
      telegramChatId: u.telegramChatId ? u.telegramChatId.toString() : null,
      telegramUsername: u.telegramUsername || null,
      telegramConnected,
      isBotOnly: false,
      registrationSource,
      createdAt: u.createdAt,
      sellerProfile: u.sellerProfile
        ? {
            id: u.sellerProfile.id,
            storeName: u.sellerProfile.storeName,
            approvalStatus: u.sellerProfile.approvalStatus,
          }
        : null,
    };
  }

  static async getPlatformStats() {
    const [
      totalUsers,
      totalCustomers,
      totalSellers,
      pendingSellers,
      approvedSellers,
      suspendedSellers,
      totalProducts,
      activeProducts,
      orderGroups,
      recentUsers,
      recentOrders,
      recentAuditLogs,
      botOnlyUsers,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { role: 'CUSTOMER' } }),
      prisma.user.count({ where: { role: 'SELLER' } }),
      prisma.sellerProfile.count({ where: { approvalStatus: 'PENDING' } }),
      prisma.sellerProfile.count({ where: { approvalStatus: 'APPROVED' } }),
      prisma.sellerProfile.count({ where: { approvalStatus: 'SUSPENDED' } }),
      prisma.product.count(),
      prisma.product.count({ where: { availabilityStatus: 'AVAILABLE', isHiddenByAdmin: false } }),
      prisma.order.groupBy({
        by: ['status'],
        _count: { _all: true },
        _sum: { total: true },
      }),
      prisma.user.findMany({
        take: 5,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          phone: true,
          role: true,
          telegramChatId: true,
          telegramUsername: true,
          createdAt: true,
        },
      }),
      prisma.order.findMany({
        take: 5,
        orderBy: { createdAt: 'desc' },
        include: {
          seller: { select: { storeName: true } },
          customer: { select: { firstName: true, lastName: true } },
        },
      }),
      prisma.auditLog.findMany({
        take: 10,
        orderBy: { createdAt: 'desc' },
        include: {
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      }),
      this.getUnlinkedTelegramBotUsers(),
    ]);

    let totalOrders = 0;
    let pendingOrders = 0;
    let completedOrders = 0;
    let cancelledOrders = 0;
    let totalRevenue = 0;

    for (const group of orderGroups) {
      const count = group._count._all;
      totalOrders += count;
      if (group.status === 'PENDING') pendingOrders += count;
      else if (group.status === 'COMPLETED') {
        completedOrders += count;
        totalRevenue += Number(group._sum.total || 0);
      } else if (group.status === 'CANCELLED' || group.status === 'REJECTED') {
        cancelledOrders += count;
      }
    }

    const combinedRecentUsers = [
      ...recentUsers.map((u) => ({
        id: u.id,
        firstName: u.firstName,
        lastName: u.lastName,
        phone: u.phone,
        role: u.role,
        telegramConnected: Boolean(u.telegramChatId),
        telegramUsername: u.telegramUsername || null,
        isBotOnly: false,
        createdAt: u.createdAt,
      })),
      ...botOnlyUsers.map((b) => ({
        id: b.id,
        firstName: b.firstName,
        lastName: b.lastName,
        phone: b.phone,
        role: b.role,
        telegramConnected: true,
        telegramUsername: b.telegramUsername,
        isBotOnly: true,
        createdAt: b.createdAt,
      })),
    ]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 5);

    return {
      users: {
        total: totalUsers + botOnlyUsers.length,
        customers: totalCustomers + botOnlyUsers.length,
        sellers: totalSellers,
        telegramBotOnly: botOnlyUsers.length,
      },
      sellers: {
        pending: pendingSellers,
        approved: approvedSellers,
        suspended: suspendedSellers,
      },
      products: {
        total: totalProducts,
        active: activeProducts,
      },
      orders: {
        total: totalOrders,
        pending: pendingOrders,
        completed: completedOrders,
        cancelled: cancelledOrders,
        totalRevenue,
      },
      recent: {
        users: combinedRecentUsers,
        orders: recentOrders,
        auditLogs: recentAuditLogs,
      },
    };
  }

  static async getUsers(params: {
    search?: string;
    role?: UserRole;
    status?: UserStatus;
    source?: string;
    page?: number | string;
    limit?: number | string;
  }) {
    const page = Math.max(1, Number(params.page) || 1);
    const limit = Math.min(200, Math.max(1, Number(params.limit) || 100));
    const skip = (page - 1) * limit;
    const rawSearch = (params.search || '').trim();
    const cleanUsernameSearch = rawSearch.replace(/^@/, '');

    const where: any = {};
    if (params.role) where.role = params.role;
    if (params.status) where.status = params.status;
    if (rawSearch) {
      where.OR = [
        { firstName: { contains: rawSearch, mode: 'insensitive' } },
        { lastName: { contains: rawSearch, mode: 'insensitive' } },
        { phone: { contains: rawSearch, mode: 'insensitive' } },
        { email: { contains: rawSearch, mode: 'insensitive' } },
        ...(cleanUsernameSearch
          ? [{ telegramUsername: { contains: cleanUsernameSearch, mode: 'insensitive' } }]
          : []),
      ];
    }

    const [dbUsers, botOnlyUsers] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          firstName: true,
          lastName: true,
          phone: true,
          email: true,
          role: true,
          status: true,
          mustChangePassword: true,
          telegramChatId: true,
          telegramUsername: true,
          createdAt: true,
          sellerProfile: {
            select: { id: true, storeName: true, approvalStatus: true, telegramConnected: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.getUnlinkedTelegramBotUsers(),
    ]);

    const searchLower = rawSearch.toLowerCase();
    const usernameSearchLower = cleanUsernameSearch.toLowerCase();
    const filteredBotUsers = botOnlyUsers.filter((b) => {
      if (params.role && b.role !== params.role) return false;
      if (params.status && b.status !== params.status) return false;
      if (searchLower) {
        const hay = [
          b.firstName,
          b.lastName,
          b.phone,
          b.telegramChatId,
          b.telegramUsername || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(searchLower) && !(usernameSearchLower && hay.includes(usernameSearchLower))) {
          return false;
        }
      }
      return true;
    });

    const sourceFilter = (params.source || '').toUpperCase();
    const serializedDbUsers = dbUsers.map((u) => this.serializeAdminUser(u));

    const combined = [...serializedDbUsers, ...filteredBotUsers].filter((u) => {
      if (!sourceFilter) return true;
      if (sourceFilter === 'TELEGRAM') {
        return u.telegramConnected || u.isBotOnly || u.registrationSource === 'TELEGRAM' || u.registrationSource === 'TELEGRAM_BOT';
      }
      return u.registrationSource === sourceFilter;
    });

    combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const total = combined.length;
    const users = combined.slice(skip, skip + limit);

    return { users, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  static async updateUserStatus(adminUserId: string, targetUserId: string, status: UserStatus, ip?: string) {
    const user = await prisma.user.findUnique({ where: { id: targetUserId } });
    if (!user) throw new Error('User not found');
    if (user.role === 'ADMIN') throw new Error('Cannot change administrator account status');

    const updated = await prisma.user.update({
      where: { id: targetUserId },
      data: { status },
    });

    await this.logAction({
      userId: adminUserId,
      action: `USER_STATUS_${status}`,
      entity: 'USER',
      entityId: targetUserId,
      metadata: { previousStatus: user.status, newStatus: status },
      ipAddress: ip,
    });

    return updated;
  }

  static async resetUserPassword(adminUserId: string, targetUserId: string, newPassword: string, ip?: string) {
    const user = await prisma.user.findUnique({ where: { id: targetUserId } });
    if (!user) throw new Error('User not found');
    if (user.role === 'ADMIN' && user.id !== adminUserId) {
      throw new Error('Cannot reset another administrator password');
    }

    const passwordHash = await hashPassword(newPassword);

    const updated = await prisma.user.update({
      where: { id: targetUserId },
      data: {
        passwordHash,
        mustChangePassword: true,
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        phone: true,
        email: true,
        role: true,
        status: true,
        mustChangePassword: true,
      },
    });

    await prisma.refreshToken.updateMany({
      where: { userId: targetUserId },
      data: { revoked: true },
    });

    await this.logAction({
      userId: adminUserId,
      action: 'USER_PASSWORD_RESET',
      entity: 'USER',
      entityId: targetUserId,
      metadata: {
        targetPhone: user.phone,
        targetEmail: user.email,
        role: user.role,
      },
      ipAddress: ip,
    });

    return updated;
  }

  static async getSellers(params: { status?: SellerApprovalStatus; search?: string; page?: number; limit?: number }) {
    const page = params.page || 1;
    const limit = params.limit || 20;
    const skip = (page - 1) * limit;

    const where: any = {};
    if (params.status) where.approvalStatus = params.status;
    if (params.search) {
      where.OR = [
        { storeName: { contains: params.search, mode: 'insensitive' } },
        { description: { contains: params.search, mode: 'insensitive' } },
        { serviceArea: { contains: params.search, mode: 'insensitive' } },
      ];
    }

    const [sellers, total] = await Promise.all([
      prisma.sellerProfile.findMany({
        where,
        include: {
          user: { select: { id: true, firstName: true, lastName: true, phone: true, email: true, status: true } },
          _count: { select: { products: true, orders: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.sellerProfile.count({ where }),
    ]);

    return { sellers, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  static async updateSellerApproval(adminUserId: string, sellerId: string, approvalStatus: SellerApprovalStatus, ip?: string) {
    const seller = await prisma.sellerProfile.findUnique({ where: { id: sellerId } });
    if (!seller) throw new Error('Seller not found');

    const updated = await prisma.sellerProfile.update({
      where: { id: sellerId },
      data: { approvalStatus },
    });

    // Notify seller user
    await prisma.notification.create({
      data: {
        userId: seller.userId,
        type: 'SELLER_APPLICATION',
        title: `Seller Account ${approvalStatus}`,
        message: `Your store verification status has been updated to: ${approvalStatus}.`,
        linkUrl: `/seller/dashboard`,
      },
    });

    await this.logAction({
      userId: adminUserId,
      action: `SELLER_APPROVAL_${approvalStatus}`,
      entity: 'SELLER_PROFILE',
      entityId: sellerId,
      metadata: { previousStatus: seller.approvalStatus, newStatus: approvalStatus },
      ipAddress: ip,
    });

    return updated;
  }

  static async moderateProduct(adminUserId: string, productId: string, isHidden: boolean, ip?: string) {
    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product) throw new Error('Product not found');

    const updated = await prisma.product.update({
      where: { id: productId },
      data: { isHiddenByAdmin: isHidden },
    });

    await this.logAction({
      userId: adminUserId,
      action: isHidden ? 'PRODUCT_HIDDEN' : 'PRODUCT_RESTORED',
      entity: 'PRODUCT',
      entityId: productId,
      ipAddress: ip,
    });

    return updated;
  }

  static async getAllOrders(params: { status?: any; page?: number; limit?: number }) {
    const page = params.page || 1;
    const limit = params.limit || 20;
    const skip = (page - 1) * limit;

    const where: any = {};
    if (params.status) where.status = params.status;

    const [orders, total] = await Promise.all([
      prisma.order.findMany({
        where,
        include: {
          seller: { select: { id: true, storeName: true } },
          customer: { select: { id: true, firstName: true, lastName: true, phone: true } },
          items: true,
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.order.count({ where }),
    ]);

    return { orders, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  static async getAuditLogs(page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        include: { user: { select: { firstName: true, lastName: true, email: true, role: true } } },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.auditLog.count(),
    ]);

    return { logs, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }
}

