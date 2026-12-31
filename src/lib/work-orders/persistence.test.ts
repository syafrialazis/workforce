import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { testDatabase } from '@/lib/test-database';
import { allocateWorkOrderReference } from './reference';

vi.mock('server-only', () => ({}));
const { db, close } = testDatabase();
afterAll(close);
const admin = crypto.randomUUID();
const templateVersionId = crypto.randomUUID();
const base = { createdBy: admin, updatedBy: admin, templateVersionId, title: 'Inspect pump' };
const now = new Date('2026-10-12T13:00:00Z');

it('preserves workload history through the execution migration', () => {
  const sqlite = new DatabaseSync(':memory:');
  const migration = '20261219000100_work_order_execution';
  const apply = (name: string) =>
    sqlite.exec(readFileSync('prisma/migrations/' + name + '/migration.sql', 'utf8'));
  try {
    for (const name of readdirSync('prisma/migrations').sort()) {
      if (/^\d+_/.test(name) && name < migration) apply(name);
    }
    sqlite.exec(`
 INSERT INTO User(id,name,email,passwordHash,updatedAt)
 VALUES ('worker','Worker','worker@example.org','unused',CURRENT_TIMESTAMP);
 INSERT INTO WorkOrderHistory(id,referenceNumber,event,revision,actorId,activeWorkload,recommendedWorkload)
 VALUES ('event','WO-202612-000001','WORKLOAD_THRESHOLD_EXCEEDED',1,'worker',6,5);
 `);
    const original = sqlite.prepare('SELECT * FROM WorkOrderHistory').get();
    apply(migration);
    expect(sqlite.prepare('SELECT * FROM WorkOrderHistory').get()).toEqual({
      ...original,
      fieldId: null,
    });
    expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  } finally {
    sqlite.close();
  }
});

beforeAll(async () => {
  await db.user.create({
    data: {
      id: admin,
      role: 'ADMIN',
      name: 'Admin',
      email: 'orders@example.org',
      passwordHash: 'unused',
    },
  });
  await db.workOrderTemplate.create({
    data: {
      createdBy: admin,
      updatedBy: admin,
      publishedNameKey: 'inspection',
      versions: {
        create: {
          id: templateVersionId,
          version: 1,
          name: 'Inspection',
          publishedBy: admin,
          definition: {
            schemaVersion: 1,
            fields: [{ type: 'input', id: crypto.randomUUID(), label: 'Reading', required: true }],
          },
        },
      },
    },
  });
});

it('rolls back allocation and order creation together if history cannot be saved', async () => {
  await expect(
    db.$transaction(async (tx) => {
      const referenceNumber = await allocateWorkOrderReference(tx, now);
      const order = await tx.workOrder.create({
        data: { ...base, referenceNumber: referenceNumber! },
      });
      await tx.workOrderHistory.create({
        data: {
          workOrderId: order.id,
          referenceNumber: order.referenceNumber,
          event: 'CREATED',
          revision: 0,
          actorId: crypto.randomUUID(),
          creationRequestId: crypto.randomUUID(),
        },
      });
    }),
  ).rejects.toThrow();
  expect(await db.workOrderSequence.count()).toBe(0);
  expect(await db.workOrder.count()).toBe(0);
});

it('retains creation history and consumes the reference after draft deletion', async () => {
  const order = await db.$transaction(async (tx) => {
    const referenceNumber = await allocateWorkOrderReference(tx, now);
    return tx.workOrder.create({
      data: { ...base, referenceNumber: referenceNumber!, dueDate: '2028-02-29' },
    });
  });
  expect(order).toMatchObject({
    referenceNumber: 'WO-202610-000001',
    status: 'DRAFT',
    priority: 'NORMAL',
    revision: 0,
    firstPublishedAt: null,
    publishedAt: null,
  });
  const created = {
    referenceNumber: order.referenceNumber,
    actorId: admin,
    templateVersionId,
    event: 'CREATED' as const,
    revision: 0,
    creationRequestId: crypto.randomUUID(),
  };
  const event = await db.workOrderHistory.create({ data: { ...created, workOrderId: order.id } });
  await db.workOrder.delete({ where: { id: order.id } });
  expect(await db.workOrderHistory.findUnique({ where: { id: event.id } })).toMatchObject({
    ...created,
    workOrderId: null,
  });
  await expect(db.workOrderHistory.create({ data: created })).rejects.toThrow();
  await expect(
    db.workOrder.create({ data: { ...base, referenceNumber: order.referenceNumber } }),
  ).rejects.toThrow();
  expect(await db.$transaction((tx) => allocateWorkOrderReference(tx, now))).toBe(
    'WO-202610-000002',
  );
});

