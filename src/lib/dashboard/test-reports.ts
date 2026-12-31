import assert from 'node:assert/strict';
import type { PrismaClient } from '@/generated/prisma/client';
import { readOverview } from './overview.ts';
import { readHistoricalReport } from './historical-report.ts';
import { monthRange } from './month.ts';

export async function checkReports(db: PrismaClient) {
  const zone = 'Asia/Jakarta';
  // Midnight on 1 December in Jakarta.
  const completedAt = new Date('2025-11-30T17:00:00.000Z');
  const before = await readOverview(db, completedAt);
  const account = (role: 'ADMIN' | 'WORKER' | 'REVIEWER') =>
    db.user.create({
      data: {
        name: role,
        role,
        email: role.toLowerCase() + '@reports.invalid',
        passwordHash: 'unused',
      },
    });
  const admin = await account('ADMIN');
  const worker = await account('WORKER');
  const reviewer = await account('REVIEWER');
  const version = await db.workOrderTemplateVersion.create({
    data: {
      template: {
        create: { publishedNameKey: 'reports', createdBy: admin.id, updatedBy: admin.id },
      },
      version: 1,
      name: 'Reports',
      definition: { fields: [] },
      publisher: { connect: { id: admin.id } },
    },
  });
  const publishedAt = new Date('2025-11-30T16:00:00Z');
  const data = {
    status: 'PUBLISHED' as const,
    title: 'Reporting',
    templateVersionId: version.id,
    publishedAt,
    firstPublishedAt: publishedAt,
    createdBy: admin.id,
    updatedBy: admin.id,
  };
  const waiting = await db.workOrder.create({
    data: { ...data, referenceNumber: 'WO-202511-800001', dueDate: '2025-12-01' },
  });
  const { id } = await db.workOrder.create({
    data: {
      ...data,
      referenceNumber: 'WO-202511-800002',
      dueDate: '2025-11-30',
      assignedToId: worker.id,
      claimedAt: publishedAt,
    },
  });
  const active = await readOverview(db, completedAt);
  assert.equal(active.counts.ACTIVE, before.counts.ACTIVE + 2n);
  assert.equal(active.counts.UNCLAIMED, before.counts.UNCLAIMED + 1n);
  assert.equal(active.counts.IN_EXECUTION, before.counts.IN_EXECUTION + 1n);
  assert.equal(active.counts.OVERDUE, before.counts.OVERDUE + 1n);
  assert.equal(active.upcoming[0]?.id, waiting.id);
  assert.equal(new Date(active.waiting[0]!.since!).getTime(), publishedAt.getTime());
  assert.equal(active.workloads[0]!.atLimit, before.workloads[0]!.atLimit + 1);
  assert.equal(active.workloads[1]!.below, before.workloads[1]!.below + 1);
  const where = { id };
  await db.workOrder.update({
    where,
    data: {
      executionStatus: 'IN_PROGRESS',
      startedAt: new Date('2025-11-30T16:10:00Z'),
      revision: 1,
      updatedBy: worker.id,
    },
  });
  await db.workOrder.update({
    where,
    data: {
      executionStatus: 'AWAITING_REVIEW',
      submittedAt: new Date('2025-11-30T16:20:00Z'),
      responses: {},
      revision: 2,
    },
  });
  await db.workOrder.update({
    where,
    data: {
      executionStatus: 'UNDER_REVIEW',
      reviewerId: reviewer.id,
      reviewerClaimedAt: new Date('2025-11-30T16:30:00Z'),
      updatedBy: reviewer.id,
      revision: 3,
    },
  });
  const review = await readOverview(db, completedAt);
  assert.equal(review.counts.REVIEW, before.counts.REVIEW + 1n);
  assert.equal(review.workloads[0]!.below, before.workloads[0]!.below + 1);
  assert.equal(review.workloads[1]!.atLimit, before.workloads[1]!.atLimit + 1);
  const submission = await db.workOrderSubmission.findFirstOrThrow({ where: { workOrderId: id } });
  await db.workOrderReview.create({
    data: {
      submissionId: submission.id,
      reviewerId: reviewer.id,
      decision: 'APPROVE',
      finalizedAt: completedAt,
      finalizedById: reviewer.id,
    },
  });
  await db.workOrder.update({
    where,
    data: { executionStatus: 'COMPLETED', completedAt, revision: 4 },
  });
  const report = await readHistoricalReport(
    db,
    monthRange('2025-12', completedAt, zone),
    completedAt,
    zone,
  );
  assert.equal(report.completed, 1);
  assert.equal(report.averageDelay, 1);
  assert.equal(report.throughput.length, 6);
  assert.deepEqual(report.throughput.slice(-2), [
    { month: '2025-11', published: 2, completed: 0, cancelled: 0 },
    { month: '2025-12', published: 0, completed: 1, cancelled: 0 },
  ]);
}
