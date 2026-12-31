import { AsyncLocalStorage } from 'node:async_hooks';
import { fork } from 'node:child_process';
import { mkdtempDisposableSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '@/generated/prisma/client';
import type { WriterScenario } from '../../scripts/sqlite-test-writer';
import { testProcessEnv } from '../../scripts/test-process-env';

// POSIX file locks belong to the process. A worker thread using node:sqlite
// cannot reliably contend with a separate SQLite library in Prisma's adapter.
export async function withCompetingWriter(
  file: string,
  scenario: WriterScenario,
  operation: () => Promise<unknown>,
) {
  const child = fork('scripts/sqlite-test-writer.ts', [file], {
    execArgv: [],
    env: testProcessEnv(process.cwd()),
    windowsHide: true,
  });
  // Wait for process termination, not the IPC pipe's close event.
  const exit = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', () => reject(Error('SQLite writer exited before taking the lock')));
      child.once('message', (message) => {
        if (message === 'locked') resolve();
        else reject(Error('Unexpected SQLite writer response'));
      });
      child.send(scenario);
    });
    await operation();
  } finally {
    if (child.pid) {
      if (child.connected) child.disconnect();
      await exit;
    }
  }
  if (child.exitCode !== 0) throw Error('SQLite writer failed');
}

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
