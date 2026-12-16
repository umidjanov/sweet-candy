import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';
import apiRouter from './routes';
import { errorHandler } from './middleware/errorHandler';
import { uploadDir } from './middleware/upload';
import { env, getPublicAppUrl, getPublicApiOrigin, isDatabaseConfigured, isVercelRuntime } from './config/env';
import { prisma } from './config/database';
import { ensureAppReady } from './bootstrap';
import { ensureBigIntJsonSerialization } from './utils/response';

const app = express();

// Ensure BigInt values (e.g. Telegram chat IDs) serialize safely everywhere in JSON responses
ensureBigIntJsonSerialization();
app.set('json replacer', (_key: string, value: unknown) =>
  typeof value === 'bigint' ? value.toString() : value
);

// Trust Vercel / reverse-proxy headers so req.protocol & req.get('host') reflect HTTPS
app.set('trust proxy', 1);

// Security middleware (allow embedding inside Telegram WebView / iframe and cross-origin image access)
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    frameguard: false,
    contentSecurityPolicy: false,
  })
);

function isAllowedCorsOrigin(origin?: string): boolean {
  if (!origin) return true; // Same-origin, server-to-server, curl, or mobile WebView without Origin

  const configuredOrigins = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const allowlist = new Set<string>([
    ...configuredOrigins,
    env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, ''),
    env.API_URL.replace(/\/+$/, ''),
    getPublicAppUrl(),
    getPublicApiOrigin(),
    'https://web.telegram.org',
    ...(env.NODE_ENV !== 'production'
      ? ['http://localhost:3000', 'http://localhost:4000', 'http://127.0.0.1:3000', 'http://127.0.0.1:4000']
      : []),
  ]);

  const normalized = origin.replace(/\/+$/, '');
  if (allowlist.has(normalized)) return true;

  // Allow Telegram WebApp & Vercel preview deployments for this project
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.telegram.org')) {
      return true;
    }
    if (env.NODE_ENV !== 'production' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

app.use(
  cors({
    origin: (origin, callback) => {
      if (isAllowedCorsOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Bypass-Tunnel-Reminder',
      'bypass-tunnel-reminder',
    ],
  })
);

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Serve uploaded static files from local disk first, then fall back to PostgreSQL storage (serverless persistence)
app.use('/uploads', express.static(uploadDir));
app.get('/uploads/:filename', async (req, res, next) => {
  try {
    const safeFilename = path.basename(req.params.filename);
    const file = await prisma.uploadedFile.findUnique({
      where: { filename: safeFilename },
    });

    if (!file) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Image not found' } });
    }

    res.setHeader('Content-Type', file.mimeType || 'image/jpeg');
    res.setHeader('Content-Length', String(file.size));
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    return res.status(200).send(Buffer.from(file.data));
  } catch (err) {
    return next(err);
  }
});

async function buildHealthPayload() {
  let dbConnected = false;
  let dbError: string | undefined;

  if (isDatabaseConfigured || !isVercelRuntime) {
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbConnected = true;
    } catch (err: unknown) {
      dbError =
        env.NODE_ENV === 'production'
          ? 'Database unreachable'
          : err instanceof Error
            ? err.message
            : 'Database unreachable';
    }
  } else {
    dbError = 'DATABASE_URL environment variable is not configured in Vercel';
  }

  return {
    status: dbConnected ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    service: 'sweet-candy-api',
    runtime: isVercelRuntime ? 'vercel-serverless' : 'node-server',
    databaseConfigured: isDatabaseConfigured,
    databaseConnected: dbConnected,
    telegramBotConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN || env.TELEGRAM_BOT_TOKEN),
    ...(dbError ? { dbError } : {}),
  };
}

// Root info & health check
app.get('/', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'sweet-candy-api',
    docs: '/api/v1',
    health: '/health',
  });
});

app.get('/health', async (_req, res) => {
  const payload = await buildHealthPayload();
  res.status(payload.databaseConnected ? 200 : 503).json(payload);
});

app.get('/api/v1/health', async (_req, res) => {
  const payload = await buildHealthPayload();
  res.status(payload.databaseConnected ? 200 : 503).json(payload);
});

// Ensure serverless cold-start initialization (admin, categories, cloud Telegram webhook)
app.use('/api/v1', async (req, _res, next) => {
  const host = req.get('x-forwarded-host') || req.get('host');
  const proto = req.get('x-forwarded-proto') || req.protocol;
  const origin =
    host && !host.includes('localhost') && !host.includes('127.0.0.1')
      ? `${proto || 'https'}://${host}`
      : undefined;

  await ensureAppReady(origin);
  next();
});

// Mount v1 REST API
app.use('/api/v1', apiRouter);

// Centralized error handling
app.use(errorHandler);

export default app;
