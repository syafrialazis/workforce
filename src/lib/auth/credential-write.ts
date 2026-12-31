import { Prisma, type PrismaClient } from '../../generated/prisma/client.ts';

// PostgreSQL can evaluate an UPDATE predicate before waiting for the row.
// Take the lock first so the next statement's clock includes that wait.
export function credentialWrite<T>(
  db: PrismaClient,
  id: string,
  write: (tx: Prisma.TransactionClient, postgres: boolean, now: Prisma.Sql) => Promise<T>,
) {
  return db.$transaction(async (tx) => {
    const postgres = process.env.DATABASE_PROVIDER === 'postgresql';
    if (postgres) await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`;
    const now = postgres
      ? Prisma.sql`statement_timestamp() AT TIME ZONE 'UTC'`
      : Prisma.sql`strftime('%Y-%m-%dT%H:%M:%f+00:00','now')`;
    return write(tx, postgres, now);
  });
}