it('persists concurrent creations with distinct references and matching history', async () => {
  const orders = await Promise.all(
    Array.from({ length: 8 }, () =>
      db.$transaction(async (tx) => {
        const referenceNumber = await allocateWorkOrderReference(tx, new Date('2027-03-15'));
        if (!referenceNumber) throw new Error('Unexpected sequence exhaustion');
        const order = await tx.workOrder.create({ data: { ...base, referenceNumber } });
        await tx.workOrderHistory.create({
          data: {
            workOrderId: order.id,
            referenceNumber,
            event: 'CREATED',
            actorId: admin,
            revision: 0,
            templateVersionId,
            creationRequestId: crypto.randomUUID(),
          },
        });
        return order;
      }),
    ),
  );
  expect(orders.map((order) => order.referenceNumber).sort()).toEqual(
    Array.from({ length: 8 }, (_, index) => 'WO-202703-00000' + (index + 1)),
  );
  const saved = await db.workOrder.findMany({
    where: { id: { in: orders.map((order) => order.id) } },
    include: { history: true },
  });
  expect(saved).toHaveLength(8);
  for (const order of saved) {
    expect(order.history).toMatchObject([
      { event: 'CREATED', referenceNumber: order.referenceNumber },
    ]);
  }
});

it('protects references and publication history through unpublication and republication', async () => {
  const referenceNumber = 'WO-202609-000001';
  const data = { ...base, referenceNumber };
  const { id } = await db.workOrder.create({
    data: { ...data, status: 'PUBLISHED', publishedAt: now, firstPublishedAt: now },
  });
  const where = { id };
  await expect(db.workOrder.create({ data })).rejects.toThrow();
  await expect(
    db.workOrder.update({ where, data: { referenceNumber: 'WO-202609-000002' } }),
  ).rejects.toThrow();
  await expect(db.workOrder.delete({ where })).rejects.toThrow();
  await expect(
    db.$executeRaw`INSERT OR REPLACE INTO WorkOrder SELECT * FROM WorkOrder WHERE id=${id}`,
  ).rejects.toThrow();
  await db.workOrder.update({ where, data: { status: 'DRAFT', publishedAt: null } });
  for (const firstPublishedAt of [null, new Date(now.getTime() + 1)]) {
    await expect(db.workOrder.update({ where, data: { firstPublishedAt } })).rejects.toThrow();
  }
  await expect(db.workOrder.delete({ where })).rejects.toThrow();
  const republished = await db.workOrder.update({
    where,
    data: { status: 'PUBLISHED', publishedAt: new Date(now.getTime() + 1000) },
  });
  expect(republished).toMatchObject({ referenceNumber, firstPublishedAt: now, templateVersionId });
});

it('rejects invalid references, dates, relationships and publication states', async () => {
  const data = { ...base, referenceNumber: 'WO-202611-000001' };
  for (const values of [
    { referenceNumber: 'WO-202613-000001' },
    { referenceNumber: 'WO-202611-000000' },
    { dueDate: '2026-02-29' },
    { dueDate: '2026-14-01' },
    { templateVersionId: crypto.randomUUID() },
    { createdBy: crypto.randomUUID() },
    { publishedAt: now },
    { status: 'PUBLISHED' as const },
    { status: 'PUBLISHED' as const, publishedAt: now },
  ]) {
    await expect(db.workOrder.create({ data: { ...data, ...values } })).rejects.toThrow();
  }
  const { id } = await db.workOrder.create({ data });
  await expect(
    db.$executeRaw`UPDATE WorkOrder SET priority='OTHER' WHERE id=${id}`,
  ).rejects.toThrow();
  await expect(
    db.$executeRaw`UPDATE WorkOrder SET status='CLOSED' WHERE id=${id}`,
  ).rejects.toThrow();
});

