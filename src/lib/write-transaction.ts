import 'server-only';
import { setTimeout as delay } from 'node:timers/promises';
import { Prisma, type PrismaClient } from '../generated/prisma/client.ts';
import { isSqliteBusy } from './sqlite-write.ts';

// Concurrent writes can share the account, but a role or credential change
// must wait until the protected transaction finishes.
export async function lockAccount(tx: Prisma.TransactionClient, id: string) {
  if (process.env.DATABASE_PROVIDER === 'postgresql')
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR SHARE`;
}

export function isWriteConflict(error: unknown) {
  const postgres = process.env.DATABASE_PROVIDER === 'postgresql';
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2034') return true;
    if (!postgres) return isSqliteBusy(error);
    if (error.code !== 'P2010') return false;
    error = error.meta?.driverAdapterError;
  }
  // Prisma 7.10 can surface the adapter error directly when COMMIT fails.
  if (!postgres || !(error instanceof Error) || error.name !== 'DriverAdapterError') return false;
  const cause = error.cause;
  return (
    cause !== null &&
    typeof cause === 'object' &&
    'kind' in cause &&
    cause.kind === 'TransactionWriteConflict' &&
    'originalCode' in cause &&
    (cause.originalCode === '40001' || cause.originalCode === '40P01')
  );
}

// Each attempt repeats the entire callback, including its authorization checks.
// Keep irreversible effects such as sending mail outside the transaction.
export async function writeTransaction<T>(
  db: PrismaClient,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  const postgres = process.env.DATABASE_PROVIDER === 'postgresql';
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(
        write,
        postgres ? { isolationLevel: 'Serializable' } : undefined,
      );
    } catch (error) {
      if (attempt >= 2 || !isWriteConflict(error)) throw error;
      await delay(25 * (attempt + 1));
    }
  }
}
