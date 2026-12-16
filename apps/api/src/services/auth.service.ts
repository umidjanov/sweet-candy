import crypto from 'crypto';
import { prisma } from '../config/database';
import { env, parseDurationToMs } from '../config/env';
import { hashPassword, comparePassword } from '../utils/password';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../utils/jwt';
import { TokenPayload } from '../types/auth';
import { verifyEmailAddress } from '../utils/email-verify';
import { UserRole, UserStatus } from '@prisma/client';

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

      if (existingAdmin) {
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
          phone: '+998000000000', // Distinct administrative contact placeholder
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
  }) {
    const existing = await prisma.user.findUnique({
      where: { phone: data.phone },
    });

    if (existing) {
      throw new Error('A user with this phone number already exists.');
    }

    const normalizedEmail = await this.validateAndNormalizeRegistrationEmail(data.email);

    const hashedPassword = await hashPassword(data.password);

    const user = await prisma.user.create({
      data: {
        firstName: data.firstName,
        lastName: data.lastName,
        phone: data.phone,
        email: normalizedEmail,
        passwordHash: hashedPassword,
        role: 'CUSTOMER',
        status: 'ACTIVE',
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
  }) {
    const existing = await prisma.user.findUnique({
      where: { phone: data.phone },
    });

    if (existing) {
      throw new Error('A user with this phone number already exists.');
    }

    const normalizedEmail = await this.validateAndNormalizeRegistrationEmail(data.email);

    const hashedPassword = await hashPassword(data.password);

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
          },
        },
      },
      include: {
        sellerProfile: true,
      },
    });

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

  static async login(phone: string, plainTextPassword: string) {
    const identifier = phone.trim();
    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { phone: identifier },
          { email: { equals: identifier, mode: 'insensitive' } },
        ],
      },
      include: {
        sellerProfile: true,
      },
    });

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
}

