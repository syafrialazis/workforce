import { pathToFileURL } from 'node:url';
import { inject, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { testDatabase } from './test-database';

type DisposablePostgres = {
  client: string;
  runtime: Record<string, string>;
  evidenceBackup: string;
};

declare module 'vitest' {
  interface ProvidedContext {
    disposablePostgres?: DisposablePostgres;
  }
}

// Only the disposable runner supplies a client and credentials. Never use .env.
export async function openTestPostgres(postgres: DisposablePostgres) {
  const url = pathToFileURL(postgres.client).href;
  const { createDatabaseClient }: typeof import('./database-client') = await import(
    /* @vite-ignore */ url
  );
  vi.stubEnv('DATABASE_URL', undefined);
  for (const [key, value] of Object.entries(postgres.runtime)) vi.stubEnv(key, value);
  return createDatabaseClient(postgres.runtime);
}

type Connections = Pick<ReturnType<typeof testDatabase>, 'db' | 'onPeer'> & { file?: string };

export function testOnProviders(
  title: string,
  run: (db: PrismaClient, connections: Connections) => Promise<void>,
) {
  const postgres = inject('disposablePostgres');
  for (const provider of postgres ? ['sqlite', 'postgresql'] : ['sqlite']) {
    it(
      title + ' on ' + provider,
      async () => {
        let db: PrismaClient | undefined;
        const sqlite = provider === 'sqlite' ? testDatabase() : undefined;
        vi.stubEnv('DATABASE_PROVIDER', provider);
        vi.stubEnv('APP_TIME_ZONE', 'Asia/Jakarta');
        try {
          if (sqlite) {
            vi.stubEnv('DATABASE_URL', 'file:./prisma/test.db');
            db = sqlite.db;
          } else {
            db = await openTestPostgres(postgres!);
          }
          // PostgreSQL uses pooled connections for overlapping interactive transactions.
          await run(db, sqlite ?? { db, onPeer: (operation) => operation() });
        } finally {
          vi.unstubAllEnvs();
          if (sqlite) await sqlite.close();
          else await db?.$disconnect();
        }
      },
      30000,
    );
  }
}
