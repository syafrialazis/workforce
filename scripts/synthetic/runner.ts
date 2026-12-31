import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { parseEnv } from '@/lib/env';
import { applicationTimeZone, configuredEmailDomain } from '@/lib/operational-settings';

import { it, vi, expect, inject } from 'vitest';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient, type Prisma, type Role } from '@/generated/prisma/client';
import { manageWorkOrder } from '@/lib/work-orders/mutations';
import { reserveWriter } from '@/lib/sqlite-write';
import { audit, baseline } from './audit';
import {
  requireSqliteSettings,
  inspect,
  compare,
  expectedCounters,
  backupPair,
  regular,
  folder,
  migrate,
} from './safety';
import { actors, generate, saveAccounts } from './generate';
import { plan, profiles, localDay } from './plan';
import { testDatabase } from '@/lib/test-database';
import { join, resolve, relative, sep, isAbsolute } from 'node:path';
import { openTestPostgres } from '@/lib/test-providers';
import { tmpdir } from 'node:os';
import { mkdtempDisposableSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';

let bound: Prisma.TransactionClient;
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({
  get db() {
    return bound;
  },
}));
function actor(role: Role) {
  return { id: actors[role], role, version: 0, deadline: Number.MAX_SAFE_INTEGER };
}
vi.mock('@/lib/auth/authorization', () => ({
  requireAdministrator: () => actor('ADMIN'),
  requireWorker: () => actor('WORKER'),
  requireReviewer: () => actor('REVIEWER'),
  requireAssignee: () => actor(actors.assignee),
}));

