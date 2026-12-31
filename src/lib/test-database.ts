import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempDisposableSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '@/generated/prisma/client';

export function testDatabase() {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'workforce-test-'));
  const file = join(temp.path, 'test.db');
  const sqlite = new DatabaseSync(file);
  try {
    for (const name of readdirSync('prisma/migrations').sort()) {
      if (/^\d+_/.test(name))
        sqlite.exec(readFileSync(join('prisma/migrations', name, 'migration.sql'), 'utf8'));
    }
  } finally {
    sqlite.close();
  }
  const db = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
  const connection = new AsyncLocalStorage<PrismaClient>();
  return {
    file,
    // Read this getter in service mocks so only the competing operation uses the peer.
    get db() {
      return connection.getStore() ?? db;
    },
    async onPeer<T>(operation: () => Promise<T>) {
      const peer = new PrismaClient({
        adapter: new PrismaBetterSqlite3({ url: file, fileMustExist: true }),
      });
      try {
        await peer.$connect();
        return await connection.run(peer, operation);
      } finally {
        await peer.$disconnect();
      }
    },
    async close() {
      await db.$disconnect();
      temp.remove();
    },
  };
}
