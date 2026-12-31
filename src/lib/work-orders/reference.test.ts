import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { testDatabase, withCompetingWriter } from '@/lib/test-database';
import { allocateWorkOrderReference } from './reference';
import { checkReferenceAllocation } from './test-reference';

vi.mock('server-only', () => ({}));
const database = testDatabase();
const { db, file, close } = database;
afterAll(close);
afterEach(() => {
  vi.unstubAllEnvs();
});

function allocate(instant: string) {
  return db.$transaction((tx) => allocateWorkOrderReference(tx, new Date(instant)));
}

it('preserves monthly counters across competing writes, rollback and exhaustion', async () => {
  vi.stubEnv('APP_TIME_ZONE', 'Asia/Jakarta');
  await database.onPeer(() => checkReferenceAllocation(db, database.db));
});

it('uses the application month at year rollover and resumes the existing counter', async () => {
  vi.stubEnv('APP_TIME_ZONE', undefined);
  expect(await allocate('2026-12-31T16:59:59Z')).toBe('WO-202612-000001');
  expect(await allocate('2026-12-31T17:00:00Z')).toBe('WO-202701-000001');
  vi.stubEnv('APP_TIME_ZONE', 'UTC');
  expect(await allocate('2026-12-31T17:00:00Z')).toBe('WO-202612-000002');
});

it('fails before allocation on an invalid application timezone', async () => {
  vi.stubEnv('APP_TIME_ZONE', 'Invalid/Zone');
  await expect(allocate('2025-01-12')).rejects.toThrow('APP_TIME_ZONE');
});

it('rejects exhaustion without wrapping or advancing the stored counter', async () => {
  await db.workOrderSequence.create({ data: { monthKey: '202602', lastNumber: 999998 } });
  expect(await allocate('2026-02-15')).toBe('WO-202602-999999');
  expect(await allocate('2026-02-15')).toBeNull();
  for (const lastNumber of [1, 1000000]) {
    await expect(
      db.workOrderSequence.update({ where: { monthKey: '202602' }, data: { lastNumber } }),
    ).rejects.toThrow();
  }
  await expect(db.workOrderSequence.delete({ where: { monthKey: '202602' } })).rejects.toThrow();
  expect(
    (await db.workOrderSequence.findUniqueOrThrow({ where: { monthKey: '202602' } })).lastNumber,
  ).toBe(999999);
});

it('allocates unique numbers for simultaneous requests', async () => {
  const refs = await Promise.all(Array.from({ length: 12 }, () => allocate('2026-04-15')));
  expect(refs.sort()).toEqual(
    Array.from({ length: 12 }, (_, i) => 'WO-202604-' + String(i + 1).padStart(6, '0')),
  );
});

it('observes a competing writer on an independent SQLite connection', async () => {
  await withCompetingWriter(file, { kind: 'reference' }, async () => {
    expect(await allocate('2026-08-15')).toBe('WO-202608-000010');
  });
});
