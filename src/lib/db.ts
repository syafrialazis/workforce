import 'server-only';
import type { PrismaClient } from '@/generated/prisma/client';
import { createDatabaseClient } from '@/lib/database-client';

const cache = globalThis as typeof globalThis & { prisma?: PrismaClient };
export const db = cache.prisma ?? createDatabaseClient(process.env);
if (process.env.NODE_ENV !== 'production') cache.prisma = db;
