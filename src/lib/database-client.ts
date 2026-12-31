import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.ts';
import { databaseUrl, parseEnv, postgresOptions } from './env.ts';

// Shared by the Node.js server and the standalone administrator CLI.
export function createDatabaseClient(input: unknown) {
  const env = parseEnv(input);
  const adapter =
    env.DATABASE_PROVIDER === 'postgresql'
      ? new PrismaPg(postgresOptions(env), { schema: 'workforce' })
      : new PrismaBetterSqlite3({ url: databaseUrl(env), fileMustExist: true });
  return new PrismaClient({ adapter });
}