it.each([true, false])(
  'protects execution and submitted evidence (departure recorded %s)',
  async (travel) => {
    const worker = await db.user.create({
      data: { name: 'Worker', email: crypto.randomUUID() + '@example.org', passwordHash: 'unused' },
    });
    const referenceNumber = travel ? 'WO-202612-000101' : 'WO-202612-000102';
    const order = await db.workOrder.create({
      data: {
        ...base,
        referenceNumber,
        status: 'PUBLISHED',
        firstPublishedAt: now,
        publishedAt: now,
      },
    });
    const where = { id: order.id };
    const start = { executionStatus: 'IN_PROGRESS' as const, startedAt: now };
    const submit = { executionStatus: 'AWAITING_REVIEW' as const, submittedAt: now, responses: {} };
    await expect(db.workOrder.update({ where, data: start })).rejects.toThrow();
    const version = await db.workOrderTemplateVersion.findUniqueOrThrow({
      where: { id: templateVersionId },
    });
    const next = await db.workOrderTemplateVersion.create({
      data: {
        templateId: version.templateId,
        name: 'Other',
        version: travel ? 2 : 3,
        definition: version.definition!,
        publishedBy: admin,
      },
    });
    await expect(
      db.workOrder.update({ where, data: { templateVersionId: next.id } }),
    ).rejects.toThrow();
    await db.workOrder.update({ where, data: { assignedToId: worker.id, claimedAt: now } });
    await expect(
      db.workOrder.update({ where, data: { ...submit, startedAt: now } }),
    ).rejects.toThrow();
    await expect(
      db.workOrder.update({ where, data: { ...start, startedAt: new Date(now.getTime() - 1000) } }),
    ).rejects.toThrow();
    const evidence = {
      workOrderId: order.id,
      fieldId: crypto.randomUUID(),
      originalName: 'photo.jpg',
      mediaType: 'image/jpeg',
      sizeBytes: 10485760,
      sha256: 'a'.repeat(64),
      uploadedBy: worker.id,
    };
    await expect(db.workOrderEvidence.create({ data: evidence })).rejects.toThrow();
    if (travel)
      await db.workOrder.update({ where, data: { executionStatus: 'EN_ROUTE', enRouteAt: now } });
    await db.workOrder.update({ where, data: start });
    for (const data of [
      { assignedToId: admin },
      { startedAt: new Date(now.getTime() + 1000) },
      { responses: [], draftSavedAt: now },
      { responses: { text: 'x'.repeat(524288) }, draftSavedAt: now },
    ]) {
      await expect(db.workOrder.update({ where, data })).rejects.toThrow();
    }
    await db.workOrder.update({ where, data: { responses: { draft: true }, draftSavedAt: now } });
    for (const change of [
      { uploadedBy: admin },
      { sizeBytes: 0 },
      { sizeBytes: 10485761 },
      { mediaType: 'text/html' },
      { sha256: 'short' },
    ]) {
      await expect(
        db.workOrderEvidence.create({ data: { ...evidence, ...change } }),
      ).rejects.toThrow();
    }
    const first = await db.workOrderEvidence.create({ data: evidence });
    await expect(db.workOrderEvidence.create({ data: evidence })).rejects.toThrow();
    await db.workOrderEvidence.delete({ where: { id: first.id } });
    const saved = await db.workOrderEvidence.create({ data: evidence });
    await expect(
      db.workOrder.update({
        where,
        data: { ...submit, submittedAt: new Date(now.getTime() - 1000) },
      }),
    ).rejects.toThrow();
    await db.workOrder.update({ where, data: submit });
    await expect(
      db.workOrder.update({ where, data: { responses: { changed: true } } }),
    ).rejects.toThrow();
    await expect(db.workOrderEvidence.delete({ where: { id: saved.id } })).rejects.toThrow();
    await expect(
      db.workOrderEvidence.update({ where: { id: saved.id }, data: { sizeBytes: 1 } }),
    ).rejects.toThrow();
    await expect(
      db.workOrderEvidence.create({ data: { ...evidence, fieldId: crypto.randomUUID() } }),
    ).rejects.toThrow();
    expect(await db.workOrder.findUnique({ where })).toMatchObject(submit);
  },
);
