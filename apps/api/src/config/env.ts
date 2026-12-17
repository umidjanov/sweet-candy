import crypto from 'crypto';
import dotenv from 'dotenv';
import path from 'path';
import { z } from 'zod';

// Load .env from project root or apps/api (ignored cleanly in serverless when absent)
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../api/.env') });

export function resolveDatabaseUrl(): string | undefined {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    process.env.POSTGRES_URL ||
    process.env.STORAGE_PRISMA_URL ||
    process.env.STORAGE_DATABASE_URL ||
    process.env.STORAGE_POSTGRES_URL ||
    process.env.NEON_DATABASE_URL ||
    process.env.DATABASE_POSTGRES_URL ||
    undefined
  );
}

const resolvedDbUrl = resolveDatabaseUrl();
if (resolvedDbUrl && !process.env.DATABASE_URL) {
  process.env.DATABASE_URL = resolvedDbUrl;
}

function resolveVercelOrigin(): string | undefined {
  const prodHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (prodHost) return `https://${prodHost.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  if (process.env.VERCEL === '1') return 'https://sweet-candy-ten.vercel.app';
  const previewHost = process.env.VERCEL_URL;
  if (previewHost) return `https://${previewHost.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  return undefined;
}

const vercelOrigin = resolveVercelOrigin();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.string().default('4000').transform(Number),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  API_URL: z.string().default(vercelOrigin || 'http://localhost:4000'),
  NEXT_PUBLIC_APP_URL: z.string().default(vercelOrigin || 'http://localhost:3000'),
  ALLOWED_ORIGINS: z.string().optional(),
  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 chars'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 chars'),
  JWT_ACCESS_EXPIRATION: z.string().default('4h'),
  JWT_REFRESH_EXPIRATION: z.string().default('7d'),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_INITIAL_PASSWORD: z.string().min(8).optional(),
  ADMIN_PHONE: z.string().optional(),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_BOT_USERNAME: z.string().optional().default('sweet_candy_uz_bot'),
  TELEGRAM_WEBHOOK_SECRET: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  UPLOAD_DIR: z.string().default('./uploads'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = JSON.stringify(parsed.error.flatten().fieldErrors);
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`Invalid production environment configuration: ${details}`);
  }
  console.warn('⚠️ Environment configuration fallback active (dev/test only):', details);
}

export const isDatabaseConfigured = Boolean(resolveDatabaseUrl());
export const isVercelRuntime = process.env.VERCEL === '1';

// Ephemeral per-process secrets used strictly when env vars are absent in dev/test
const devEphemeralAccessSecret = crypto.randomBytes(32).toString('hex');
const devEphemeralRefreshSecret = crypto.randomBytes(32).toString('hex');

export const env = parsed.success
  ? parsed.data
  : {
      NODE_ENV: (process.env.NODE_ENV as 'development' | 'production' | 'test') || 'development',
      PORT: Number(process.env.PORT || 4000),
      DATABASE_URL: process.env.DATABASE_URL || 'postgresql://localhost:5432/sweetmarket_db?schema=public',
      API_URL: process.env.API_URL || vercelOrigin || 'http://localhost:4000',
      NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || vercelOrigin || 'http://localhost:3000',
      ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
      JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET || devEphemeralAccessSecret,
      JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || devEphemeralRefreshSecret,
      JWT_ACCESS_EXPIRATION: process.env.JWT_ACCESS_EXPIRATION || '4h',
      JWT_REFRESH_EXPIRATION: process.env.JWT_REFRESH_EXPIRATION || '7d',
      ADMIN_EMAIL: process.env.ADMIN_EMAIL,
      ADMIN_INITIAL_PASSWORD: process.env.ADMIN_INITIAL_PASSWORD,
      ADMIN_PHONE: process.env.ADMIN_PHONE,
      TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || '',
      TELEGRAM_BOT_USERNAME: process.env.TELEGRAM_BOT_USERNAME || 'sweet_candy_uz_bot',
      TELEGRAM_WEBHOOK_SECRET: process.env.TELEGRAM_WEBHOOK_SECRET,
      GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
      GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || '',
      UPLOAD_DIR: process.env.UPLOAD_DIR || './uploads',
    };

/**
 * Parses duration strings like "4h", "7d", "15m", "30s" into milliseconds.
 */
export function parseDurationToMs(duration: string, fallbackMs: number): number {
  const match = /^(\d+)\s*([smhd])$/i.exec(duration.trim());
  if (!match) return fallbackMs;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers: Record<string, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return value * (multipliers[unit] || 1000);
}

function resolveValidPublicHttpsOrigin(raw?: string): string | undefined {
  const value = (raw || '').trim();
  if (!value) return undefined;
  try {
    const parsed = new URL(value);
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.includes('.') &&
      !parsed.hostname.endsWith('.local') &&
      !parsed.hostname.includes('trycloudflare.com') &&
      !parsed.hostname.includes('loca.lt')
    ) {
      return parsed.origin;
    }
  } catch {
    // Ignore malformed or truncated URLs such as "https://sweet-ca"
  }
  return undefined;
}

/**
 * Resolves the canonical public HTTPS app URL for Telegram Web App buttons & deep links.
 */
export function getPublicAppUrl(): string {
  const configured = resolveValidPublicHttpsOrigin(process.env.NEXT_PUBLIC_APP_URL || env.NEXT_PUBLIC_APP_URL);
  return configured || vercelOrigin || 'https://sweet-candy-ten.vercel.app';
}

/**
 * Resolves the canonical public HTTPS API origin when deployed to the cloud.
 */
export function getPublicApiOrigin(): string {
  const configured = resolveValidPublicHttpsOrigin(process.env.API_URL || env.API_URL);
  return configured || vercelOrigin || 'https://sweet-candy-ten.vercel.app';
}

export function getGoogleOAuthConfig(): { clientId: string; clientSecret: string; enabled: boolean } {
  const clientId = (process.env.GOOGLE_CLIENT_ID || process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || env.GOOGLE_CLIENT_SECRET || '').trim();
  return {
    clientId,
    clientSecret,
    enabled: Boolean(clientId && clientSecret),
  };
}
