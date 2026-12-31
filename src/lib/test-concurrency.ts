import assert from 'node:assert/strict';
import type { PrismaClient } from '@/generated/prisma/client';
import { administratorWrite } from './auth/administrator-write.ts';
import { reserveWriter } from './sqlite-write.ts';
import { allocateWorkOrderReference } from './work-orders/reference.ts';
import { authorizeOrderWrite, lockOrders } from './work-orders/write-locks.ts';
import { writeTransaction } from './write-transaction.ts';
import { checkAvailableReviews, checkAssignedReview } from './work-orders/test-reviews.ts';

// PostgreSQL uses separate pooled connections. SQLite needs a second client.
export async function checkOrderWrites(db: PrismaClient, peer: PrismaClient) {
  const account = (name: string, role: 'ADMIN' | 'WORKER' | 'REVIEWER') =>
    db.user.create({
      data: { name, email: name + '@example.invalid', role, passwordHash: 'unused' },
      select: { id: true, role: true },
    });
  const admin = await account('orders-admin', 'ADMIN');
  const workers = [await account('worker-a', 'WORKER'), await account('worker-b', 'WORKER')];
  const reviewers = [
    await account('reviewer-a', 'REVIEWER'),
    await account('reviewer-b', 'REVIEWER'),
  ];
  const template = await db.workOrderTemplate.create({
    data: { publishedNameKey: 'orders', createdBy: admin.id, updatedBy: admin.id },
  });
  const version = await db.workOrderTemplateVersion.create({
    data: {
      templateId: template.id,
      version: 1,
      name: 'Orders',
      definition: { fields: [] },
      publishedBy: admin.id,
    },
  });
  const now = new Date('2026-12-15T12:00:00Z');
  const { id } = await writeTransaction(db, async (tx) => {
    const referenceNumber = await allocateWorkOrderReference(tx, now);
    assert.ok(referenceNumber);
    return tx.workOrder.create({
      data: {
        referenceNumber,
        title: 'Test',
        templateVersionId: version.id,
        status: 'PUBLISHED',
        firstPublishedAt: now,
        publishedAt: now,
        createdBy: admin.id,
        updatedBy: admin.id,
      },
    });
  });

  if (process.env.DATABASE_PROVIDER === 'postgresql') {
    await writeTransaction(db, async (tx) => {
      await lockOrders(tx, id);
      const available =
        await peer.$queryRaw`SELECT id FROM "WorkOrder" WHERE id = ${id} FOR UPDATE SKIP LOCKED`;
      assert.deepEqual(available, []);
    });
  }

  // Competing transactions must observe the winning revision on retry.
  const claim = (client: PrismaClient, user: (typeof workers)[number], revision: number) =>
    writeTransaction(client, async (tx) => {
      const actor = { id: user.id, version: 0 };
      assert.ok(await authorizeOrderWrite(tx, actor, user.role));
      await reserveWriter(tx);
      await lockOrders(tx, id);
      const order = await tx.workOrder.findUniqueOrThrow({ where: { id } });
      if (order.revision !== revision) return false;
      await tx.workOrder.update({
        where: { id, revision },
        data: {
          ...(user.role === 'WORKER'
            ? { assignedToId: user.id, claimedAt: new Date() }
            : {
                reviewerId: user.id,
                reviewerClaimedAt: new Date(),
                executionStatus: 'UNDER_REVIEW' as const,
              }),
          revision: { increment: 1 },
          updatedBy: user.id,
        },
      });
      return true;
    });
  assert.deepEqual((await Promise.all(workers.map((u, i) => claim(i ? peer : db, u, 0)))).sort(), [
    false,
    true,
  ]);
  const order = await db.workOrder.findUniqueOrThrow({ where: { id } });
  assert.ok(order.assignedToId);
  await db.workOrder.update({
    where: { id },
    data: {
      executionStatus: 'IN_PROGRESS',
      startedAt: new Date(),
      revision: 2,
      updatedBy: order.assignedToId,
    },
  });
  await db.workOrder.update({
    where: { id },
    data: {
      executionStatus: 'AWAITING_REVIEW',
      submittedAt: new Date(),
      responses: {},
      revision: 3,
    },
  });
  await checkAvailableReviews(db, id, reviewers[0]!.id, order.assignedToId);
  assert.deepEqual(
    (await Promise.all(reviewers.map((u, i) => claim(i ? peer : db, u, 3)))).sort(),
    [false, true],
  );
  const current = await db.workOrder.findUniqueOrThrow({ where: { id } });
  assert.equal(current.revision, 4);
  assert.equal(current.assignedToId, order.assignedToId);
  assert.ok(current.reviewerId);
  await checkAssignedReview(db, id, current.reviewerId, order.referenceNumber);
  const periods = await db.workOrderAssignment.findMany({
    where: { workOrderId: id, endedAt: null },
  });
  assert.deepEqual(
    periods.map((p) => p.userId).sort(),
    [order.assignedToId, current.reviewerId].sort(),
  );
  const reviewer = { id: current.reviewerId, version: 0 };
  await db.user.update({ where: { id: reviewer.id }, data: { sessionVersion: { increment: 1 } } });
  assert.equal(
    await writeTransaction(db, (tx) => authorizeOrderWrite(tx, reviewer, 'REVIEWER')),
    null,
  );
}

