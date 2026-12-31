import assert from 'node:assert/strict';
import { backup, DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  existsSync,
} from 'node:fs';
import { resolve, relative, join } from 'node:path';
import type { Prisma } from '@/generated/prisma/client';
import { localDay, type plan } from './plan.ts';
import { parseEnv } from '../../src/lib/env.ts';

export function requireSqliteSettings() {
  // Isolated profiles supply their own file. Validate provider settings before reserving paths.
  try {
    const env = parseEnv({
      ...process.env,
      DATABASE_URL: process.env.DATABASE_URL ?? 'file:./prisma/test.db',
    });
    if (env.DATABASE_PROVIDER !== 'postgresql') return;
  } catch {
    // Configuration errors must not expose connection parameters.
  }
  throw new Error(
    'Synthetic commands require SQLite settings. Check database and evidence configuration.',
  );
}

export function regular(path: string, directory = false) {
  const stat = lstatSync(path);
  assert(
    !relative(resolve(path), realpathSync.native(path)) &&
      !stat.isSymbolicLink() &&
      (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1),
    'Unsafe path',
  );
}
export function folder(path: string) {
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
  regular(path, true);
}
export function migrate(db: DatabaseSync) {
  for (const name of readdirSync('prisma/migrations').sort())
    if (/^\d+_/.test(name))
      db.exec(readFileSync(join('prisma/migrations', name, 'migration.sql'), 'utf8'));
}
const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
export function inventory(root: string) {
  regular(root, true);
  regular(join(root, '.wfm-evidence'));
  return Object.fromEntries(
    readdirSync(root)
      .sort()
      .map((name) => {
        const path = join(root, name);
        regular(path);
        return [name, digest(readFileSync(path))];
      }),
  );
}
export async function backupPair(file: string, root: string, dir: string) {
  const target = join(dir, 'before.db'),
    copy = join(dir, 'evidence');
  assert(!existsSync(target));
  mkdirSync(copy, { mode: 0o700 });
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    await backup(db, target);
  } finally {
    db.close();
  }
  const files = inventory(root);
  for (const name of Object.keys(files))
    copyFileSync(join(root, name), join(copy, name), constants.COPYFILE_EXCL);
  assert.deepEqual(inventory(copy), files);
  return inspect(target, copy);
}
const schema =
  "SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name <> '_prisma_migrations' ORDER BY name";
export function inspect(file: string, root: string) {
  regular(file);
  const db = new DatabaseSync(file, { readOnly: true });
  const expected = new DatabaseSync(':memory:');
  try {
    migrate(expected);
    assert.deepEqual(
      db.prepare(schema).all(),
      expected.prepare(schema).all(),
      'Unexpected schema or triggers',
    );
    assert.equal(db.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
    assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
    const files = inventory(root);
    for (const row of db.prepare('SELECT id,sha256 FROM WorkOrderEvidence').all())
      assert(files[String(row.id)] === row.sha256, 'Missing or corrupt evidence');
    const tables = expected
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((r) => String(r.name));
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='_prisma_migrations'").get())
      tables.push('_prisma_migrations');
    const rows = tables.map((table) => {
      assert(/^\w+$/.test(table));
      const fields = db
        .prepare('PRAGMA table_info("' + table + '")')
        .all()
        .map(({ name }) => {
          assert(typeof name === 'string' && /^\w+$/.test(name), 'Invalid column name');
          return 'quote("' + name + '")';
        });
      const sql = 'SELECT ' + fields.join("||'|'||") + ' AS line FROM "' + table + '"';
      const hashes = db
        .prepare(sql)
        .all()
        .map((r) => digest(String(r.line)))
        .sort();
      return { table, sql, hashes };
    });
    const counters: Record<string, number> = {};
    for (const row of db.prepare('SELECT * FROM WorkOrderSequence').all()) {
      const value = Number(row.lastNumber);
      assert(Number.isInteger(value) && value >= 0 && value <= 999999);
      counters[String(row.monthKey)] = value;
    }
    for (const r of db
      .prepare(
        'SELECT referenceNumber FROM WorkOrder UNION SELECT referenceNumber FROM WorkOrderHistory',
      )
      .all()) {
      const match = /^WO-(\d{6})-(\d{6})$/.exec(String(r.referenceNumber));
      assert(match && counters[match[1]!]! >= Number(match[2]), 'Counter below existing reference');
    }
    return { rows, counters, files };
  } finally {
    expected.close();
    db.close();
  }
}
export type Snapshot = ReturnType<typeof inspect>;
export function expectedCounters(before: Snapshot, schedule: ReturnType<typeof plan>) {
  const result = { ...before.counters };
  for (const { at } of schedule.orders) {
    const key = localDay(at).slice(0, 7).replace('-', '');
    result[key] = (result[key] ?? 0) + 1;
    assert(result[key] <= 999999, 'Monthly sequence exhausted');
  }
  return result;
}
export async function compare(
  tx: Prisma.TransactionClient,
  before: Snapshot,
  root: string,
  after?: Record<string, number>,
) {
  const inserted: Record<string, number> = {};
  for (const { table, sql, hashes } of before.rows) {
    const rows = await tx.$queryRawUnsafe<{ line: string }[]>(sql);
    inserted[table] = rows.length - hashes.length;
    if (table === 'WorkOrderSequence' && after) continue;
    const current = new Set(rows.map((r) => digest(r.line)));
    assert(
      (after || !inserted[table]) && hashes.every((h) => current.has(h)),
      'Existing data changed in ' + table,
    );
  }
  const files = inventory(root);
  for (const [name, hash] of Object.entries(before.files))
    assert.equal(files[name], hash, 'Evidence changed');
  assert.equal(
    Object.keys(files).length,
    Object.keys(before.files).length + (inserted.WorkOrderEvidence ?? 0),
  );
  const counters = await tx.workOrderSequence.findMany();
  assert.deepEqual(
    Object.fromEntries(counters.map((r) => [r.monthKey, r.lastNumber])),
    after ?? before.counters,
  );
  assert.equal((await tx.$queryRawUnsafe<unknown[]>('PRAGMA foreign_key_check')).length, 0);
  assert.equal(
    (await tx.$queryRawUnsafe<{ integrity_check: string }[]>('PRAGMA integrity_check'))[0]
      ?.integrity_check,
    'ok',
  );
  return inserted;
}
