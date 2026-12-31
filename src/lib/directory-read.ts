import 'server-only';
import { Prisma, type PrismaClient } from '../generated/prisma/client.ts';

// Only pass trusted column expressions. SQLite NOCASE folds ASCII A-Z only.
export function asciiNoCase(column: Prisma.Sql) {
  return process.env.DATABASE_PROVIDER === 'postgresql'
    ? Prisma.sql`lower(${column} COLLATE "C")`
    : Prisma.sql`${column} COLLATE NOCASE`;
}

export function readSnapshot<T>(
  db: PrismaClient,
  read: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: { timeout: number },
) {
  if (process.env.DATABASE_PROVIDER !== 'postgresql') return db.$transaction(read, options);
  // The generated SQLite client only exposes Serializable in its isolation type.
  return db.$transaction(read, {
    ...options,
    isolationLevel: 'RepeatableRead' as Prisma.TransactionIsolationLevel,
  });
}
