import crypto from 'crypto';
import { prisma } from '../config/database';
import { env, getGoogleOAuthConfig, getPublicApiOrigin, getPublicAppUrl, parseDurationToMs } from '../config/env';
import { hashPassword, comparePassword } from '../utils/password';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../utils/jwt';
import { TokenPayload } from '../types/auth';
import { verifyEmailAddress } from '../utils/email-verify';
import { TelegramService } from '../integrations/telegram/telegram.service';
import { BotRole } from '../integrations/telegram/telegram-keyboards';
import { UserRole, UserStatus } from '@prisma/client';

interface PasswordResetRecord {
  codeHash: string;
  expiresAt: number;
  requestedAt: number;
  attempts: number;
  used: boolean;
  usedAt?: number;
}

const PASSWORD_RESET_TTL_MS = 10 * 60 * 1000;
const PASSWORD_RESET_COOLDOWN_MS = 60 * 1000;
const PASSWORD_RESET_MAX_ATTEMPTS = 5;

export class AuthService {
  private static buildTokenPayload(user: {
    id: string;
    phone: string;
    role: UserRole;
    status: UserStatus;
    email: string | null;
    sellerProfile?: { id: string } | null;
  }): TokenPayload {
    return {
      userId: user.id,
      phone: user.phone,
      role: user.role,
      status: user.status,
      ...(user.sellerProfile?.id ? { sellerId: user.sellerProfile.id } : {}),
      email: user.email,
    };
  }

  /**
   * Secure initial administrator setup
   */
  static async bootstrapAdmin() {
    try {
      if (!env.ADMIN_EMAIL || !env.ADMIN_INITIAL_PASSWORD) {
        console.warn('[Admin Bootstrap] Skipping automatic admin creation: ADMIN_EMAIL or ADMIN_INITIAL_PASSWORD is not set.');
        return;
      }

      const existingAdmin = await prisma.user.findFirst({
        where: {
          OR: [{ email: env.ADMIN_EMAIL }, { role: 'ADMIN' }],
        },
      });

      const adminPhone = (env.ADMIN_PHONE || '+998974646162').trim();

      if (existingAdmin) {
        if (existingAdmin.mustChangePassword) {
          const matchesEnv = await comparePassword(env.ADMIN_INITIAL_PASSWORD, existingAdmin.passwordHash);
          let nextPhone = existingAdmin.phone;
          if (env.ADMIN_PHONE && existingAdmin.phone !== adminPhone) {
            const phoneTaken = await prisma.user.findUnique({ where: { phone: adminPhone } });
            if (!phoneTaken) nextPhone = adminPhone;
          }
          if (!matchesEnv || existingAdmin.email !== env.ADMIN_EMAIL || existingAdmin.phone !== nextPhone) {
            const syncedHash = await hashPassword(env.ADMIN_INITIAL_PASSWORD);
            await prisma.user.update({
              where: { id: existingAdmin.id },
              data: {
                email: env.ADMIN_EMAIL,
                phone: nextPhone,
                passwordHash: syncedHash,
              },
            });
            console.log(`🔄 [Admin Bootstrap] Synced initial administrator credentials for ${env.ADMIN_EMAIL}.`);
          }
        }
        console.log(`[Admin Bootstrap] Administrator already present (${existingAdmin.email || existingAdmin.phone}).`);
        return;
      }

      console.log(`[Admin Bootstrap] Creating initial administrator for ${env.ADMIN_EMAIL}...`);
      const hashedPassword = await hashPassword(env.ADMIN_INITIAL_PASSWORD);

      await prisma.user.create({
        data: {
          firstName: 'Platform',
          lastName: 'Administrator',
          email: env.ADMIN_EMAIL,
          phone: adminPhone,
          passwordHash: hashedPassword,
          role: 'ADMIN',
          status: 'ACTIVE',
          mustChangePassword: true,
        },
      });

      console.log('✅ [Admin Bootstrap] Administrator account bootstrapped successfully.');
    } catch (error) {
      console.error('❌ [Admin Bootstrap] Failed to bootstrap administrator:', error);
    }
  }

