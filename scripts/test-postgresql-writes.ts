import assert from 'node:assert/strict';
import type { PrismaClient } from '../src/generated/prisma/client.ts';
import { reserveWriter } from '../src/lib/sqlite-write.ts';
import { writeTransaction } from '../src/lib/write-transaction.ts';
import { administratorWrite } from '../src/lib/auth/administrator-write.ts';
import { matchesUpdatedAt } from '../src/lib/users/issuance.ts';

export async function checkWriteTransactions(db: PrismaClient) {
  const keys = ['write-a', 'write-b'];
  await db.loginThrottle.createMany({
    data: keys.map((key) => ({ key, attempts: 0, windowStartedAt: 0n, updatedAt: 0n })),
  });
  const where = { key: { in: keys } };
  const data = { attempts: { increment: 1 } };
  let attempts = 0;
  await writeTransaction(db, async (tx) => {
    attempts++;
    await reserveWriter(tx);
    const [level] = await tx.$queryRaw<
      { transaction_isolation: string }[]
    >`SHOW transaction_isolation`;
    assert.equal(level?.transaction_isolation, 'serializable');
    // Both transactions read both rows and update different rows. The peer
    // commits first, forcing the original decision to be retried at commit.
    const rows = await tx.loginThrottle.findMany({ where });
    if (rows.some((row) => row.attempts > 0)) return;
    await tx.loginThrottle.update({ where: { key: 'write-a' }, data });
    await db.$transaction(
      async (peer) => {
        await peer.loginThrottle.findMany({ where });
        await peer.loginThrottle.update({ where: { key: 'write-b' }, data });
      },
      { isolationLevel: 'Serializable' },
    );
  });
  assert.equal(attempts, 2);
  const rows = await db.loginThrottle.findMany({ where, orderBy: { key: 'asc' } });
  assert.deepEqual(
    rows.map((row) => row.attempts),
    [0, 1],
  );

  // A raw write based on an outdated snapshot fails during the statement.
  let writes = 0;
  await writeTransaction(db, async (tx) => {
    const target = { key: 'write-a' };
    await tx.loginThrottle.findUniqueOrThrow({ where: target });
    if (++writes === 1) await db.loginThrottle.update({ where: target, data });
    await tx.$executeRaw`UPDATE "LoginThrottle" SET attempts = attempts + 1 WHERE key = ${target.key}`;
  });
  assert.equal(writes, 2);
  assert.equal(
    (await db.loginThrottle.findUniqueOrThrow({ where: { key: 'write-a' } })).attempts,
    2,
  );
}

export async function checkAdministratorWrites(db: PrismaClient) {
  const admin = await db.user.create({
    data: { name: 'Admin', email: 'editor@example.invalid', role: 'ADMIN', passwordHash: 'unused' },
  });
  const actor = { id: admin.id, version: admin.sessionVersion, deadline: Date.now() + 60000 };
  const target = await db.user.create({
    data: { name: 'Worker', email: 'target@example.invalid', passwordHash: 'unused' },
  });
  const where = { id: target.id };
  let attempts = 0;
  const edited = await administratorWrite(db, actor, false, async (tx) => {
    attempts++;
    if (!(await matchesUpdatedAt(tx, target.id, target.updatedAt))) return false;
    // A peer can edit the target, but cannot revoke the actor mid-write.
    const unlocked =
      await db.$queryRaw`SELECT id FROM "User" WHERE id = ${actor.id} FOR UPDATE SKIP LOCKED`;
    assert.deepEqual(unlocked, []);
    await db.user.update({
      where,
      data: { name: 'Peer', updatedAt: new Date(target.updatedAt.getTime() + 1) },
    });
    await tx.user.update({ where, data: { name: 'Stale' } });
    return true;
  });
  assert.equal(edited, false);
  assert.equal(attempts, 2);
  assert.equal((await db.user.findUniqueOrThrow({ where })).name, 'Peer');

  await db.user.update({ where: { id: actor.id }, data: { role: 'WORKER' } });
  assert.equal(await administratorWrite(db, actor, false, async () => true), false);
}
