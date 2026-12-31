import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { testProcessEnv } from './test-process-env.ts';

export async function generateSqliteTestClient() {
  const source = fs.readFileSync('prisma/schema.prisma', 'utf8');
  // Only the known generator may run. Its relative output stays inside this run.
  const header =
    'generator client { provider = "prisma-client" output = "../src/generated/prisma" importFileExtension = "ts" } ' +
    'datasource db { provider = "sqlite" }';
  if (
    !source.replace(/\s+/g, ' ').trimStart().startsWith(header) ||
    source.match(/\bgenerator\s+\w+\s*\{/g)?.length !== 1
  ) {
    throw new Error('Unexpected SQLite test schema generator, output or provider.');
  }

  const run = fs.mkdtempDisposableSync(resolve('.sqlite-test-'));
  try {
    const schema = join(run.path, 'prisma', 'schema.prisma');
    fs.mkdirSync(join(run.path, 'prisma'));
    fs.writeFileSync(schema, source, { flag: 'wx' });
    const result = spawnSync(
      process.execPath,
      [resolve('node_modules/prisma/build/index.js'), 'generate', '--schema', schema],
      {
        cwd: run.path,
        windowsHide: true,
        env: {
          ...testProcessEnv(run.path),
          DATABASE_PROVIDER: 'sqlite',
          DATABASE_URL: 'file:./prisma/test.db',
        },
      },
    );
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(`SQLite test client generation failed (exit ${result.status}).`);

    const clientPath = join(run.path, 'src', 'generated', 'prisma', 'client.ts');
    const { PrismaClient }: typeof import('../src/generated/prisma/client.ts') = await import(
      /* @vite-ignore */ pathToFileURL(clientPath).href
    );
    const probe = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: ':memory:' }) });
    await probe.$disconnect();
    return { clientPath, [Symbol.dispose]: run.remove };
  } catch (error) {
    run.remove();
    throw error;
  }
}
