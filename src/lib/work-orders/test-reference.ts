import assert from 'node:assert/strict';
import type { PrismaClient } from '@/generated/prisma/client';
import { administratorWrite } from '../auth/administrator-write.ts';
import { allocateWorkOrderReference } from './reference.ts';

// Both runners pin the application clock to Asia/Jakarta for these boundaries.
export async function checkReferenceAllocation(db: PrismaClient, peer: PrismaClient) {
  const { id } = await db.user.create({
    data: {
      name: 'Allocator',
      email: 'allocator@example.invalid',
      role: 'ADMIN',
      passwordHash: 'unused',
    },
  });
  const actor = { id, version: 0, deadline: Date.now() + 60000 };
  const before = new Date('2031-12-31T16:59:59.999Z');
  const after = new Date('2031-12-31T17:00:00.000Z');
  const allocate = (client: PrismaClient, date: Date) =>
    administratorWrite(client, actor, false, (tx) => allocateWorkOrderReference(tx, date));

  const first = await Promise.all([allocate(db, before), allocate(peer, before)]);
  assert.deepEqual(first.sort(), ['WO-203112-000001', 'WO-203112-000002']);
  await assert.rejects(
    db.$transaction(async (tx) => {
      assert.equal(await allocateWorkOrderReference(tx, before), 'WO-203112-000003');
      assert.equal(await allocateWorkOrderReference(tx, after), 'WO-203201-000001');
      throw new Error('rollback allocation');
    }),
    /rollback allocation/,
  );
  assert.equal(await allocate(peer, before), 'WO-203112-000003');
  assert.equal(await allocate(db, after), 'WO-203201-000001');

  const where = { monthKey: '203112' };
  await db.workOrderSequence.update({ where, data: { lastNumber: 999998 } });
  const last = await Promise.all([allocate(db, before), allocate(peer, before)]);
  assert.deepEqual(last.sort(), ['WO-203112-999999', null]);
  assert.equal((await db.workOrderSequence.findUniqueOrThrow({ where })).lastNumber, 999999);
  assert.equal(await allocate(db, after), 'WO-203201-000002');
}