export async function checkAdministratorRace(db: PrismaClient, peer: PrismaClient) {
  const create = (email: string) =>
    db.user.create({
      data: { name: 'Admin', email, role: 'ADMIN', passwordHash: 'unused' },
      select: { id: true },
    });
  const a = await create('admin-a@example.invalid');
  const b = await create('admin-b@example.invalid');
  const deadline = Date.now() + 60000;
  const ready = Promise.withResolvers<void>();
  let entered = 0;
  const deactivate = (client: PrismaClient, id: string, target: string) =>
    administratorWrite(client, { id, version: 0, deadline }, false, async (tx) => {
      // Force both PostgreSQL actors to hold their own shared lock before
      // requesting each other's row. SQLite already has a single writer.
      if (process.env.DATABASE_PROVIDER === 'postgresql') {
        if (++entered === 2) ready.resolve();
        await ready.promise;
      }
      await tx.user.update({ where: { id: target }, data: { isActive: false, updatedBy: id } });
      return true;
    });
  const results = await Promise.all([deactivate(db, a.id, b.id), deactivate(peer, b.id, a.id)]);
  if (process.env.DATABASE_PROVIDER === 'postgresql') assert.equal(entered, 2);
  assert.equal(results.filter(Boolean).length, 1);
  const winner = results[0] ? a : b;
  const loser = results[0] ? b : a;
  const surviving = await db.user.findUniqueOrThrow({ where: winner });
  const revoked = await db.user.findUniqueOrThrow({ where: loser });
  assert.equal(surviving.isActive, true);
  assert.equal(surviving.sessionVersion, 0);
  assert.equal(revoked.isActive, false);
  assert.equal(revoked.sessionVersion, 1);
  assert.equal(revoked.updatedBy, winner.id);
}

export async function checkTemplateRace(db: PrismaClient, peer: PrismaClient) {
  const { id } = await db.user.create({
    data: {
      name: 'Editor',
      email: 'templates@example.invalid',
      role: 'ADMIN',
      passwordHash: 'unused',
    },
  });
  const actor = { id, version: 0, deadline: Date.now() + 60000 };
  const template = await db.workOrderTemplate.create({
    data: {
      draftName: 'Race',
      draftNameKey: 'race',
      draftDefinition: {},
      createdBy: id,
      updatedBy: id,
    },
  });
  const where = { id: template.id };
  const save = (client: PrismaClient, description: string) =>
    administratorWrite(client, actor, false, async (tx) => {
      const result = await tx.workOrderTemplate.updateMany({
        where: { ...where, revision: template.revision },
        data: { revision: { increment: 1 }, draftDescription: description, updatedBy: id },
      });
      return result.count === 1;
    });
  const results = await Promise.all([save(db, 'first'), save(peer, 'second')]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(await save(db, 'stale'), false);
  const saved = await db.workOrderTemplate.findUniqueOrThrow({ where });
  assert.equal(saved.revision, template.revision + 1);
  assert.equal(saved.draftDescription, results[0] ? 'first' : 'second');
}
