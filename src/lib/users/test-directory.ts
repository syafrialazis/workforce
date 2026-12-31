import assert from 'node:assert/strict';
import type { PrismaClient } from '@/generated/prisma/client';
import { readSnapshot } from '../directory-read.ts';
import { readUserDirectory } from './directory.ts';
import { listSchema, type Filters } from './validation.ts';

export async function checkUserDirectory(db: PrismaClient, peer: PrismaClient) {
  const domain = '@directory.invalid';
  const names = [
    'Zoe',
    'alex',
    'ALEX',
    'Éva',
    'éva',
    '100%_ready',
    'Ben',
    'Cam',
    'Dan',
    'Eli',
    'Flo',
  ];
  const login = new Date('2026-03-01T12:34:56.789Z');
  const users = names.map((name, i) => ({
    id: '50000000-0000-4000-8000-' + String(i).padStart(12, '0'),
    email: 'd_' + i + domain,
    name,
    passwordHash: 'unused',
    role: i === 0 ? ('ADMIN' as const) : i === 1 ? ('REVIEWER' as const) : ('WORKER' as const),
    isActive: i !== 2,
    lastLoginAt: i === 1 ? login : null,
  }));
  await db.user.createMany({ data: users });
  const list = (filters: Partial<Filters>) =>
    readUserDirectory(db, users[0]!.id, listSchema.parse({ search: domain, ...filters }));
  const first = await list({});
  const last = await list({ page: 99 });
  assert.equal(first.total, 11);
  assert.equal(last.page, 2);
  const unfiltered = await list({ search: '', page: 2, order: 'desc' });
  assert.equal(unfiltered.total, await db.user.count());
  assert.equal(unfiltered.rows.length, Math.min(10, unfiltered.total - 10));
  assert.deepEqual(
    [...first.rows, ...last.rows].map((row) => row.name),
    ['100%_ready', 'alex', 'ALEX', 'Ben', 'Cam', 'Dan', 'Eli', 'Flo', 'Zoe', 'Éva', 'éva'],
  );
  assert.deepEqual(first.rows[1]?.lastLoginAt, login);
  assert.ok(first.rows.every((row) => !('passwordHash' in row)));
  assert.deepEqual(
    (await list({ search: '100%_' })).rows.map((row) => row.name),
    ['100%_ready'],
  );
  assert.deepEqual(
    (await list({ role: 'WORKER', status: 'inactive' })).rows.map((row) => row.name),
    ['ALEX'],
  );
  assert.deepEqual(
    (await list({ sort: 'role' })).rows.slice(0, 3).map((row) => row.role),
    ['ADMIN', 'REVIEWER', 'WORKER'],
  );
  assert.deepEqual(
    (await list({ sort: 'email' })).rows.slice(0, 3).map((row) => row.name),
    ['Zoe', 'Flo', 'alex'],
  );
  for (const order of ['asc', 'desc'] as const)
    assert.equal((await list({ sort: 'lastLoginAt', order })).rows[0]?.name, 'alex');

  // A committed edit between count and page must appear only on the next read.
  const where = { id: users[2]!.id, isActive: false };
  await readSnapshot(db, async (tx) => {
    assert.equal(await tx.user.count({ where }), 1);
    await peer.user.update({ where, data: { isActive: true } });
    assert.equal((await tx.user.findMany({ where, select: { id: true } })).length, 1);
  });
  assert.equal(await db.user.count({ where }), 0);
}
