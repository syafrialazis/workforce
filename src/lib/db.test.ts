import { existsSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '@/generated/prisma/client';
import { PrismaClient as RelativeClient } from '../generated/prisma/client.ts';

it('starts regression tests without a persistent database or evidence target', () => {
  expect(process.env.DATABASE_PROVIDER).toBe('sqlite');
  expect(process.env.DOTENV_CONFIG_PATH).toBeTruthy();
  expect(existsSync(process.env.DOTENV_CONFIG_PATH!)).toBe(false);
  const inherited = Object.keys(process.env).filter(
    (key) =>
      key !== 'DATABASE_PROVIDER' &&
      /^(DATABASE_|PG|EVIDENCE_ROOT|NEXTAUTH_|LOGIN_THROTTLE_SECRET|SMTP_)/i.test(key),
  );
  expect(inherited).toEqual([]);
});

it('resolves aliased and relative imports to one regression client', () => {
  expect(RelativeClient).toBe(PrismaClient);
});

it('queries SQLite without touching any local file', async () => {
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: ':memory:' }) });
  try {
    const rows = await db.$queryRaw<{ result: number | bigint }[]>`SELECT 1 AS result`;
    expect(Number(rows[0]?.result)).toBe(1);
  } finally {
    await db.$disconnect();
  }
});
