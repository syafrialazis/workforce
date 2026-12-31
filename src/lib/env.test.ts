import { expect, it } from 'vitest';
import { databaseUrl, isAbsoluteDatabaseUrl, parseEnv } from '@/lib/env';
import { linkSync, mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const postgres = {
  DATABASE_PROVIDER: 'postgresql',
  DATABASE_NAME: 'workforce',
  DATABASE_HOST: 'localhost',
  DATABASE_USERNAME: 'workforce_app',
  DATABASE_PASSWORD: '  test:@/?#%$+ \\  ',
};

it('accepts explicit SQLite and rejects PostgreSQL fields even on legacy SQLite', () => {
  const DATABASE_URL = 'file:./prisma/dev.db';
  expect(databaseUrl({ DATABASE_PROVIDER: 'sqlite', DATABASE_URL })).toBe(DATABASE_URL);
  for (const DATABASE_PROVIDER of ['sqlite', undefined]) {
    for (const key of [
      'DATABASE_NAME',
      'DATABASE_HOST',
      'DATABASE_PORT',
      'DATABASE_USERNAME',
      'DATABASE_PASSWORD',
    ])
      expect(() => parseEnv({ DATABASE_PROVIDER, DATABASE_URL, [key]: '' })).toThrow();
  }
  for (const DATABASE_PROVIDER of ['', 'postgres', 'unknown'])
    expect(() => parseEnv({ DATABASE_PROVIDER, DATABASE_URL })).toThrow();
});

it('rejects invalid ports and keeps port settings out of SQLite', () => {
  for (const DATABASE_PORT of ['', ' ', ' 5432', '0', '-1', '1.5', '1e3', '0x10', 'abc', '65536']) {
    expect(() => parseEnv({ ...postgres, DATABASE_PORT })).toThrow();
  }
  expect(() => parseEnv({ DATABASE_URL: 'file:./prisma/dev.db', DATABASE_PORT: '5432' })).toThrow();
});

it('preserves PostgreSQL credentials and validates evidence without opening a database', () => {
  const EVIDENCE_ROOT = path.resolve('../private-evidence');
  for (const DATABASE_HOST of ['localhost', 'db.example.org', '127.0.0.1', '::1']) {
    const input = { ...postgres, DATABASE_HOST, EVIDENCE_ROOT };
    expect(parseEnv({ ...input, OTHER: 'ignored' })).toEqual(input);
  }
  expect(() => parseEnv({ ...postgres, EVIDENCE_ROOT: 'public' })).toThrow();
  expect(() => databaseUrl(postgres)).toThrow('SQLite only');
});

it('rejects incomplete, mixed and malformed PostgreSQL settings without echoing credentials', () => {
  for (const key of Object.keys(postgres)) {
    for (const value of ['', undefined])
      expect(() => parseEnv({ ...postgres, [key]: value })).toThrow();
  }
  for (const invalid of [
    { DATABASE_URL: 'file:./prisma/dev.db' },
    { DATABASE_URL: '' },
    { DATABASE_PASSWORD: 'private-test-value\0' },
    { DATABASE_USERNAME: 'user@host' },
    { DATABASE_NAME: 'db?schema=public' },
    { DATABASE_NAME: 'x'.repeat(64) },
    ...['host:5432', 'https://host', 'user@host', 'a..b', '999.0.0.1', '/tmp', ' '].map(
      (DATABASE_HOST) => ({ DATABASE_HOST }),
    ),
  ]) {
    const input = { ...postgres, ...invalid };
    expect(() => parseEnv(input)).toThrow();
    expect(() => parseEnv(input)).not.toThrow(/private-test-value|test:@/);
  }
});

it('accepts a separate evidence directory and rejects relative, root and application paths', () => {
  const DATABASE_URL = 'file:./prisma/dev.db';
  const EVIDENCE_ROOT = path.resolve('../private-evidence');
  expect(parseEnv({ DATABASE_URL, EVIDENCE_ROOT }).EVIDENCE_ROOT).toBe(EVIDENCE_ROOT);
  if (process.platform === 'win32')
    expect(parseEnv({ DATABASE_URL, EVIDENCE_ROOT: '//nas/share/evidence' }).EVIDENCE_ROOT).toBe(
      '//nas/share/evidence',
    );
  for (const value of [
    '',
    'relative',
    path.parse(process.cwd()).root,
    process.cwd(),
    path.resolve('public/evidence'),
    path.resolve('prisma'),
  ]) {
    expect(() => parseEnv({ DATABASE_URL, EVIDENCE_ROOT: value })).toThrow();
  }
});
it('accepts a local database and omits unrelated keys', () => {
  const DATABASE_URL = 'file:./prisma/dev.db';
  expect(parseEnv({ DATABASE_URL, OTHER: 'private' })).toEqual({ DATABASE_URL });
  expect(databaseUrl({ DATABASE_URL })).toBe(DATABASE_URL);
});

it('accepts native absolute paths with literal spaces and rejects ambiguous paths', () => {
  const windows = 'file:D:/WFM Data/data-1.db';
  const linux = 'file:/var/lib/WFM Data/data_1.db';
  expect(isAbsoluteDatabaseUrl(windows, true)).toBe(true);
  expect(isAbsoluteDatabaseUrl(linux, false)).toBe(true);
  expect(isAbsoluteDatabaseUrl(windows, false)).toBe(false);
  expect(isAbsoluteDatabaseUrl(linux, true)).toBe(false);
  for (const prefix of ['file:C:/', 'file:/']) {
    for (const suffix of [
      'data//file.db',
      '../file.db',
      './file.db',
      'data/../file.db',
      'data%20files/name.db',
      'data/file.db?mode=ro',
      'data/file.db#fragment',
      'data/other:stream.db',
      'data/name.sqlite',
      'data/\0file.db',
      'data/file.db/',
      'data\\file.db',
    ])
      expect(isAbsoluteDatabaseUrl(prefix + suffix, prefix.includes('C:'))).toBe(false);
  }
  for (const url of [
    'file:C:test.db',
    'file:C:/NUL.db',
    'file:D:/COM1/test.db',
    'file:D:/data. /test.db',
  ])
    expect(isAbsoluteDatabaseUrl(url, true)).toBe(false);
  for (const url of [
    'file://host/share/data.db',
    'file:///data.db',
    'file://?/D:/data.db',
    'file:../data.db',
  ])
    expect(() => databaseUrl({ DATABASE_URL: url })).toThrow();
});

it('rejects application directories, missing parents, directories as files and linked files', () => {
  using dir = mkdtempDisposableSync(path.join(tmpdir(), 'wfm-private-'));
  const url = (file: string) => ({ DATABASE_URL: 'file:' + file.replaceAll('\\', '/') });
  const target = path.join(dir.path, 'local.db');
  expect(databaseUrl(url(target))).toBe(url(target).DATABASE_URL);
  for (const name of ['public', 'prisma', 'src'])
    expect(() => databaseUrl(url(path.resolve(name, 'local.db')))).toThrow();
  expect(() => databaseUrl(url(path.join(dir.path, 'missing', 'data.db')))).toThrow('DATABASE_URL');
  const folder = path.join(dir.path, 'folder.db');
  mkdirSync(folder);
  expect(() => databaseUrl(url(folder))).toThrow('DATABASE_URL');
  writeFileSync(target, '');
  linkSync(target, path.join(dir.path, 'alias.db'));
  expect(() => databaseUrl(url(target))).toThrow('DATABASE_URL');
});
it.each([
  undefined,
  '',
  ' ',
  'file:',
  'file:./prisma/../dev.db',
  'https://example.com',
  'file:./prisma/dev.db?mode=ro',
])('rejects invalid URL %s', (DATABASE_URL) => {
  expect(() => parseEnv({ DATABASE_URL })).toThrow();
});
