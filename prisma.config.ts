import 'dotenv/config';
import { defineConfig } from 'prisma/config';
import { databaseUrl, parseEnv, postgresOptions } from './src/lib/env';
import { postgresUrl, preparePostgresSchema } from './scripts/prisma-postgresql';

const env = parseEnv(process.env);
const postgres = env.DATABASE_PROVIDER === 'postgresql';
if (postgres) preparePostgresSchema('prisma');
const directory = postgres ? 'prisma/postgresql' : 'prisma';
export default defineConfig({
  schema: `${directory}/schema.prisma`,
  migrations: { path: `${directory}/migrations` },
  datasource: { url: postgres ? postgresUrl(postgresOptions(env)) : databaseUrl(env) },
});
