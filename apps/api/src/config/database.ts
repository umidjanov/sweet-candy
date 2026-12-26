import { PrismaClient } from '@prisma/client';
import { resolveDatabaseUrl } from './env';
import { isTransientDatabaseError } from '../utils/error-classifier';

declare global {
  // eslint-disable-next-line no-var
  var __prismaInstance: PrismaClient | undefined;
}

const databaseUrl = resolveDatabaseUrl();
const RETRYABLE_READ_ACTIONS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);

function createPrismaClient(): PrismaClient {
  const client = new PrismaClient({
    ...(databaseUrl ? { datasources: { db: { url: databaseUrl } } } : {}),
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

  // Automatically reconnect & retry read queries once when Neon serverless closes an idle socket
  client.$use(async (params, next) => {
    try {
      return await next(params);
    } catch (err) {
      if (RETRYABLE_READ_ACTIONS.has(params.action) && isTransientDatabaseError(err)) {
        await new Promise((r) => setTimeout(r, 200));
        return await next(params);
      }
      throw err;
    }
  });

  return client;
}

export const prisma = global.__prismaInstance || createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  global.__prismaInstance = prisma;
}