  private static async validateAndNormalizeRegistrationEmail(rawEmail?: string): Promise<string | null> {
    const trimmed = rawEmail?.trim().toLowerCase() || '';
    if (!trimmed) return null;

    const verification = await verifyEmailAddress(trimmed);
    if (!verification.validFormat) {
      throw new Error('Invalid email address format.');
    }
    if (!verification.domainValid) {
      if (verification.suggestion) {
        throw new Error(`Invalid email domain. Did you mean ${verification.suggestion}?`);
      }
      throw new Error('Email domain could not be verified. Please check your email address.');
    }

    const existingEmail = await prisma.user.findFirst({
      where: { email: { equals: verification.normalized, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existingEmail) {
      throw new Error('A user with this email address already exists.');
    }

    return verification.normalized;
  }

  static async checkEmail(rawEmail: string) {
    const verification = await verifyEmailAddress(rawEmail);
    let existingUser: { id: string } | null = null;

    if (verification.validFormat && verification.domainValid) {
      existingUser = await prisma.user.findFirst({
        where: { email: { equals: verification.normalized, mode: 'insensitive' } },
        select: { id: true },
      });
    }

    return {
      email: verification.normalized,
      validFormat: verification.validFormat,
      domainValid: verification.domainValid,
      dnsChecked: verification.dnsChecked,
      exists: Boolean(existingUser),
      available: verification.validFormat && verification.domainValid && !existingUser,
      suggestion: verification.suggestion || null,
      reason: verification.reason || 'OK',
    };
  }

  static async registerCustomer(data: {
    firstName: string;
    lastName: string;
    phone: string;
    email?: string;
    password: string;
    telegramInitData?: string;
  }) {
    const existing = await prisma.user.findUnique({
      where: { phone: data.phone },
    });

    if (existing) {
      throw new Error('A user with this phone number already exists.');
    }

    const normalizedEmail = await this.validateAndNormalizeRegistrationEmail(data.email);

    const hashedPassword = await hashPassword(data.password);
    const verifiedTg = data.telegramInitData
      ? TelegramService.verifyWebAppInitData(data.telegramInitData)
      : null;

    const user = await prisma.user.create({
      data: {
        firstName: data.firstName,
        lastName: data.lastName,
        phone: data.phone,
        email: normalizedEmail,
        passwordHash: hashedPassword,
        role: 'CUSTOMER',
        status: 'ACTIVE',
        ...(verifiedTg
          ? {
              telegramChatId: BigInt(verifiedTg.telegramId),
              telegramUsername: verifiedTg.username || null,
            }
          : {}),
        customerProfile: {
          create: {},
        },
        cart: {
          create: {},
        },
      },
      include: {
        customerProfile: true,
      },
    });

    if (verifiedTg) {
      await TelegramService.pushRoleMenuToChat(verifiedTg.telegramId, 'CUSTOMER', user.firstName);
    }

    const tokenPayload = this.buildTokenPayload(user);

    const accessToken = signAccessToken(tokenPayload);
    const refreshToken = await this.createRefreshToken(user.id);

    return {
      user: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        phone: user.phone,
        email: user.email,
        role: user.role,
        status: user.status,
        telegramConnected: Boolean(user.telegramChatId),
      },
      accessToken,
      refreshToken,
    };
  }

  static async registerSeller(data: {
    firstName: string;
    lastName: string;
    phone: string;
    email?: string;
    password: string;
    storeName: string;
    description: string;
    address: string;
    city?: string;
    serviceArea: string;
    publicPhone?: string;
    telegramInitData?: string;
  }) {
    const existing = await prisma.user.findUnique({
      where: { phone: data.phone },
    });

    if (existing) {
      throw new Error('A user with this phone number already exists.');
    }

    const normalizedEmail = await this.validateAndNormalizeRegistrationEmail(data.email);

    const hashedPassword = await hashPassword(data.password);
    const verifiedTg = data.telegramInitData
      ? TelegramService.verifyWebAppInitData(data.telegramInitData)
      : null;

    // Generate unique slug from store name
    const baseSlug =
      data.storeName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)+/g, '') || 'bakery';
    const randomSuffix = crypto.randomBytes(3).toString('hex');
    const slug = `${baseSlug}-${randomSuffix}`;

    const user = await prisma.user.create({
      data: {
        firstName: data.firstName,
        lastName: data.lastName,
        phone: data.phone,
        email: normalizedEmail,
        passwordHash: hashedPassword,
        role: 'SELLER',
        status: 'ACTIVE',
        ...(verifiedTg
          ? {
              telegramChatId: BigInt(verifiedTg.telegramId),
              telegramUsername: verifiedTg.username || null,
            }
          : {}),
        sellerProfile: {
          create: {
            storeName: data.storeName,
            slug,
            description: data.description,
            address: data.address,
            city: data.city || 'Tashkent',
            serviceArea: data.serviceArea,
            publicPhone: data.publicPhone || data.phone,
            approvalStatus: 'PENDING',
            ...(verifiedTg
              ? {
                  telegramConnected: true,
                  telegramChatId: BigInt(verifiedTg.telegramId),
                }
              : {}),
          },
        },
      },
      include: {
        sellerProfile: true,
      },
    });

    if (verifiedTg) {
      await TelegramService.pushRoleMenuToChat(
        verifiedTg.telegramId,
        'SELLER',
        user.firstName,
        user.sellerProfile?.storeName
      );
    }

    // Notify active admins about new seller application
    const admins = await prisma.user.findMany({
      where: { role: 'ADMIN', status: 'ACTIVE' },
      select: { id: true },
    });
    if (admins.length > 0) {
      await prisma.notification.createMany({
        data: admins.map((admin) => ({
          userId: admin.id,
          type: 'SELLER_APPLICATION',
          title: 'New Seller Application',
          message: `Store "${data.storeName}" has submitted an application for verification.`,
          linkUrl: '/admin/sellers',
        })),
      });
    }

    const tokenPayload = this.buildTokenPayload(user);

    const accessToken = signAccessToken(tokenPayload);
    const refreshToken = await this.createRefreshToken(user.id);

    return {
      user: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        phone: user.phone,
        email: user.email,
        role: user.role,
        status: user.status,
        telegramConnected: Boolean(user.telegramChatId),
        sellerProfile: user.sellerProfile,
      },
      accessToken,
      refreshToken,
    };
  }

  static async login(phone: string, plainTextPassword: string, telegramInitData?: string) {
    const identifier = phone.trim();
    const digits = identifier.replace(/\D/g, '');
    const normalizedPhone = !identifier.includes('@') && digits.length >= 9 ? `+${digits}` : null;
    const last9 = !identifier.includes('@') && digits.length >= 9 ? digits.slice(-9) : null;

    let user = await prisma.user.findFirst({
      where: {
        OR: [
          { phone: identifier },
          ...(normalizedPhone ? [{ phone: normalizedPhone }] : []),
          { email: { equals: identifier, mode: 'insensitive' } },
        ],
      },
      include: {
        sellerProfile: true,
      },
    });

    if (!user && last9) {
      user = await prisma.user.findFirst({
        where: { phone: { endsWith: last9 } },
        include: { sellerProfile: true },
      });
    }

    if (!user) {
      throw new Error('Invalid phone number or password.');
    }

    if (user.status === 'SUSPENDED') {
      throw new Error('Account suspended. Please contact platform administration.');
    }

    const isValid = await comparePassword(plainTextPassword, user.passwordHash);
    if (!isValid) {
      throw new Error('Invalid phone number or password.');
    }

    const verifiedTg = telegramInitData ? TelegramService.verifyWebAppInitData(telegramInitData) : null;
    if (verifiedTg) {
      const wasLinked = Boolean(user.telegramChatId);
      await TelegramService.linkCustomerChatId(user.id, verifiedTg.telegramId, verifiedTg.username);
      user = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        include: { sellerProfile: true },
      });
      if (!wasLinked) {
        const botRole: BotRole =
          user.role === 'ADMIN' ? 'ADMIN' : user.role === 'SELLER' ? 'SELLER' : 'CUSTOMER';
        await TelegramService.pushRoleMenuToChat(
          verifiedTg.telegramId,
          botRole,
          user.firstName,
          user.sellerProfile?.storeName
        );
      }
    }

    const tokenPayload = this.buildTokenPayload(user);

    const accessToken = signAccessToken(tokenPayload);
    const refreshToken = await this.createRefreshToken(user.id);

    return {
      user: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        phone: user.phone,
        email: user.email,
        role: user.role,
        status: user.status,
        mustChangePassword: user.mustChangePassword,
        telegramConnected: Boolean(user.telegramChatId),
        sellerProfile: user.sellerProfile,
      },
      accessToken,
      refreshToken,
    };
  }

  static async rotateRefreshToken(oldRefreshToken: string) {
    const decoded = verifyRefreshToken(oldRefreshToken);
    const tokenHash = crypto.createHash('sha256').update(oldRefreshToken).digest('hex');

    const storedToken = await prisma.refreshToken.findUnique({
      where: { tokenHash },
    });

    if (!storedToken || storedToken.revoked || storedToken.expiresAt < new Date()) {
      throw new Error('Invalid or expired refresh token.');
    }

    // Atomically revoke only if not already revoked by a concurrent request
    const revokeResult = await prisma.refreshToken.updateMany({
      where: { id: storedToken.id, revoked: false },
      data: { revoked: true },
    });

    if (revokeResult.count === 0) {
      throw new Error('Invalid or expired refresh token.');
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      include: { sellerProfile: true },
    });

    if (!user || user.status === 'SUSPENDED') {
      throw new Error('User inactive or suspended.');
    }

    const tokenPayload = this.buildTokenPayload(user);

    const newAccessToken = signAccessToken(tokenPayload);
    const newRefreshToken = await this.createRefreshToken(user.id);

    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
    };
  }

  static async logout(refreshToken: string) {
    const tokenHash = crypto.createHash('sha256').update(refreshToken).digest('hex');
    await prisma.refreshToken.updateMany({
      where: { tokenHash },
      data: { revoked: true },
    });
  }

  static async changePassword(userId: string, currentPass: string, newPass: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new Error('User not found.');

    const isValid = await comparePassword(currentPass, user.passwordHash);
    if (!isValid) throw new Error('Incorrect current password.');

    const newHash = await hashPassword(newPass);
    await prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: newHash,
        mustChangePassword: false,
      },
    });

    // Revoke all existing sessions upon password change
    await prisma.refreshToken.updateMany({
      where: { userId },
      data: { revoked: true },
    });
  }

  static async updateProfile(
    userId: string,
    data: { firstName?: string; lastName?: string; phone?: string; email?: string }
  ) {
    const current = await prisma.user.findUnique({
      where: { id: userId },
      include: { sellerProfile: true },
    });
    if (!current) throw new Error('User not found.');

    const updates: Record<string, any> = {};
    if (data.firstName !== undefined) updates.firstName = data.firstName.trim();
    if (data.lastName !== undefined) updates.lastName = data.lastName.trim();

    if (data.phone !== undefined) {
      const cleanPhone = data.phone.trim();
      if (cleanPhone !== current.phone) {
        const phoneTaken = await prisma.user.findFirst({
          where: { phone: cleanPhone, id: { not: userId } },
          select: { id: true },
        });
        if (phoneTaken) {
          throw new Error('Bu telefon raqam boshqa hisobda ro‘yxatdan o‘tgan.');
        }
        updates.phone = cleanPhone;
      }
    }

    if (data.email !== undefined) {
      const cleanEmail = data.email.trim().toLowerCase();
      if (cleanEmail && cleanEmail !== (current.email || '').toLowerCase()) {
        const emailTaken = await prisma.user.findFirst({
          where: { email: { equals: cleanEmail, mode: 'insensitive' }, id: { not: userId } },
          select: { id: true },
        });
        if (emailTaken) {
          throw new Error('Bu email manzil boshqa hisobda band.');
        }
        updates.email = cleanEmail;
      }
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: updates,
      include: { sellerProfile: true },
    });

    return this.serializeAuthUser(updated);
  }

  private static async findUserByIdentifier(rawIdentifier: string) {
    const identifier = rawIdentifier.trim();
    if (!identifier) return null;

    const exactUser = await prisma.user.findFirst({
      where: {
        OR: [
          { phone: identifier },
          { email: { equals: identifier, mode: 'insensitive' } },
        ],
      },
      include: { sellerProfile: true },
    });
    if (exactUser) return exactUser;

    if (!identifier.includes('@')) {
      const digits = identifier.replace(/\D/g, '');
      const last9 = digits.slice(-9);
      if (last9.length >= 9) {
        return prisma.user.findFirst({
          where: { phone: { endsWith: last9 } },
          include: { sellerProfile: true },
        });
      }
    }

    return null;
  }

  static async requestPasswordReset(rawIdentifier: string) {
    const user = await this.findUserByIdentifier(rawIdentifier);
    const botUrl = TelegramService.getBotUrl();

    if (!user || user.status === 'SUSPENDED') {
      return {
        sent: false,
        channel: 'TELEGRAM_NOT_LINKED' as const,
        botUrl,
        expiresInMinutes: 10,
      };
    }

    const targetChatId = user.telegramChatId || user.sellerProfile?.telegramChatId || null;
    if (!targetChatId) {
      return {
        sent: false,
        channel: 'TELEGRAM_NOT_LINKED' as const,
        botUrl,
        expiresInMinutes: 10,
      };
    }

    const settingKey = `pw_reset:${user.id}`;
    const existing = await prisma.platformSetting.findUnique({ where: { key: settingKey } });
    const existingVal = existing?.value as unknown as PasswordResetRecord | undefined;
    if (
      existingVal &&
      !existingVal.used &&
      existingVal.requestedAt &&
      Date.now() - existingVal.requestedAt < PASSWORD_RESET_COOLDOWN_MS
    ) {
      throw new Error('Iltimos, yangi kod so‘rashdan oldin 1 daqiqa kuting.');
    }

    const code = crypto.randomInt(100000, 1000000).toString();
    const codeHash = crypto.createHash('sha256').update(`${user.id}:${code}`).digest('hex');
    const now = Date.now();

    const record: PasswordResetRecord = {
      codeHash,
      expiresAt: now + PASSWORD_RESET_TTL_MS,
      requestedAt: now,
      attempts: 0,
      used: false,
    };

    await prisma.platformSetting.upsert({
      where: { key: settingKey },
      create: { key: settingKey, value: record as object },
      update: { value: record as object },
    });

    const tgResult = await TelegramService.sendPasswordResetCode(targetChatId, code, user.firstName);
    if (!tgResult.delivered) {
      throw new Error('Telegram botga tasdiqlash kodini yuborib bo‘lmadi. Botga /start bosilganligini tekshiring.');
    }

    return {
      sent: true,
      channel: 'TELEGRAM' as const,
      botUrl,
      expiresInMinutes: 10,
    };
  }

  static async resetPasswordWithCode(rawIdentifier: string, code: string, newPassword: string, ip?: string) {
    const user = await this.findUserByIdentifier(rawIdentifier);
    if (!user || user.status === 'SUSPENDED') {
      throw new Error('Tasdiqlash kodi noto‘g‘ri yoki muddati tugagan.');
    }

    const settingKey = `pw_reset:${user.id}`;
    const setting = await prisma.platformSetting.findUnique({ where: { key: settingKey } });
    const record = setting?.value as unknown as PasswordResetRecord | undefined;

    if (!record || record.used || Date.now() > record.expiresAt || record.attempts >= PASSWORD_RESET_MAX_ATTEMPTS) {
      throw new Error('Tasdiqlash kodi noto‘g‘ri yoki muddati tugagan.');
    }

    const expectedHash = crypto.createHash('sha256').update(`${user.id}:${code.trim()}`).digest('hex');
    const a = Buffer.from(expectedHash);
    const b = Buffer.from(record.codeHash || '');
    const isMatch = a.length === b.length && crypto.timingSafeEqual(a, b);

    if (!isMatch) {
      await prisma.platformSetting.update({
        where: { key: settingKey },
        data: {
          value: {
            ...record,
            attempts: (record.attempts || 0) + 1,
          } as object,
        },
      });
      throw new Error('Tasdiqlash kodi noto‘g‘ri.');
    }

    const newHash = await hashPassword(newPassword);

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash: newHash,
          mustChangePassword: false,
        },
      });

      await tx.refreshToken.updateMany({
        where: { userId: user.id },
        data: { revoked: true },
      });

      await tx.platformSetting.update({
        where: { key: settingKey },
        data: {
          value: {
            ...record,
            used: true,
            usedAt: Date.now(),
          } as object,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'USER_SELF_PASSWORD_RESET',
          entity: 'USER',
          entityId: user.id,
          ipAddress: ip || null,
        },
      });
    });
  }

  private static async createRefreshToken(userId: string): Promise<string> {
    const token = signRefreshToken({ userId, jti: crypto.randomUUID() });
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const ttlMs = parseDurationToMs(env.JWT_REFRESH_EXPIRATION, 7 * 24 * 60 * 60 * 1000);
    const expiresAt = new Date(Date.now() + ttlMs);

    await prisma.refreshToken.create({
      data: {
        userId,
        tokenHash,
        expiresAt,
      },
    });

    return token;
  }

  private static serializeAuthUser(user: any) {
    return {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: user.phone,
      email: user.email,
      role: user.role,
      status: user.status,
      mustChangePassword: Boolean(user.mustChangePassword),
      telegramConnected: Boolean(user.telegramChatId || user.sellerProfile?.telegramChatId),
      sellerProfile: user.sellerProfile || undefined,
    };
  }

  static async authenticateTelegramWebApp(data: {
    initData: string;
    role?: 'CUSTOMER' | 'SELLER';
    phone?: string;
    email?: string;
    storeName?: string;
    description?: string;
    address?: string;
    city?: string;
    serviceArea?: string;
    publicPhone?: string;
  }) {
    const verifiedTg = TelegramService.verifyWebAppInitData(data.initData);
    if (!verifiedTg) {
      throw new Error('Telegram WebApp sessiyasi noto‘g‘ri yoki muddati tugagan. Botdan /start bosib qayta oching.');
    }

    const tgBigInt = BigInt(verifiedTg.telegramId);
    let existingUser = await prisma.user.findFirst({
      where: {
        OR: [
          { telegramChatId: tgBigInt },
          { sellerProfile: { telegramChatId: tgBigInt } },
        ],
      },
      include: { sellerProfile: true },
    });

    if (existingUser) {
      if (existingUser.status === 'SUSPENDED') {
        throw new Error('Akkauntingiz bloklangan. Administrator bilan bog‘laning.');
      }

      if (!existingUser.telegramChatId || (verifiedTg.username && existingUser.telegramUsername !== verifiedTg.username)) {
        await TelegramService.linkCustomerChatId(existingUser.id, verifiedTg.telegramId, verifiedTg.username);
        existingUser = await prisma.user.findUniqueOrThrow({
          where: { id: existingUser.id },
          include: { sellerProfile: true },
        });
      }

      const tokenPayload = this.buildTokenPayload(existingUser);
      const accessToken = signAccessToken(tokenPayload);
      const refreshToken = await this.createRefreshToken(existingUser.id);

      return {
        needsRegistration: false,
        isNewUser: false,
        user: this.serializeAuthUser(existingUser),
        accessToken,
        refreshToken,
      };
    }

    if (!data.role) {
      return {
        needsRegistration: true,
        telegramUser: verifiedTg,
      };
    }

    const cleanPhone = data.phone?.trim() || '';
    if (cleanPhone) {
      const last9 = cleanPhone.replace(/\D/g, '').slice(-9);
      const phoneOwner = await prisma.user.findFirst({
        where: {
          OR: [
            { phone: cleanPhone },
            ...(last9.length >= 9 ? [{ phone: { endsWith: last9 } }] : []),
          ],
        },
      });
      if (phoneOwner) {
        throw new Error('Bu telefon raqam allaqachon ro‘yxatdan o‘tgan. Iltimos, Login orqali kiring — Telegramingiz avtomatik ulanadi.');
      }
    }

    const finalPhone = cleanPhone || `tg_${verifiedTg.telegramId}`;
    const normalizedEmail = data.email ? await this.validateAndNormalizeRegistrationEmail(data.email) : null;
    const randomPass = crypto.randomBytes(24).toString('hex');
    const passwordHash = await hashPassword(randomPass);
    const firstName = verifiedTg.firstName || 'Sweet';
    const lastName = verifiedTg.lastName || 'User';

    if (data.role === 'SELLER') {
      if (!data.storeName || !data.description || !data.address || !data.serviceArea) {
        throw new Error('Qandolatchi do‘konini ochish uchun do‘kon nomi, tavsifi, manzili va xizmat hududini kiriting.');
      }
      const baseSlug =
        data.storeName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)+/g, '') || 'bakery';
      const slug = `${baseSlug}-${crypto.randomBytes(3).toString('hex')}`;

      const createdSeller = await prisma.user.create({
        data: {
          firstName,
          lastName,
          phone: finalPhone,
          email: normalizedEmail,
          passwordHash,
          role: 'SELLER',
          status: 'ACTIVE',
          telegramChatId: tgBigInt,
          telegramUsername: verifiedTg.username || null,
          sellerProfile: {
            create: {
              storeName: data.storeName.trim(),
              slug,
              description: data.description.trim(),
              address: data.address.trim(),
              city: data.city?.trim() || 'Tashkent',
              serviceArea: data.serviceArea.trim(),
              publicPhone: data.publicPhone?.trim() || (cleanPhone || null),
              approvalStatus: 'PENDING',
              telegramConnected: true,
              telegramChatId: tgBigInt,
            },
          },
        },
        include: { sellerProfile: true },
      });

      const admins = await prisma.user.findMany({
        where: { role: 'ADMIN', status: 'ACTIVE' },
        select: { id: true },
      });
      if (admins.length > 0) {
        await prisma.notification.createMany({
          data: admins.map((admin) => ({
            userId: admin.id,
            type: 'SELLER_APPLICATION',
            title: 'New Seller Application',
            message: `Store "${data.storeName}" has submitted an application via Telegram.`,
            linkUrl: '/admin/sellers',
          })),
        });
      }

      await TelegramService.pushRoleMenuToChat(
        verifiedTg.telegramId,
        'SELLER',
        createdSeller.firstName,
        createdSeller.sellerProfile?.storeName
      );

      const tokenPayload = this.buildTokenPayload(createdSeller);
      const accessToken = signAccessToken(tokenPayload);
      const refreshToken = await this.createRefreshToken(createdSeller.id);

      return {
        needsRegistration: false,
        isNewUser: true,
        user: this.serializeAuthUser(createdSeller),
        accessToken,
        refreshToken,
      };
    }

    const createdCustomer = await prisma.user.create({
      data: {
        firstName,
        lastName,
        phone: finalPhone,
        email: normalizedEmail,
        passwordHash,
        role: 'CUSTOMER',
        status: 'ACTIVE',
        telegramChatId: tgBigInt,
        telegramUsername: verifiedTg.username || null,
        customerProfile: { create: {} },
        cart: { create: {} },
      },
      include: { sellerProfile: true },
    });

    await TelegramService.pushRoleMenuToChat(
      verifiedTg.telegramId,
      'CUSTOMER',
      createdCustomer.firstName
    );

    const tokenPayload = this.buildTokenPayload(createdCustomer);
    const accessToken = signAccessToken(tokenPayload);
    const refreshToken = await this.createRefreshToken(createdCustomer.id);

    return {
      needsRegistration: false,
      isNewUser: true,
      user: this.serializeAuthUser(createdCustomer),
      accessToken,
      refreshToken,
    };
  }

  static async prepareGoogleOAuthUrl(params: {
    mode: 'login' | 'customer' | 'seller';
    redirect?: string;
    telegramInitData?: string;
    origin?: string;
    appUrl?: string;
  }): Promise<{ authUrl: string; enabled: boolean }> {
    const googleCfg = getGoogleOAuthConfig();
    if (!googleCfg.enabled) {
      throw new Error('Google orqali kirish hali sozlanmagan (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET talab qilinadi).');
    }

    const verifiedTg = params.telegramInitData
      ? TelegramService.verifyWebAppInitData(params.telegramInitData)
      : null;

    const stateId = crypto.randomBytes(20).toString('hex');
    const stateRecord = {
      mode: params.mode,
      redirect: params.redirect || '/',
      tgId: verifiedTg?.telegramId || null,
      tgUsername: verifiedTg?.username || null,
      source: verifiedTg ? 'webapp' : 'web',
      appUrl: (params.appUrl || getPublicAppUrl()).replace(/\/+$/, ''),
      expiresAt: Date.now() + 15 * 60 * 1000,
    };

    await prisma.platformSetting.create({
      data: {
        key: `google_state:${stateId}`,
        value: stateRecord as object,
      },
    });

    const apiOrigin = (params.origin || getPublicApiOrigin()).replace(/\/+$/, '');
    const redirectUri = `${apiOrigin}/api/v1/auth/google/callback`;

    const query = new URLSearchParams({
      client_id: googleCfg.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      prompt: 'select_account',
      access_type: 'online',
      state: stateId,
    });

    return {
      enabled: true,
      authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${query.toString()}`,
    };
  }

  private static async resolveOrCreateGoogleUser(params: {
    sub: string;
    email: string;
    firstName: string;
    lastName: string;
    mode: 'login' | 'customer' | 'seller';
    tgId?: string | null;
    tgUsername?: string | null;
  }) {
    const cleanEmail = params.email.trim().toLowerCase();
    let user = await prisma.user.findFirst({
      where: { email: { equals: cleanEmail, mode: 'insensitive' } },
      include: { sellerProfile: true },
    });

    let isNewUser = false;
    let telegramLinked = false;

    if (user) {
      if (user.status === 'SUSPENDED') {
        throw new Error('Akkauntingiz bloklangan. Administrator bilan bog‘laning.');
      }

      if (params.tgId) {
        const wasLinked = Boolean(user.telegramChatId);
        await TelegramService.linkCustomerChatId(user.id, params.tgId, params.tgUsername || undefined);
        user = await prisma.user.findUniqueOrThrow({
          where: { id: user.id },
          include: { sellerProfile: true },
        });
        telegramLinked = true;
        if (!wasLinked) {
          const botRole: BotRole =
            user.role === 'ADMIN' ? 'ADMIN' : user.role === 'SELLER' ? 'SELLER' : 'CUSTOMER';
          await TelegramService.pushRoleMenuToChat(
            params.tgId,
            botRole,
            user.firstName,
            user.sellerProfile?.storeName
          );
        }
      }
      return { needsSellerCompletion: false as const, user, isNewUser, telegramLinked };
    }

    if (params.mode === 'seller') {
      const pendingToken = crypto.randomBytes(20).toString('hex');
      await prisma.platformSetting.create({
        data: {
          key: `google_pending:${pendingToken}`,
          value: {
            sub: params.sub,
            email: cleanEmail,
            firstName: params.firstName,
            lastName: params.lastName,
            tgId: params.tgId || null,
            tgUsername: params.tgUsername || null,
            expiresAt: Date.now() + 20 * 60 * 1000,
          } as object,
        },
      });
      return { needsSellerCompletion: true as const, pendingToken };
    }

    const randomPass = crypto.randomBytes(24).toString('hex');
    const passwordHash = await hashPassword(randomPass);
    const placeholderPhone = `google_${params.sub.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16) || crypto.randomBytes(6).toString('hex')}`;

    user = await prisma.user.create({
      data: {
        firstName: params.firstName || 'Sweet',
        lastName: params.lastName || 'User',
        phone: placeholderPhone,
        email: cleanEmail,
        passwordHash,
        role: 'CUSTOMER',
        status: 'ACTIVE',
        ...(params.tgId
          ? {
              telegramChatId: BigInt(params.tgId),
              telegramUsername: params.tgUsername || null,
            }
          : {}),
        customerProfile: { create: {} },
        cart: { create: {} },
      },
      include: { sellerProfile: true },
    });

    isNewUser = true;
    if (params.tgId) {
      telegramLinked = true;
      await TelegramService.pushRoleMenuToChat(params.tgId, 'CUSTOMER', user.firstName);
    }

    return { needsSellerCompletion: false as const, user, isNewUser, telegramLinked };
  }

  static async handleGoogleOAuthCallback(params: {
    code: string;
    state: string;
    origin?: string;
    appUrl?: string;
  }): Promise<{ redirectUrl: string }> {
    const fallbackAppUrl = (params.appUrl || getPublicAppUrl()).replace(/\/+$/, '');
    const googleCfg = getGoogleOAuthConfig();
    if (!googleCfg.enabled) {
      return { redirectUrl: `${fallbackAppUrl}/login?error=${encodeURIComponent('Google OAuth sozlanmagan')}` };
    }

    const stateSettingKey = `google_state:${params.state}`;
    const stateRow = await prisma.platformSetting.findUnique({ where: { key: stateSettingKey } });
    const stateVal = stateRow?.value as any;
    if (stateRow) {
      await prisma.platformSetting.delete({ where: { key: stateSettingKey } }).catch(() => {});
    }

    const appUrl =
      typeof stateVal?.appUrl === 'string' && stateVal.appUrl
        ? stateVal.appUrl.replace(/\/+$/, '')
        : fallbackAppUrl;

    if (!stateVal || Date.now() > Number(stateVal.expiresAt || 0)) {
      return { redirectUrl: `${appUrl}/login?error=${encodeURIComponent('Google sessiyasi eskirgan, qayta urinib ko‘ring.')}` };
    }

    const apiOrigin = (params.origin || getPublicApiOrigin()).replace(/\/+$/, '');
    const redirectUri = `${apiOrigin}/api/v1/auth/google/callback`;

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: params.code,
        client_id: googleCfg.clientId,
        client_secret: googleCfg.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
    });

    const tokenData: any = await tokenRes.json().catch(() => null);
    if (!tokenRes.ok || !tokenData?.access_token) {
      return { redirectUrl: `${appUrl}/login?error=${encodeURIComponent('Google tokenini olishda xatolik')}` };
    }

    const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const profile: any = await userInfoRes.json().catch(() => null);
    if (!userInfoRes.ok || !profile?.email || !profile?.sub) {
      return { redirectUrl: `${appUrl}/login?error=${encodeURIComponent('Google akkaunt ma’lumotlarini olib bo‘lmadi')}` };
    }

    const resolved = await this.resolveOrCreateGoogleUser({
      sub: String(profile.sub),
      email: String(profile.email),
      firstName: String(profile.given_name || profile.name?.split(' ')[0] || 'Sweet'),
      lastName: String(profile.family_name || profile.name?.split(' ').slice(1).join(' ') || 'User'),
      mode: stateVal.mode || 'login',
      tgId: stateVal.tgId,
      tgUsername: stateVal.tgUsername,
    });

    if (resolved.needsSellerCompletion) {
      return {
        redirectUrl: `${appUrl}/auth/google-complete?pending=${encodeURIComponent(resolved.pendingToken)}&source=${encodeURIComponent(stateVal.source || 'web')}`,
      };
    }

    const exchangeCode = crypto.randomBytes(20).toString('hex');
    await prisma.platformSetting.create({
      data: {
        key: `google_exchange:${exchangeCode}`,
        value: {
          userId: resolved.user.id,
          isNewUser: resolved.isNewUser,
          telegramLinked: resolved.telegramLinked,
          redirect: stateVal.redirect || '/',
          source: stateVal.source || 'web',
          expiresAt: Date.now() + 5 * 60 * 1000,
        } as object,
      },
    });

    return {
      redirectUrl: `${appUrl}/auth/google-complete?code=${encodeURIComponent(exchangeCode)}`,
    };
  }

  static async exchangeGoogleCode(code: string, telegramInitData?: string) {
    const key = `google_exchange:${code}`;
    const row = await prisma.platformSetting.findUnique({ where: { key } });
    const val = row?.value as any;
    if (row) {
      await prisma.platformSetting.delete({ where: { key } }).catch(() => {});
    }

    if (!val || Date.now() > Number(val.expiresAt || 0)) {
      throw new Error('Google kirish kodi eskirgan. Qaytadan urinib ko‘ring.');
    }

    let user = await prisma.user.findUnique({
      where: { id: val.userId },
      include: { sellerProfile: true },
    });
    if (!user || user.status === 'SUSPENDED') {
      throw new Error('Foydalanuvchi topilmadi yoki bloklangan.');
    }

    let telegramLinked = Boolean(val.telegramLinked || user.telegramChatId);
    const verifiedTg = telegramInitData ? TelegramService.verifyWebAppInitData(telegramInitData) : null;
    if (verifiedTg && !user.telegramChatId) {
      await TelegramService.linkCustomerChatId(user.id, verifiedTg.telegramId, verifiedTg.username);
      user = await prisma.user.findUniqueOrThrow({
        where: { id: user.id },
        include: { sellerProfile: true },
      });
      telegramLinked = true;
      const botRole: BotRole =
        user.role === 'ADMIN' ? 'ADMIN' : user.role === 'SELLER' ? 'SELLER' : 'CUSTOMER';
      await TelegramService.pushRoleMenuToChat(
        verifiedTg.telegramId,
        botRole,
        user.firstName,
        user.sellerProfile?.storeName
      );
    }

    const tokenPayload = this.buildTokenPayload(user);
    const accessToken = signAccessToken(tokenPayload);
    const refreshToken = await this.createRefreshToken(user.id);
    const customerLink = TelegramService.generateCustomerLinkToken(user.id);

    return {
      user: this.serializeAuthUser(user),
      accessToken,
      refreshToken,
      isNewUser: Boolean(val.isNewUser),
      telegramLinked,
      botUrl: customerLink.botUrl,
      redirect: val.redirect || '/',
      source: val.source || 'web',
    };
  }

  static async getGooglePendingProfile(pendingToken: string) {
    const row = await prisma.platformSetting.findUnique({
      where: { key: `google_pending:${pendingToken}` },
    });
    const val = row?.value as any;
    if (!val || Date.now() > Number(val.expiresAt || 0)) {
      throw new Error('Google ro‘yxatdan o‘tish sessiyasi eskirgan. Qaytadan urinib ko‘ring.');
    }
    return {
      email: val.email,
      firstName: val.firstName,
      lastName: val.lastName,
      telegramLinked: Boolean(val.tgId),
    };
  }

  static async completeGoogleSellerRegistration(data: {
    pendingToken: string;
    phone: string;
    storeName: string;
    description: string;
    address: string;
    city?: string;
    serviceArea: string;
    publicPhone?: string;
    telegramInitData?: string;
  }) {
    const key = `google_pending:${data.pendingToken}`;
    const row = await prisma.platformSetting.findUnique({ where: { key } });
    const val = row?.value as any;
    if (!val || Date.now() > Number(val.expiresAt || 0)) {
      throw new Error('Google ro‘yxatdan o‘tish sessiyasi eskirgan.');
    }

    const existingPhone = await prisma.user.findUnique({ where: { phone: data.phone.trim() } });
    if (existingPhone) {
      throw new Error('Bu telefon raqam allaqachon ro‘yxatdan o‘tgan.');
    }

    const existingEmail = await prisma.user.findFirst({
      where: { email: { equals: String(val.email), mode: 'insensitive' } },
    });
    if (existingEmail) {
      throw new Error('Ushbu Google email bilan akkaunt allaqachon mavjud.');
    }

    await prisma.platformSetting.delete({ where: { key } }).catch(() => {});

    const verifiedTg = data.telegramInitData ? TelegramService.verifyWebAppInitData(data.telegramInitData) : null;
    const tgId = val.tgId || verifiedTg?.telegramId || null;
    const tgUsername = val.tgUsername || verifiedTg?.username || null;

    const baseSlug =
      data.storeName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)+/g, '') || 'bakery';
    const slug = `${baseSlug}-${crypto.randomBytes(3).toString('hex')}`;
    const passwordHash = await hashPassword(crypto.randomBytes(24).toString('hex'));

    const user = await prisma.user.create({
      data: {
        firstName: val.firstName || 'Sweet',
        lastName: val.lastName || 'Baker',
        phone: data.phone.trim(),
        email: String(val.email).toLowerCase(),
        passwordHash,
        role: 'SELLER',
        status: 'ACTIVE',
        ...(tgId
          ? {
              telegramChatId: BigInt(tgId),
              telegramUsername: tgUsername,
            }
          : {}),
        sellerProfile: {
          create: {
            storeName: data.storeName.trim(),
            slug,
            description: data.description.trim(),
            address: data.address.trim(),
            city: data.city?.trim() || 'Tashkent',
            serviceArea: data.serviceArea.trim(),
            publicPhone: data.publicPhone?.trim() || data.phone.trim(),
            approvalStatus: 'PENDING',
            ...(tgId
              ? {
                  telegramConnected: true,
                  telegramChatId: BigInt(tgId),
                }
              : {}),
          },
        },
      },
      include: { sellerProfile: true },
    });

    if (tgId) {
      await TelegramService.pushRoleMenuToChat(
        tgId,
        'SELLER',
        user.firstName,
        user.sellerProfile?.storeName
      );
    }

    const admins = await prisma.user.findMany({
      where: { role: 'ADMIN', status: 'ACTIVE' },
      select: { id: true },
    });
    if (admins.length > 0) {
      await prisma.notification.createMany({
        data: admins.map((admin) => ({
          userId: admin.id,
          type: 'SELLER_APPLICATION',
          title: 'New Seller Application',
          message: `Store "${data.storeName}" submitted via Google.`,
          linkUrl: '/admin/sellers',
        })),
      });
    }

    const tokenPayload = this.buildTokenPayload(user);
    const accessToken = signAccessToken(tokenPayload);
    const refreshToken = await this.createRefreshToken(user.id);
    const customerLink = TelegramService.generateCustomerLinkToken(user.id);

    return {
      user: this.serializeAuthUser(user),
      accessToken,
      refreshToken,
      telegramLinked: Boolean(tgId),
      botUrl: customerLink.botUrl,
    };
  }

  static async authenticateWithGoogleIdToken(data: {
    idToken: string;
    role?: 'CUSTOMER' | 'SELLER';
    telegramInitData?: string;
  }) {
    const googleCfg = getGoogleOAuthConfig();
    if (!googleCfg.clientId) {
      throw new Error('Google Client ID sozlanmagan.');
    }

    const infoRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(data.idToken)}`
    );
    const payload: any = await infoRes.json().catch(() => null);
    if (!infoRes.ok || !payload?.email || !payload?.sub || payload.aud !== googleCfg.clientId) {
      throw new Error('Google token tasdiqlanmadi.');
    }

    const verifiedTg = data.telegramInitData ? TelegramService.verifyWebAppInitData(data.telegramInitData) : null;
    const resolved = await this.resolveOrCreateGoogleUser({
      sub: String(payload.sub),
      email: String(payload.email),
      firstName: String(payload.given_name || payload.name?.split(' ')[0] || 'Sweet'),
      lastName: String(payload.family_name || payload.name?.split(' ').slice(1).join(' ') || 'User'),
      mode: data.role === 'SELLER' ? 'seller' : 'customer',
      tgId: verifiedTg?.telegramId || null,
      tgUsername: verifiedTg?.username || null,
    });

    if (resolved.needsSellerCompletion) {
      return {
        needsSellerCompletion: true,
        pendingToken: resolved.pendingToken,
      };
    }

    const tokenPayload = this.buildTokenPayload(resolved.user);
    const accessToken = signAccessToken(tokenPayload);
    const refreshToken = await this.createRefreshToken(resolved.user.id);
    const customerLink = TelegramService.generateCustomerLinkToken(resolved.user.id);

    return {
      needsSellerCompletion: false,
      user: this.serializeAuthUser(resolved.user),
      accessToken,
      refreshToken,
      isNewUser: resolved.isNewUser,
      telegramLinked: resolved.telegramLinked,
      botUrl: customerLink.botUrl,
    };
  }
}