function sqliteClient(file: string, readonly = false) {
  return new PrismaClient({
    adapter: new PrismaBetterSqlite3({ url: file, fileMustExist: true, readonly }),
  });
}
function withClock(client: PrismaClient) {
  return client.$extends({
    query: {
      workOrder: {
        create({ args, query }) {
          args.data.updatedAt = new Date();
          return query(args);
        },
        update({ args, query }) {
          args.data.updatedAt = new Date();
          return query(args);
        },
      },
      workOrderReview: {
        create({ args, query }) {
          args.data.createdAt = args.data.updatedAt = new Date();
          return query(args);
        },
        update({ args, query }) {
          args.data.updatedAt = new Date();
          return query(args);
        },
      },
    },
  });
}
function bind(tx: Prisma.TransactionClient) {
  // Keep every service write and dashboard read inside the outer transaction.
  bound = new Proxy(tx, {
    get(target, key) {
      if (key === '$transaction') return (callback: (t: typeof tx) => unknown) => callback(target);
      return Reflect.get(target, key);
    },
  });
}
function settings(fixed: boolean) {
  if (fixed) {
    process.env.WORKER_RECOMMENDED_ACTIVE_ORDERS = '2';
    process.env.REVIEWER_RECOMMENDED_ACTIVE_ORDERS = '2';
  }
  assert.equal(applicationTimeZone(), 'Asia/Jakarta');
}
async function verification(tx: Prisma.TransactionClient, dir: string) {
  bind(tx);
  const date = '2026-12-23';
  const schedule = plan('verification', date, 42);
  const time = schedule.end + 43200000;

  const before = await baseline(time);
  await generate(bound, 'verification', schedule, dir, () => {});
  await audit(bound, 'verification', time, before);
  return { date, time };
}
async function rehearsal() {
  const { file, close } = testDatabase();
  const dir = join(file, '..', 'evidence');
  mkdirSync(dir);
  process.env.DATABASE_URL = 'file:./prisma/test.db';
  process.env.EVIDENCE_ROOT = dir;
  writeFileSync(join(dir, '.wfm-evidence'), '');
  const client = withClock(sqliteClient(file));
  settings(true);
  try {
    const { date, time } = await client.$transaction(
      (tx) => verification(tx as Prisma.TransactionClient, dir),
      { timeout: 120000 },
    );
    vi.useRealTimers();
    const store = join(dir, '..', 'backup');
    mkdirSync(store);
    const original = await backupPair(file, dir, store);
    const demo = plan('demonstration', date, 42);
    await expect(
      client.$transaction(
        async (tx) => {
          bind(tx as Prisma.TransactionClient);
          await reserveWriter(bound);
          await compare(bound, original, dir);
          const before = await baseline(time);
          const out = join(store, 'evidence');
          process.env.EVIDENCE_ROOT = out;
          await generate(bound, 'demonstration', demo, store, () => {});
          await audit(bound, 'demonstration', time, before);
          const counters = expectedCounters(original, demo);
          await compare(bound, original, out, counters);
          const version = await bound.workOrderTemplateVersion.findFirstOrThrow({
            where: { name: { startsWith: 'WFM demonstration ' } },
            orderBy: { version: 'desc' },
          });
          const next = await manageWorkOrder({
            action: 'create',
            creationRequestId: crypto.randomUUID(),
            content: {
              templateId: version.templateId,
              templateVersionId: version.id,
              title: 'Reference continuity check',
              priority: 'NORMAL',
            },
          });
          expect(next).toMatchObject({
            ok: true,
            referenceNumber: 'WO-202612-' + String(counters['202612']! + 1).padStart(6, '0'),
          });
          throw Error('deliberate rollback');
        },
        { timeout: 120000 },
      ),
    ).rejects.toThrow('deliberate rollback');
    expect(inspect(file, dir)).toEqual(original);
  } finally {
    vi.useRealTimers();
    await client.$disconnect();
    await close();
  }
}
it('synthetic data', async () => {
  const postgres = inject('disposablePostgres');
  if (postgres) {
    assert(!process.env.SYNTHETIC_COMMAND);
    using dir = mkdtempDisposableSync(join(tmpdir(), 'wfm-pg-synthetic-'));
    writeFileSync(join(dir.path, '.wfm-evidence'), '');
    vi.stubEnv('EVIDENCE_ROOT', dir.path);
    vi.stubEnv('SMTP_ENABLED', 'false');
    vi.stubEnv('APP_TIME_ZONE', 'Asia/Jakarta');
    const client = withClock(await openTestPostgres(postgres));
    try {
      settings(true);
      const rollback = new Error('verification rollback');
      await expect(
        client.$transaction(
          async (tx) => {
            await verification(tx as Prisma.TransactionClient, dir.path);
            throw rollback;
          },
          { timeout: 120000 },
        ),
      ).rejects.toBe(rollback);
      expect(await client.user.count()).toBe(0);
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
      await client.$disconnect();
    }
    return;
  }
  requireSqliteSettings();
  if (!process.env.SYNTHETIC_COMMAND) return rehearsal();
  await execute(process.env.SYNTHETIC_COMMAND);
});
const options = z.object({
  mode: z.enum(['seed', 'verify']),
  profile: z.enum(['verification', 'demonstration', 'performance']),
  approved: z.boolean(),
  dry: z.boolean(),
  date: z.iso.date(),
  seed: z.int().min(0).max(4294967295),
});
async function execute(command: string) {
  const started = performance.now();
  const args = options.parse(JSON.parse(command));
  const { mode, profile, dry } = args;
  const demo = profile === 'demonstration',
    fixed = profile === 'verification',
    verify = mode === 'verify';
  assert(
    process.env.SMTP_ENABLED === 'false' && args.approved === demo && process.platform === 'win32',
  );
  settings(fixed);
  const base = resolve('..', demo ? 'wfm-backups' : 'wfm-synthetic');
  const dir = join(base, demo ? 'synthetic-data' : fixed ? 'verification-202612' : 'performance');
  const report = join(dir, 'manifest.json');
  let file = join(dir, 'synthetic.db'),
    root = join(dir, 'evidence');
  if (demo) {
    const env = parseEnv(process.env);
    assert(
      env.DATABASE_URL === 'file:./prisma/dev.db' &&
        env.EVIDENCE_ROOT &&
        /^[a-z]:[\\/]/i.test(env.EVIDENCE_ROOT),
      'Expected existing local development database and evidence directory',
    );
    file = resolve(env.DATABASE_URL.slice(5));
    root = resolve(env.EVIDENCE_ROOT);
    const distance = relative(root, dir);
    assert(
      isAbsolute(distance) || distance.startsWith('..' + sep),
      'Backup must be outside evidence storage',
    );
    assert(!configuredEmailDomain() || configuredEmailDomain() === '@example.org');
    assert(verify || dry || !existsSync('.next/dev/lock'), 'Stop the development server first');
  }
  if (existsSync(base)) regular(base, true);
  if (verify) {
    regular(dir, true);
    regular(report);
  } else
    assert(!existsSync(dir), 'Dataset already reserved. Inspect its manifest before continuing.');
  const saved = verify
    ? z
        .object({
          profile: z.literal(profile),
          date: z.iso.date(),
          seed: z.int(),
          before: z.record(z.string(), z.number()),
          file: z.literal(file),
          root: z.literal(root),
        })
        .parse(JSON.parse(readFileSync(report, 'utf8')))
    : undefined;
  const { date, seed } = saved ?? args;
  assert(date <= localDay(Date.now()) && (!fixed || (date === '2026-12-23' && seed === 42)));
  const schedule = plan(profile, date, seed);
  const time = schedule.end + (fixed ? 43200000 : 0);
  assert(
    schedule.orders.every((o) => o.at <= time && o.steps.every(([, t]) => t >= o.at && t <= time)),
  );
  const config = {
    profile,
    date,
    seed,
    file,
    root,
    dir,
    zone: applicationTimeZone(),
    orders: schedule.orders.length,
    ...profiles[profile],
  };
  console.log(config);
  if (!demo) {
    process.env.DATABASE_URL = 'file:' + file.replaceAll('\\', '/');
    process.env.EVIDENCE_ROOT = root;
    parseEnv(process.env);
  }
  if (demo || verify) {
    const original = inspect(file, root);
    console.log(
      'Existing rows',
      Object.fromEntries(original.rows.map((r) => [r.table, r.hashes.length])),
    );
    if (!verify) {
      expectedCounters(original, schedule);
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        assert(
          !db
            .prepare(
              "SELECT 1 FROM User WHERE lower(email) LIKE 'wfm.demonstration.%' UNION ALL SELECT 1 FROM WorkOrderTemplate WHERE publishedNameKey LIKE 'wfm demonstration %' OR draftNameKey LIKE 'wfm demonstration %' UNION ALL SELECT 1 FROM WorkOrderTemplateVersion WHERE name LIKE 'wfm demonstration %'",
            )
            .get(),
          'Synthetic namespace already used',
        );
      } finally {
        db.close();
      }
    }
  }
  // Prisma checks adapter compatibility at construction, before any dataset is reserved.
  const client = withClock(sqliteClient(file, verify));
  if (dry) return client.$disconnect();
  const log = (stage: string) => {
    if (!verify)
      writeFileSync(join(dir, stage), new Date(vi.getRealSystemTime()).toISOString(), {
        flag: 'wx',
      });
  };
  if (!verify) {
    folder(base);
    mkdirSync(dir, { mode: 0o700 });
    log('initializing');
    if (!demo) {
      mkdirSync(root, { mode: 0o700 });
      writeFileSync(join(root, '.wfm-evidence'), '', { flag: 'wx' });
      const db = new DatabaseSync(file);
      try {
        migrate(db);
      } finally {
        db.close();
      }
    }
  }
  const original = demo && !verify ? await backupPair(file, root, dir) : inspect(file, root);
  const counters = verify ? original.counters : expectedCounters(original, schedule);
  let committed = false;
  try {
    const result = await client.$transaction(
      async (tx) => {
        bind(tx as Prisma.TransactionClient);
        if (!verify) await reserveWriter(bound);
        await compare(bound, original, root);
        const before = saved?.before ?? (await baseline(time));
        if (!verify) {
          log('generating');
          await generate(bound, profile, schedule, dir, saveAccounts);
          log('validating');
        }
        const summary = await audit(bound, profile, time, before);
        const inserted = await compare(bound, original, root, counters);
        if (!verify) {
          assert.equal(inserted.User, summary.users.length);
          assert.equal(inserted.WorkOrder, summary.orders.length);
          assert.equal(inserted.WorkOrderEvidence, profiles[profile].files);
        }
        return { before, ...summary, inserted };
      },
      { timeout: 7100000 },
    );
    committed = true;
    vi.useRealTimers();
    const final = inspect(file, root);
    assert.deepEqual(final.counters, counters);
    for (const [name, hash] of Object.entries(original.files))
      assert.equal(final.files[name], hash);
    const elapsedSeconds = (performance.now() - started) / 1000;
    if (!verify) {
      writeFileSync(
        report,
        JSON.stringify(
          { ...config, ...result, previousCounters: original.counters, counters, elapsedSeconds },
          null,
          2,
        ),
        { flag: 'wx', mode: 0o600, flush: true },
      );
      log('ready');
    }
    if (result.expected) console.log(JSON.stringify(result.expected, null, 2));
    console.log({
      validation: 'passed',
      evidenceBytes: result.evidenceBytes,

      report,
      elapsedSeconds,
      inserted: verify ? undefined : result.inserted,
      states: result.states,
      requests: result.requests,
      delta: result.delta,
      counters,
    });
  } catch (error) {
    log(committed ? 'committed-unverified' : 'failed');
    throw error;
  } finally {
    vi.useRealTimers();
    await client.$disconnect();
  }
}
