import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { monthRange } from './month';
import { throughputQuery } from './throughput';
import { count, duration, rate, average } from '@/app/(protected)/dashboard/operations/format';
vi.mock('server-only', () => ({}));

it('counts independent local events, empty months and a shared inclusive cutoff', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(
      'CREATE TABLE WorkOrder(status TEXT,executionStatus TEXT,firstPublishedAt TEXT,completedAt TEXT,cancelledAt TEXT)',
    );
    const insert = db.prepare('INSERT INTO WorkOrder VALUES(?,?,?,?,?)');
    insert.run('DRAFT', null, '2025-11-30T17:00:00.000Z', null, null);
    insert.run('PUBLISHED', null, '2025-11-30T16:59:59.999Z', null, '2026-01-01T00:00:00.000Z');
    for (let i = 0; i < 2; i++)
      insert.run(
        'PUBLISHED',
        'COMPLETED',
        '2025-01-01T00:00:00.000Z',
        '2025-12-31T16:59:59.999Z',
        null,
      );
    insert.run('PUBLISHED', null, '2026-01-10T10:00:00.000Z', null, null);
    insert.run('PUBLISHED', null, '2026-01-10T10:00:00.001Z', null, null);
    const now = new Date('2026-01-10T10:00:00Z');
    const zone = 'Asia/Jakarta';
    function months(month: string) {
      const q = throughputQuery(monthRange(month, now, zone), now, zone, 3);
      return db
        .prepare(q.sql)
        .all(
          ...q.values.map((v) =>
            v instanceof Date ? v.toISOString() : typeof v === 'number' ? v : String(v),
          ),
        );
    }
    const rows = months('2026-01');
    expect(rows).toHaveLength(6);
    expect(rows[0]).toMatchObject({ month: '2025-08', published: 0, completed: 0, cancelled: 0 });
    expect(rows[3]).toMatchObject({ month: '2025-11', published: 1 });
    expect(rows[4]).toMatchObject({ month: '2025-12', published: 1, completed: 2 });
    expect(rows[5]).toMatchObject({ month: '2026-01', published: 1, completed: 3, cancelled: 1 });
    expect(months('0001-01')).toHaveLength(1);
  } finally {
    db.close();
  }
});
it('keeps missing, zero and small values distinct', () => {
  expect(count(1234567)).toBe('1,234,567');
  expect(duration(null)).toBe('\u2014');
  expect(duration(0)).toBe('0s');
  expect(duration(999)).toBe('<1s');
  expect(duration(15 * 86400000 + 61000)).toBe('15d 1m 1s');
  expect(rate(0.00001)).toBe('<0.1%');
  expect(rate(0.99999)).toBe('>99.9%');
  expect(average(0.001)).toBe('<0.01');
});
