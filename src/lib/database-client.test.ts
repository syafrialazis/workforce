import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { postgresUrl, preparePostgresSchema } from '../../scripts/prisma-postgresql';
import { createDatabaseClient } from './database-client';
import { parseEnv, postgresOptions } from './env';

const postgres = {
  DATABASE_PROVIDER: 'postgresql',
  DATABASE_HOST: 'localhost',
  DATABASE_NAME: 'workforce',
  DATABASE_USERNAME: 'workforce_app',
  DATABASE_PASSWORD: ' a:@#%/?+ü$&= ',
} as const;

it('keeps driver credentials literal and round-trips CLI credentials with IPv6', () => {
  const options = postgresOptions({ ...postgres, DATABASE_HOST: '::1' });
  expect(options.password).toBe(postgres.DATABASE_PASSWORD);
  const url = new URL(postgresUrl(options));
  expect(url.host).toBe('[::1]:5432');
  expect(url.username).toBe('workforce_app');
  expect(decodeURIComponent(url.password)).toBe(postgres.DATABASE_PASSWORD);
  expect(url.pathname).toBe('/workforce');
  expect(url.searchParams.get('schema')).toBe('workforce');
  expect(url.searchParams.get('sslmode')).toBe('disable');
});

it('uses the same PostgreSQL port for the driver and Prisma CLI', () => {
  for (const port of [1, 6543, 65535]) {
    const env = parseEnv({ ...postgres, DATABASE_PORT: String(port) });
    if (env.DATABASE_PROVIDER !== 'postgresql') throw new Error('Expected PostgreSQL');
    const options = postgresOptions(env);
    expect(options.port).toBe(port);
    expect(new URL(postgresUrl(options)).port).toBe(String(port));
  }
});

it('requires certificate verification outside loopback for the CLI and adapter', () => {
  for (const DATABASE_HOST of ['db.example.org', 'localhost.example.org', '192.0.2.1']) {
    const options = postgresOptions({ ...postgres, DATABASE_HOST });
    expect(options.ssl).toEqual({ rejectUnauthorized: true });
    const url = new URL(postgresUrl(options));
    expect(url.searchParams.get('sslmode')).toBe('require');
    expect(url.searchParams.get('sslaccept')).toBe('strict');
  }
});

it('rejects an adapter that does not match the SQLite test build before connecting', () => {
  expect(() => createDatabaseClient(postgres)).toThrow(/not compatible with the provider/);
});

it('derives the PostgreSQL client from the same models and rejects unexpected schema changes', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'wfm-schema-'));
  const source = readFileSync('prisma/schema.prisma', 'utf8');
  const schema = join(dir.path, 'schema.prisma');
  const target = join(dir.path, 'postgresql', 'schema.prisma');
  writeFileSync(schema, source);
  preparePostgresSchema(dir.path);
  const derived = readFileSync(target, 'utf8');
  expect(derived).toContain('provider = "postgresql"');
  expect(derived).toContain('"../../src/generated/prisma"');
  expect(derived.slice(derived.indexOf('enum Role'))).toBe(
    source.slice(source.indexOf('enum Role')),
  );
  writeFileSync(schema, source.replace('"sqlite"', '"other"'));
  expect(() => preparePostgresSchema(dir.path)).toThrow('Unexpected Prisma schema');
  expect(readFileSync(target, 'utf8')).toBe(derived);
});

it('preserves an existing hand-written PostgreSQL schema', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'wfm-schema-'));
  mkdirSync(join(dir.path, 'postgresql'));
  writeFileSync(join(dir.path, 'schema.prisma'), readFileSync('prisma/schema.prisma'));
  const target = join(dir.path, 'postgresql', 'schema.prisma');
  writeFileSync(target, 'custom');
  expect(() => preparePostgresSchema(dir.path)).toThrow('Unexpected PostgreSQL schema');
  expect(readFileSync(target, 'utf8')).toBe('custom');
});
