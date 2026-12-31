import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { postgresOptions } from '../src/lib/env.ts';

export function postgresUrl(options: ReturnType<typeof postgresOptions>) {
  const { host, port, user, password, database, ssl } = options;
  const address = host.includes(':') ? `[${host}]` : host;
  const credentials = `${encodeURIComponent(user)}:${encodeURIComponent(password)}`;
  const tls = ssl ? 'sslmode=require&sslaccept=strict' : 'sslmode=disable';
  return `postgresql://${credentials}@${address}:${port}/${database}?schema=workforce&${tls}`;
}

// Keep models identical. The nested schema needs one extra parent in the client output path.
export function preparePostgresSchema(directory: string) {
  const source = readFileSync(join(directory, 'schema.prisma'), 'utf8');
  const provider = /^(\s*provider\s*=\s*)"sqlite"(?=\s*$)/gm;
  const output = /^(\s*output\s*=\s*)"\.\.\/src\/generated\/prisma"(?=\s*$)/gm;
  if (source.match(provider)?.length !== 1 || source.match(output)?.length !== 1)
    throw new Error('Unexpected Prisma schema. Check the SQLite datasource and client output.');
  const header = '// Generated from prisma/schema.prisma. Do not edit.\n';
  const derived =
    header +
    source.replace(provider, '$1"postgresql"').replace(output, '$1"../../src/generated/prisma"');
  const folder = join(directory, 'postgresql');
  const target = join(folder, 'schema.prisma');
  mkdirSync(folder, { recursive: true });
  if (existsSync(target)) {
    const current = readFileSync(target, 'utf8');
    if (current === derived) return;
    if (!current.startsWith(header)) throw new Error('Unexpected PostgreSQL schema file.');
  }
  writeFileSync(target, derived);
}
