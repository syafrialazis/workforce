import { execFileSync } from 'node:child_process';
import { mkdtempDisposableSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '@/generated/prisma/client';
import { databaseUrl } from '@/lib/env';
import { testProcessEnv } from '../../scripts/test-process-env';

it('opens the same private SQLite file through Prisma CLI, the adapter and native SQLite', async () => {
  using dir = mkdtempDisposableSync(path.join(tmpdir(), 'wfm database '));
  const file = path.join(dir.path, 'probe.db');
  const DATABASE_URL = 'file:' + file.replaceAll('\\', '/');
  const url = databaseUrl({ DATABASE_URL });
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url, fileMustExist: true }) });
  try {
    await expect(db.$connect()).rejects.toThrow();
    expect(readdirSync(dir.path)).toEqual([]);
    execFileSync(
      process.execPath,
      ['node_modules/prisma/build/index.js', 'db', 'execute', '--stdin'],
      {
        env: {
          ...testProcessEnv(dir.path),
          DATABASE_PROVIDER: 'sqlite',
          DATABASE_URL,
          EVIDENCE_ROOT: dir.path,
        },
        input: "CREATE TABLE PathProbe (value TEXT); INSERT INTO PathProbe VALUES ('cli');",
        stdio: 'pipe',
      },
    );
    expect(await db.$queryRaw`SELECT value FROM PathProbe`).toEqual([{ value: 'cli' }]);
    await db.$executeRaw`UPDATE PathProbe SET value = 'adapter'`;
  } finally {
    await db.$disconnect();
  }
  const native = new DatabaseSync(file, { readOnly: true });
  try {
    expect(native.prepare('SELECT value FROM PathProbe').get()).toEqual({ value: 'adapter' });
  } finally {
    native.close();
  }
}, 15000);
