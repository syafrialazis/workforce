import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { Prisma } from '@/generated/prisma/client';
import { operationalScopes } from './operational';

vi.mock('server-only', () => ({}));

it('moves leap day from upcoming to overdue at local midnight and excludes invalid dates', () => {
  const db = new DatabaseSync(':memory:');
  vi.stubEnv('APP_TIME_ZONE', 'Asia/Jakarta');
  try {
    // Exercise the shared filters even for dates the production CHECK constraint rejects.
    db.exec(`CREATE TABLE WorkOrder(dueDate TEXT, status TEXT DEFAULT 'PUBLISHED',
      cancelledAt TEXT, completedAt TEXT, executionStatus TEXT);
      INSERT INTO WorkOrder(dueDate) VALUES
        ('2024-02-29'), ('2024-03-01'), ('2024-02-30'), ('2023-02-29'), ('invalid'), (NULL)`);
    for (const [instant, overdue, upcoming] of [
      ['2024-02-29T16:59:59.999Z', [], ['2024-02-29', '2024-03-01']],
      ['2024-02-29T17:00:00.000Z', ['2024-02-29'], ['2024-03-01']],
    ] as const) {
      const scopes = operationalScopes(new Date(instant));
      for (const [filter, expected] of [
        [scopes.OVERDUE, overdue],
        [scopes.UPCOMING, upcoming],
      ] as const) {
        const query = Prisma.sql`SELECT dueDate FROM WorkOrder w WHERE ${filter} ORDER BY dueDate`;
        expect(db.prepare(query.sql).all(...query.values.map(String))).toEqual(
          expected.map((dueDate) => ({ dueDate })),
        );
      }
    }
  } finally {
    vi.unstubAllEnvs();
    db.close();
  }
});
