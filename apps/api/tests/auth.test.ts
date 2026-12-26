import crypto from 'crypto';
import { describe, it, expect, vi } from 'vitest';
import { hashPassword, comparePassword } from '../src/utils/password';
import { signAccessToken, verifyAccessToken, signRefreshToken, verifyRefreshToken } from '../src/utils/jwt';
import {
  customerRegisterSchema,
  sellerRegisterSchema,
  loginSchema,
  changePasswordSchema,
  adminResetPasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  telegramWebAppAuthSchema,
  googleCompleteSellerSchema,
} from '../src/validators/auth.validator';
import { verifyEmailAddress } from '../src/utils/email-verify';
import { AuthService } from '../src/services/auth.service';
import { AdminService } from '../src/services/admin.service';
import { TelegramService } from '../src/integrations/telegram/telegram.service';
import { buildRoleMainKeyboard } from '../src/integrations/telegram/telegram-keyboards';
import { classifyError } from '../src/utils/error-classifier';
import { validate } from '../src/middleware/validate';
import { prisma } from '../src/config/database';
import { requireRole } from '../src/middleware/auth';
import { Request, Response } from 'express';

describe('SweetMarket Security & Authentication Suite', () => {
  it('should securely hash passwords with bcrypt and correctly verify matches and mismatches', async () => {
    const plain = 'SuperSecretPass2026!';
    const hash = await hashPassword(plain);

    expect(hash).not.toBe(plain);
    expect(hash.startsWith('$2')).toBe(true);

    const matches = await comparePassword(plain, hash);
    expect(matches).toBe(true);

    const wrongMatches = await comparePassword('InvalidPass123', hash);
    expect(wrongMatches).toBe(false);
  });

  it('should sign and verify JWT access and refresh tokens with correct payload identity', () => {
    const payload = {
      userId: 'uuid-1234-customer',
      phone: '+998901234567',
      role: 'CUSTOMER' as const,
      status: 'ACTIVE' as const,
      email: 'customer@sweetmarket.uz',
    };

    const accessToken = signAccessToken(payload);
    expect(typeof accessToken).toBe('string');

    const decoded = verifyAccessToken(accessToken);
    expect(decoded.userId).toBe(payload.userId);
    expect(decoded.role).toBe('CUSTOMER');
    expect(decoded.phone).toBe(payload.phone);

    const refreshToken = signRefreshToken({ userId: payload.userId });
    expect(typeof refreshToken).toBe('string');

    const decodedRefresh = verifyRefreshToken(refreshToken);
    expect(decodedRefresh.userId).toBe(payload.userId);
  });

  it('should validate and enforce customer registration password matching', () => {
    const mismatched = customerRegisterSchema.safeParse({
      firstName: 'Dilshod',
      lastName: 'Karimov',
      phone: '+998901234567',
      password: 'Password123!',
      confirmPassword: 'DifferentPassword!',
    });
    expect(mismatched.success).toBe(false);

    const valid = customerRegisterSchema.safeParse({
      firstName: 'Dilshod',
      lastName: 'Karimov',
      phone: '+998901234567',
      password: 'Password123!',
      confirmPassword: 'Password123!',
    });
    expect(valid.success).toBe(true);
  });

  it('should validate seller registration required fields (storeName, description, address)', () => {
    const invalidSeller = sellerRegisterSchema.safeParse({
      firstName: 'Malika',
      lastName: 'Alieva',
      phone: '+998907654321',
      password: 'BakeryPass123!',
      confirmPassword: 'BakeryPass123!',
      // Missing storeName, description, address, serviceArea
    });
    expect(invalidSeller.success).toBe(false);

    const validSeller = sellerRegisterSchema.safeParse({
      firstName: 'Malika',
      lastName: 'Alieva',
      phone: '+998907654321',
      password: 'BakeryPass123!',
      confirmPassword: 'BakeryPass123!',
      storeName: 'Sweet Petals Bakery',
      description: 'Artisan macarons and custom wedding cakes made daily.',
      address: 'Mirabad 14, Tashkent',
      serviceArea: 'Tashkent city',
    });
    expect(validSeller.success).toBe(true);
  });

  it('should validate login credentials schema', () => {
    const invalid = loginSchema.safeParse({ phone: '', password: '' });
    expect(invalid.success).toBe(false);

    const valid = loginSchema.safeParse({ phone: '+998901234567', password: 'Password123!' });
    expect(valid.success).toBe(true);
  });

  it('should enforce role-based access control (RBAC) middleware', () => {
    const adminOnlyMiddleware = requireRole('ADMIN');

    // Customer attempting admin action -> 403 Forbidden
    const customerReq = {
      user: { userId: '1', role: 'CUSTOMER', phone: '+998901234567', status: 'ACTIVE' },
    } as unknown as Request;

    const mockRes = () => {
      const res: any = {};
      res.status = vi.fn().mockReturnValue(res);
      res.json = vi.fn().mockReturnValue(res);
      return res;
    };

    const resForbidden = mockRes();
    const nextFn = vi.fn();

    adminOnlyMiddleware(customerReq, resForbidden as Response, nextFn);
    expect(resForbidden.status).toHaveBeenCalledWith(403);
    expect(nextFn).not.toHaveBeenCalled();

    // Admin attempting admin action -> next() called
    const adminReq = {
      user: { userId: '2', role: 'ADMIN', phone: '+998900000000', status: 'ACTIVE' },
    } as unknown as Request;

    const resSuccess = mockRes();
    const nextSuccess = vi.fn();

    adminOnlyMiddleware(adminReq, resSuccess as Response, nextSuccess);
    expect(nextSuccess).toHaveBeenCalled();
  });

  it('should verify email format, detect common domain typos, and normalize email', async () => {
    const empty = await verifyEmailAddress('   ', { skipDns: true });
    expect(empty.validFormat).toBe(false);
    expect(empty.reason).toBe('EMPTY');

    const badFormat = await verifyEmailAddress('not-an-email', { skipDns: true });
    expect(badFormat.validFormat).toBe(false);
    expect(badFormat.reason).toBe('INVALID_FORMAT');

    const typo = await verifyEmailAddress('Student@Gmial.com ', { skipDns: true });
    expect(typo.normalized).toBe('student@gmial.com');
    expect(typo.validFormat).toBe(true);
    expect(typo.domainValid).toBe(false);
    expect(typo.reason).toBe('TYPO_DOMAIN');
    expect(typo.suggestion).toBe('student@gmail.com');

    const valid = await verifyEmailAddress('  Ali@Gmail.COM ', { skipDns: true });
    expect(valid.normalized).toBe('ali@gmail.com');
    expect(valid.validFormat).toBe(true);
    expect(valid.domainValid).toBe(true);
    expect(valid.reason).toBe('OK');
  });

  it('should validate adminResetPasswordSchema and reset user password securely', async () => {
    expect(adminResetPasswordSchema.safeParse({ password: '123' }).success).toBe(false);
    expect(adminResetPasswordSchema.safeParse({ password: 'Sweet2026!' }).success).toBe(true);

    const findSpy = vi.spyOn(prisma.user, 'findUnique').mockResolvedValueOnce({
      id: 'student-1',
      phone: '+998901112233',
      email: 'student@gmail.com',
      role: 'CUSTOMER',
    } as any);

    const updateSpy = vi.spyOn(prisma.user, 'update').mockResolvedValueOnce({
      id: 'student-1',
      firstName: 'Ali',
      lastName: 'Valiyev',
      phone: '+998901112233',
      email: 'student@gmail.com',
      role: 'CUSTOMER',
      status: 'ACTIVE',
      mustChangePassword: true,
    } as any);

    const revokeSpy = vi.spyOn(prisma.refreshToken, 'updateMany').mockResolvedValueOnce({ count: 1 } as any);
    const auditSpy = vi.spyOn(prisma.auditLog, 'create').mockResolvedValueOnce({ id: 'log-1' } as any);

    const result = await AdminService.resetUserPassword('admin-1', 'student-1', 'Sweet2026!', '127.0.0.1');

    expect(findSpy).toHaveBeenCalledWith({ where: { id: 'student-1' } });
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'student-1' },
        data: expect.objectContaining({
          mustChangePassword: true,
          passwordHash: expect.stringMatching(/^\$2/),
        }),
      })
    );
    expect(revokeSpy).toHaveBeenCalledWith({ where: { userId: 'student-1' }, data: { revoked: true } });
    expect(auditSpy).toHaveBeenCalled();
    expect(result.mustChangePassword).toBe(true);

    findSpy.mockRestore();
    updateSpy.mockRestore();
    revokeSpy.mockRestore();
    auditSpy.mockRestore();
  });

  it('should check email availability cleanly via AuthService.checkEmail', async () => {
    const findFirstSpy = vi.spyOn(prisma.user, 'findFirst').mockResolvedValueOnce({ id: 'u-1' } as any);
    const existingRes = await AuthService.checkEmail('fayzulloh@gmail.com');
    expect(existingRes.email).toBe('fayzulloh@gmail.com');
    expect(existingRes.exists).toBe(true);
    expect(existingRes.available).toBe(false);
    findFirstSpy.mockRestore();
  });

  it('should validate forgot/reset password schemas and complete Telegram OTP password reset flow', async () => {
    expect(forgotPasswordSchema.safeParse({ identifier: '+998901234567' }).success).toBe(true);
    expect(forgotPasswordSchema.safeParse({ identifier: 'a' }).success).toBe(false);

    expect(
      resetPasswordSchema.safeParse({
        identifier: '+998901234567',
        code: '123456',
        newPassword: 'NewStrongPass2026!',
        confirmNewPassword: 'NewStrongPass2026!',
      }).success
    ).toBe(true);
    expect(
      resetPasswordSchema.safeParse({
        identifier: '+998901234567',
        code: '12ab',
        newPassword: 'NewStrongPass2026!',
        confirmNewPassword: 'NewStrongPass2026!',
      }).success
    ).toBe(false);

    // 1. User without linked Telegram returns TELEGRAM_NOT_LINKED cleanly
    const findUserSpy = vi.spyOn(prisma.user, 'findFirst').mockResolvedValueOnce({
      id: 'user-no-tg',
      firstName: 'Aziza',
      phone: '+998901111111',
      status: 'ACTIVE',
      telegramChatId: null,
      sellerProfile: null,
    } as any);

    const unlinkedRes = await AuthService.requestPasswordReset('+998901111111');
    expect(unlinkedRes.sent).toBe(false);
    expect(unlinkedRes.channel).toBe('TELEGRAM_NOT_LINKED');

    // 2. User with linked Telegram receives 6-digit OTP and stores hashed token
    findUserSpy.mockResolvedValueOnce({
      id: 'user-tg-1',
      firstName: 'Jasur',
      phone: '+998902222222',
      status: 'ACTIVE',
      telegramChatId: BigInt(123456789),
      sellerProfile: null,
    } as any);

    const findSettingSpy = vi.spyOn(prisma.platformSetting, 'findUnique').mockResolvedValueOnce(null);
    let savedCodeHash = '';
    const upsertSpy = vi.spyOn(prisma.platformSetting, 'upsert').mockImplementationOnce(async (args: any) => {
      savedCodeHash = args.create.value.codeHash;
      return { key: args.where.key, value: args.create.value } as any;
    });
    let sentCode = '';
    const tgSpy = vi
      .spyOn(TelegramService, 'sendPasswordResetCode')
      .mockImplementationOnce(async (_chatId, code) => {
        sentCode = code;
        return { delivered: true };
      });

    const sentRes = await AuthService.requestPasswordReset('+998902222222');
    expect(sentRes.sent).toBe(true);
    expect(sentRes.channel).toBe('TELEGRAM');
    expect(sentCode).toMatch(/^\d{6}$/);
    expect(savedCodeHash).toBe(crypto.createHash('sha256').update(`user-tg-1:${sentCode}`).digest('hex'));

    // 3. Reset password with valid OTP updates hash, revokes sessions, and marks OTP used
    findUserSpy.mockResolvedValueOnce({
      id: 'user-tg-1',
      firstName: 'Jasur',
      phone: '+998902222222',
      status: 'ACTIVE',
    } as any);
    findSettingSpy.mockResolvedValueOnce({
      key: 'pw_reset:user-tg-1',
      value: {
        codeHash: savedCodeHash,
        expiresAt: Date.now() + 5 * 60 * 1000,
        requestedAt: Date.now() - 1000,
        attempts: 0,
        used: false,
      },
    } as any);

    const txUserUpdate = vi.fn().mockResolvedValue({});
    const txTokenRevoke = vi.fn().mockResolvedValue({ count: 1 });
    const txSettingUpdate = vi.fn().mockResolvedValue({});
    const txAuditCreate = vi.fn().mockResolvedValue({});
    const txSpy = vi.spyOn(prisma, '$transaction').mockImplementationOnce(async (cb: any) =>
      cb({
        user: { update: txUserUpdate },
        refreshToken: { updateMany: txTokenRevoke },
        platformSetting: { update: txSettingUpdate },
        auditLog: { create: txAuditCreate },
      })
    );

    await AuthService.resetPasswordWithCode('+998902222222', sentCode, 'NewStrongPass2026!', '127.0.0.1');

    expect(txUserUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'user-tg-1' },
        data: expect.objectContaining({
          mustChangePassword: false,
          passwordHash: expect.stringMatching(/^\$2/),
        }),
      })
    );
    expect(txTokenRevoke).toHaveBeenCalledWith({ where: { userId: 'user-tg-1' }, data: { revoked: true } });
    expect(txSettingUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { value: expect.objectContaining({ used: true }) },
      })
    );
    expect(txAuditCreate).toHaveBeenCalled();

    findUserSpy.mockRestore();
    findSettingSpy.mockRestore();
    upsertSpy.mockRestore();
    tgSpy.mockRestore();
    txSpy.mockRestore();
  });

  it('should verify signed Telegram WebApp initData and reject tampered or expired payloads', () => {
    const prevToken = process.env.TELEGRAM_BOT_TOKEN;
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_BOT_TOKEN_FOR_INITDATA';

    const authDate = Math.floor(Date.now() / 1000);
    const tgUserJson = JSON.stringify({ id: 987654321, first_name: 'Sardor', last_name: 'Aliyev', username: 'sardor_uz' });
    const pairs = [`auth_date=${authDate}`, `user=${tgUserJson}`].sort();
    const dataCheckString = pairs.join('\n');
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(process.env.TELEGRAM_BOT_TOKEN).digest();
    const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

    const initData = new URLSearchParams({
      auth_date: String(authDate),
      user: tgUserJson,
      hash,
    }).toString();

    const verified = TelegramService.verifyWebAppInitData(initData);
    expect(verified).not.toBeNull();
    expect(verified?.telegramId).toBe('987654321');
    expect(verified?.firstName).toBe('Sardor');
    expect(verified?.username).toBe('sardor_uz');

    // Tampered initData must fail
    const tampered = initData.replace('Sardor', 'Hacker');
    expect(TelegramService.verifyWebAppInitData(tampered)).toBeNull();

    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
  });

  it('should build distinct Telegram main menu keyboards per user role', () => {
    const appUrl = 'https://sweet-candy-ten.vercel.app';
    const adminKb = JSON.stringify(buildRoleMainKeyboard('ADMIN', appUrl));
    const sellerKb = JSON.stringify(buildRoleMainKeyboard('SELLER', appUrl));
    const customerKb = JSON.stringify(buildRoleMainKeyboard('CUSTOMER', appUrl));
    const guestKb = JSON.stringify(buildRoleMainKeyboard('GUEST', appUrl));

    expect(adminKb).toContain('Sotuvchilarni tekshirish');
    expect(adminKb).toContain('Platforma statistikasi');
    expect(sellerKb).toContain('Kelgan buyurtmalar');
    expect(sellerKb).toContain('Sotuvchi Paneli');
    expect(sellerKb).not.toContain('Sotuvchilarni tekshirish');
    expect(customerKb).toContain('Buyurtmalarim');
    expect(customerKb).toContain('Savatcha');
    expect(customerKb).not.toContain('Sotuvchi Paneli');
    expect(guestKb).toContain('Saytni ochish & Login');
  });

  it('should validate telegramWebAppAuthSchema and googleCompleteSellerSchema', () => {
    expect(telegramWebAppAuthSchema.safeParse({ initData: 'auth_date=123&user=abc&hash=def' }).success).toBe(true);
    expect(telegramWebAppAuthSchema.safeParse({ initData: 'short' }).success).toBe(false);

    expect(
      googleCompleteSellerSchema.safeParse({
        pendingToken: 'abc123456789',
        phone: '+998901234567',
        storeName: 'Sweet Cake House',
        description: 'Handmade custom cakes and pastries daily.',
        address: 'Amir Temur 15, Tashkent',
        serviceArea: 'Tashkent city',
      }).success
    ).toBe(true);
  });

  it('should classify Prisma/connection/JWT/internal errors into clear user-facing messages by error type', () => {
    const dbCloseErr = classifyError(
      'Invalid `prisma.user.findFirst()` invocation in /Users/fayzulloh/apps/api/src/services/auth.service.ts:364:34 Server has closed the connection.',
      401,
      'LOGIN_FAILED'
    );
    expect(dbCloseErr.statusCode).toBe(503);
    expect(dbCloseErr.code).toBe('DATABASE_CONNECTION_ERROR');
    expect(dbCloseErr.message).not.toContain('/Users/');
    expect(dbCloseErr.message).toContain('Ma’lumotlar bazasi');

    const dupEmailErr = classifyError({ code: 'P2002', message: 'Unique constraint failed on the fields: (`email`)' });
    expect(dupEmailErr.statusCode).toBe(409);
    expect(dupEmailErr.code).toBe('DUPLICATE_EMAIL');

    const jwtExpErr = classifyError('jwt expired');
    expect(jwtExpErr.statusCode).toBe(401);
    expect(jwtExpErr.code).toBe('TOKEN_EXPIRED');

    const leakErr = classifyError('TypeError: Cannot read properties of undefined\n    at async /var/task/server.js:10:5');
    expect(leakErr.statusCode).toBe(500);
    expect(leakErr.code).toBe('INTERNAL_SERVER_ERROR');
    expect(leakErr.message).not.toContain('/var/task');
  });

  it('should return field-specific Uzbek validation error messages from validate middleware', async () => {
    const middleware = validate({ body: customerRegisterSchema });
    const req: any = { body: { firstName: 'A', lastName: 'B', phone: '123', password: '123', confirmPassword: '123' } };
    const jsonMock = vi.fn();
    const res: any = { status: vi.fn().mockReturnValue({ json: jsonMock }) };
    const next = vi.fn();

    await middleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(422);
    const payload = jsonMock.mock.calls[0][0];
    expect(payload.error.code).toBe('VALIDATION_ERROR');
    expect(payload.error.message).toMatch(/Ism|Telefon|Parol/);
  });
});
