import 'server-only';
import type { Prisma } from '@/generated/prisma/client';

// Upgrade an authorized read transaction before checking ownership. Starting
// with a write can block the synchronous driver while a peer needs to commit.
export function reserveWriter(tx: Prisma.TransactionClient) {
  if (process.env.DATABASE_PROVIDER === 'postgresql') return;
  return tx.$executeRaw`UPDATE WorkOrder SET revision = revision WHERE 1 = 0`;
}

export function isSqliteBusy(error: Prisma.PrismaClientKnownRequestError) {
  const adapter = error.meta?.driverAdapterError;
  const cause = adapter instanceof Error ? adapter.cause : undefined;
  return (
    cause !== null &&
    typeof cause === 'object' &&
    'originalCode' in cause &&
    (cause.originalCode === 'SQLITE_BUSY' || cause.originalCode === 'SQLITE_BUSY_SNAPSHOT')
  );
}
