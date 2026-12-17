import { Request, Response, NextFunction } from 'express';
import { AuthService } from '../services/auth.service';
import { sendSuccess, sendError } from '../utils/response';
import { prisma } from '../config/database';
import { env, getGoogleOAuthConfig, getPublicApiOrigin, getPublicAppUrl, parseDurationToMs } from '../config/env';
import { TelegramService } from '../integrations/telegram/telegram.service';

export class AuthController {
  static async registerCustomer(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await AuthService.registerCustomer(req.body);
      return sendSuccess(res, result, 'Customer registered successfully', 201);
    } catch (err: any) {
      return sendError(res, err.message, 400, 'REGISTRATION_FAILED');
    }
  }

  static async registerSeller(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await AuthService.registerSeller(req.body);
      return sendSuccess(res, result, 'Seller registered successfully. Store submitted for approval.', 201);
    } catch (err: any) {
      return sendError(res, err.message, 400, 'SELLER_REGISTRATION_FAILED');
    }
  }

  static async login(req: Request, res: Response, next: NextFunction) {
    try {
      const identifier = req.body.phone || req.body.email || req.body.identifier;
      const { password, telegramInitData } = req.body;
      const result = await AuthService.login(identifier, password, telegramInitData);

      // Set HttpOnly refresh token cookie aligned with JWT_REFRESH_EXPIRATION
      const refreshMaxAgeMs = parseDurationToMs(env.JWT_REFRESH_EXPIRATION, 7 * 24 * 60 * 60 * 1000);
      res.cookie('refreshToken', result.refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: refreshMaxAgeMs,
      });

      return sendSuccess(res, result, 'Logged in successfully');
    } catch (err: any) {
      return sendError(res, err.message, 401, 'LOGIN_FAILED');
    }
  }

  static async refresh(req: Request, res: Response, next: NextFunction) {
    try {
      const refreshToken = req.cookies?.refreshToken || req.body?.refreshToken;
      if (!refreshToken) {
        return sendError(res, 'Refresh token required', 401, 'MISSING_REFRESH_TOKEN');
      }

      const result = await AuthService.rotateRefreshToken(refreshToken);

      const refreshMaxAgeMs = parseDurationToMs(env.JWT_REFRESH_EXPIRATION, 7 * 24 * 60 * 60 * 1000);
      res.cookie('refreshToken', result.refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: refreshMaxAgeMs,
      });

      return sendSuccess(res, result, 'Token refreshed');
    } catch (err: any) {
      return sendError(res, err.message, 401, 'REFRESH_FAILED');
    }
  }

  static async logout(req: Request, res: Response, next: NextFunction) {
    try {
      const refreshToken = req.cookies?.refreshToken || req.body?.refreshToken;
      if (refreshToken) {
        await AuthService.logout(refreshToken);
      }
      res.clearCookie('refreshToken');
      return sendSuccess(res, null, 'Logged out successfully');
    } catch (err: any) {
      next(err);
    }
  }

  static async me(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) {
        return sendError(res, 'Unauthenticated', 401, 'UNAUTHORIZED');
      }

      const user = await prisma.user.findUnique({
        where: { id: req.user.userId },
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
          sellerProfile: true,
          customerProfile: true,
        },
      });

      if (!user) {
        return sendError(res, 'User not found', 404, 'USER_NOT_FOUND');
      }

      const { telegramChatId, ...safeUser } = user;
      return sendSuccess(res, {
        ...safeUser,
        telegramConnected: Boolean(telegramChatId),
      });
    } catch (err) {
      next(err);
    }
  }

  static async updateMe(req: Request, res: Response) {
    try {
      if (!req.user) {
        return sendError(res, 'Unauthenticated', 401, 'UNAUTHORIZED');
      }
      const updated = await AuthService.updateProfile(req.user.userId, req.body);
      return sendSuccess(res, updated, 'Profile updated successfully');
    } catch (err: any) {
      return sendError(res, err.message || 'Profile update failed', 400, 'PROFILE_UPDATE_FAILED');
    }
  }

  static async changePassword(req: Request, res: Response, next: NextFunction) {
    try {
      if (!req.user) {
        return sendError(res, 'Unauthenticated', 401, 'UNAUTHORIZED');
      }

      const { currentPassword, newPassword } = req.body;
      await AuthService.changePassword(req.user.userId, currentPassword, newPassword);

      return sendSuccess(res, null, 'Password changed successfully');
    } catch (err: any) {
      return sendError(res, err.message, 400, 'PASSWORD_CHANGE_FAILED');
    }
  }

  static async checkEmail(req: Request, res: Response, next: NextFunction) {
    try {
      const email = typeof req.query.email === 'string' ? req.query.email : '';
      const result = await AuthService.checkEmail(email);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }

  static async forgotPassword(req: Request, res: Response) {
    try {
      const result = await AuthService.requestPasswordReset(req.body.identifier);
      const message = result.sent
        ? 'Tasdiqlash kodi Telegram botingizga yuborildi.'
        : 'Telegram ulanmagan yoki hisob topilmadi.';
      return sendSuccess(res, result, message);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to process password reset request';
      return sendError(res, message, 400, 'FORGOT_PASSWORD_FAILED');
    }
  }

  static async resetPassword(req: Request, res: Response) {
    try {
      const { identifier, code, newPassword } = req.body;
      await AuthService.resetPasswordWithCode(identifier, code, newPassword, req.ip);
      return sendSuccess(res, null, 'Parolingiz muvaffaqiyatli yangilandi');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to reset password';
      return sendError(res, message, 400, 'RESET_PASSWORD_FAILED');
    }
  }

  private static setRefreshCookie(res: Response, refreshToken: string) {
    const refreshMaxAgeMs = parseDurationToMs(env.JWT_REFRESH_EXPIRATION, 7 * 24 * 60 * 60 * 1000);
    res.cookie('refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: refreshMaxAgeMs,
    });
  }

  private static resolveRequestApiOrigin(req: Request): string {
    const host = req.get('x-forwarded-host') || req.get('host');
    const proto = req.get('x-forwarded-proto') || req.protocol;
    if (host && !host.includes('localhost') && !host.includes('127.0.0.1')) {
      return `${proto || 'https'}://${host}`;
    }
    if (host) {
      return `${proto || 'http'}://${host}`;
    }
    return getPublicApiOrigin();
  }

  private static resolveRequestAppUrl(req: Request): string {
    const publicAppUrl = getPublicAppUrl();
    const candidates: string[] = [];

    if (typeof req.query.appOrigin === 'string' && req.query.appOrigin) {
      candidates.push(req.query.appOrigin);
    }
    const originHeader = req.get('origin');
    if (originHeader) candidates.push(originHeader);
    const refererHeader = req.get('referer');
    if (refererHeader) candidates.push(refererHeader);

    const allowedConfigured = new Set<string>([
      publicAppUrl,
      env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, ''),
      ...(env.ALLOWED_ORIGINS || '')
        .split(',')
        .map((o) => o.trim().replace(/\/+$/, ''))
        .filter(Boolean),
    ]);

    for (const raw of candidates) {
      try {
        const parsed = new URL(raw);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
        if (allowedConfigured.has(parsed.origin)) {
          return parsed.origin;
        }
        if (
          env.NODE_ENV !== 'production' &&
          (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
        ) {
          return parsed.origin;
        }
      } catch {
        // Ignore malformed origin/referer values
      }
    }

    const apiOrigin = AuthController.resolveRequestApiOrigin(req);
    if (env.NODE_ENV !== 'production' && (apiOrigin.includes('localhost') || apiOrigin.includes('127.0.0.1'))) {
      return 'http://localhost:3000';
    }
    return publicAppUrl;
  }

  static async telegramWebAppAuth(req: Request, res: Response) {
    try {
      const result = await AuthService.authenticateTelegramWebApp(req.body);
      if ('refreshToken' in result && result.refreshToken) {
        AuthController.setRefreshCookie(res, result.refreshToken);
      }
      return sendSuccess(res, result);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Telegram authentication failed';
      return sendError(res, message, 400, 'TELEGRAM_AUTH_FAILED');
    }
  }

  static async googleConfig(_req: Request, res: Response) {
    const cfg = getGoogleOAuthConfig();
    return sendSuccess(res, {
      enabled: cfg.enabled,
      clientId: cfg.enabled ? cfg.clientId : null,
      botUrl: TelegramService.getBotUrl(),
    });
  }

  static async googlePrepareWebApp(req: Request, res: Response) {
    try {
      const origin = AuthController.resolveRequestApiOrigin(req);
      const appUrl = AuthController.resolveRequestAppUrl(req);
      const data = await AuthService.prepareGoogleOAuthUrl({
        mode: req.body.mode || 'login',
        redirect: req.body.redirect,
        telegramInitData: req.body.telegramInitData,
        origin,
        appUrl,
      });
      return sendSuccess(res, data);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Google OAuth is not configured';
      return sendError(res, message, 400, 'GOOGLE_AUTH_UNAVAILABLE');
    }
  }

  static async googleStart(req: Request, res: Response) {
    const appUrl = AuthController.resolveRequestAppUrl(req);
    try {
      const modeRaw = String(req.query.mode || 'login');
      const mode: 'login' | 'customer' | 'seller' =
        modeRaw === 'seller' ? 'seller' : modeRaw === 'customer' ? 'customer' : 'login';
      const redirect = typeof req.query.redirect === 'string' ? req.query.redirect : '/';
      const origin = AuthController.resolveRequestApiOrigin(req);
      const { authUrl } = await AuthService.prepareGoogleOAuthUrl({
        mode,
        redirect,
        origin,
        appUrl,
      });
      return res.redirect(authUrl);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google OAuth error';
      return res.redirect(`${appUrl}/login?error=${encodeURIComponent(msg)}`);
    }
  }

  static async googleCallback(req: Request, res: Response) {
    const appUrl = AuthController.resolveRequestAppUrl(req);
    try {
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      if (!code || !state) {
        return res.redirect(`${appUrl}/login?error=${encodeURIComponent('Google avtorizatsiyasi bekor qilindi.')}`);
      }
      const origin = AuthController.resolveRequestApiOrigin(req);
      const { redirectUrl } = await AuthService.handleGoogleOAuthCallback({ code, state, origin, appUrl });
      return res.redirect(redirectUrl);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google callback error';
      return res.redirect(`${appUrl}/login?error=${encodeURIComponent(msg)}`);
    }
  }

  static async googleExchange(req: Request, res: Response) {
    try {
      const result = await AuthService.exchangeGoogleCode(req.body.code, req.body.telegramInitData);
      AuthController.setRefreshCookie(res, result.refreshToken);
      return sendSuccess(res, result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google code exchange failed';
      return sendError(res, msg, 400, 'GOOGLE_EXCHANGE_FAILED');
    }
  }

  static async googlePending(req: Request, res: Response) {
    try {
      const pendingToken = typeof req.query.token === 'string' ? req.query.token : '';
      const result = await AuthService.getGooglePendingProfile(pendingToken);
      return sendSuccess(res, result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Invalid pending token';
      return sendError(res, msg, 400, 'GOOGLE_PENDING_INVALID');
    }
  }

  static async googleCompleteSeller(req: Request, res: Response) {
    try {
      const result = await AuthService.completeGoogleSellerRegistration(req.body);
      AuthController.setRefreshCookie(res, result.refreshToken);
      return sendSuccess(res, result, 'Seller registered via Google', 201);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to complete Google seller registration';
      return sendError(res, msg, 400, 'GOOGLE_SELLER_FAILED');
    }
  }

  static async googleIdToken(req: Request, res: Response) {
    try {
      const result = await AuthService.authenticateWithGoogleIdToken(req.body);
      if ('refreshToken' in result && result.refreshToken) {
        AuthController.setRefreshCookie(res, result.refreshToken);
      }
      return sendSuccess(res, result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google authentication failed';
      return sendError(res, msg, 400, 'GOOGLE_TOKEN_FAILED');
    }
  }
}

