import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { it, expect } from 'vitest';
import { plan } from '../../scripts/synthetic/plan';
import { expectedCounters, inspect, migrate } from '../../scripts/synthetic/safety';
import { testProcessEnv } from '../../scripts/test-process-env';

it.each([
  ['seed', 'postgresql', 'verification'],
  ['verify', 'postgresql', 'performance'],
  ['seed', 'sqlite', 'demonstration'],
] as const)('rejects incompatible settings before %s with %s (%s)', (mode, provider, profile) => {
  const secret = 'synthetic-test-password';
  using dir = mkdtempDisposableSync(join(tmpdir(), 'wfm-cli-'));
  const result = spawnSync(
    process.execPath,
    [
      'scripts/synthetic/cli.ts',
      mode,
      '--profile=' + profile,
      ...(profile === 'demonstration' ? ['--allow-development-db'] : []),
      ...(mode === 'seed' ? ['--dry-run'] : []),
    ],
    {
      encoding: 'utf8',
      env: {
        ...testProcessEnv(dir.path),
        DATABASE_PROVIDER: provider,
        DATABASE_URL: provider === 'sqlite' ? 'file:./prisma/unsafe.db' : undefined,
        DATABASE_PASSWORD: secret,
        DATABASE_HOST: 'localhost',
        DATABASE_USERNAME: 'test',
        DATABASE_NAME: 'test',
      },
    },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Synthetic commands require SQLite settings');
  expect(result.stdout).not.toContain('RUN ');
  expect(result.stdout + result.stderr).not.toContain(secret);
});

it('fingerprints valid migration columns and rejects unexpected identifiers', () => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'wfm-synthetic-'));
  try {
    const file = join(temp.path, 'test.db');
    const root = join(temp.path, 'evidence');
    mkdirSync(root);
    writeFileSync(join(root, '.wfm-evidence'), '');
    const db = new DatabaseSync(file);
    try {
      migrate(db);
      db.exec(`CREATE TABLE _prisma_migrations (id TEXT, step_1 INTEGER);
        INSERT INTO _prisma_migrations VALUES ('example', 1)`);
      const rows = inspect(file, root).rows;
      expect(rows.find((r) => r.table === '_prisma_migrations')?.hashes).toHaveLength(1);
      db.exec('ALTER TABLE _prisma_migrations ADD COLUMN "unexpected""name" TEXT');
      expect(() => inspect(file, root)).toThrow('Invalid column name');
    } finally {
      db.close();
    }
  } finally {
    temp.remove();
  }
});

it('keeps scenarios deterministic and respects sequence gaps and capacity', () => {
  const a = plan('demonstration', '2026-12-23', 42);
  expect(a).toEqual(plan('demonstration', '2026-12-23', 42));
  expect(a).not.toEqual(plan('demonstration', '2026-12-23', 43));
  expect(a.orders).toHaveLength(1000);
  expect(a.orders.filter((o) => o.file)).toHaveLength(40);
  for (const o of a.orders) {
    let previous = o.at;
    for (const [, time] of o.steps) {
      expect(time).toBeGreaterThanOrEqual(previous);
      expect(time).toBeLessThanOrEqual(a.end);
      previous = time;
    }
  }
  const snapshot = { rows: [], files: {}, counters: { '202612': 33 } };
  const counts = expectedCounters(snapshot, plan('verification', '2026-12-23', 42));
  expect(counts['202612']).toBe(57);
  snapshot.counters['202612'] = 999999;
  expect(() => expectedCounters(snapshot, a)).toThrow('exhausted');
});

const unsupported = 'Unsupported environment, date or seed';
const approval =
  process.platform === 'win32' ? 'Only demonstration requires --allow-development-db' : unsupported;
it.each([
  [approval, '--profile=demonstration'],
  [approval, '--profile=verification', '--allow-development-db'],
  [unsupported, '--profile=verification', '--date=2026-12-22'],
  ['ZodError', '--profile=demonstration', '--allow-development-db', '--seed=-1'],
  [unsupported, '--profile=demonstration', '--allow-development-db', '--date=2999-01-01'],
  ['ERR_PARSE_ARGS_UNKNOWN_OPTION', '--profile=demonstration', '--allow-development-db', '--force'],
])('rejects unsafe arguments before starting the runner (%s, %s)', (reason, ...args) => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'wfm-cli-'));
  const result = spawnSync(
    process.execPath,
    ['scripts/synthetic/cli.ts', 'seed', '--dry-run', ...args],
    {
      encoding: 'utf8',
      env: {
        ...testProcessEnv(dir.path),
        DATABASE_PROVIDER: 'sqlite',
        DATABASE_URL: 'file:./prisma/unsafe.db',
      },
    },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(reason);
  expect(result.stdout).not.toContain('RUN ');
});
