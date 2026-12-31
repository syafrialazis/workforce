import assert from 'node:assert/strict';
import type { PrismaClient } from '@/generated/prisma/client';
import { isCurrentAdministrator, readSession } from './session.ts';

// Run the same account edits against both providers. SQLite's AFTER trigger
// requires a fresh read to see the committed version.
export async function checkSessionRevocation(db: PrismaClient) {
  const { id } = await db.user.create({
    data: {
      name: 'Session',
      email: 'session@example.invalid',
      role: 'ADMIN',
      passwordHash: 'unused',
    },
  });
  const where = { id };
  const started = Date.now();
  const token = { sub: id, version: 0, started, purpose: 'NORMAL' };
  const actor = { id, version: 0, deadline: started + 7200000 };
  assert.equal((await readSession(db, token, actor.deadline - 1))?.user?.role, 'ADMIN');
  assert.equal(await readSession(db, token, actor.deadline), null);
  assert.equal(await readSession(db, token, started - 1), null);
  assert.equal(await isCurrentAdministrator(db, actor), true);

  await db.user.update({ where, data: { name: 'Renamed', role: 'ADMIN', isActive: true } });
  assert.equal((await readSession(db, token))?.user?.name, 'Renamed');
  await assert.rejects(
    db.$transaction(async (tx) => {
      await tx.user.update({ where, data: { role: 'WORKER' } });
      assert.equal((await tx.user.findUniqueOrThrow({ where })).sessionVersion, 1);
      throw new Error('rollback role edit');
    }),
    /rollback role edit/,
  );
  assert.equal((await readSession(db, token))?.user?.role, 'ADMIN');

  await db.user.update({ where, data: { role: 'WORKER' } });
  assert.equal(await readSession(db, token), null);
  assert.equal(await isCurrentAdministrator(db, actor), false);
  const worker = { ...token, version: 1 };
  assert.equal((await readSession(db, worker))?.user?.role, 'WORKER');
  await db.user.update({ where, data: { isActive: false } });
  assert.equal(await readSession(db, { ...token, version: 2 }), null);
  await db.user.update({ where, data: { isActive: true } });
  assert.equal(await readSession(db, worker), null);
  const restored = { ...token, version: 3 };
  assert.equal((await readSession(db, restored))?.purpose, 'NORMAL');
  await db.user.update({ where, data: { passwordHash: 'replacement' } });
  assert.equal(await readSession(db, restored), null);
  const reset = { ...token, version: 4 };
  assert.equal((await readSession(db, reset))?.purpose, 'NORMAL');
  await db.user.update({
    where,
    data: { email: 'edited@example.invalid', role: 'REVIEWER', sessionVersion: { increment: 1 } },
  });
  assert.equal(await readSession(db, reset), null);
  assert.equal((await db.user.findUniqueOrThrow({ where })).sessionVersion, 5);
}
