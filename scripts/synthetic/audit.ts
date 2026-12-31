import assert from 'node:assert/strict';
import { expect, vi } from 'vitest';
import { overview } from '@/lib/dashboard/queries';
import { historicalPerformance } from '@/lib/dashboard/history';
import { publishSchema } from '@/lib/templates/validation';
import { readEvidence } from '@/lib/work-orders/evidence-storage';
import { validateResponses } from '@/lib/work-orders/responses';
import type { Prisma } from '@/generated/prisma/client';
import { profiles, type Profile } from './plan';

const minute = 60000;
const ref = (n: number, value: number) => ({
  referenceNumber: 'WO-202612-00000' + n,
  value: value * minute,
});
const expected = {
  completed: 6,
  reviewed: 6,
  measured: 6,
  firstPass: 0.5,
  averageRevisions: 1,
  revisions: [3, 1, 1, 1],
  execution: [1, 4, 1, 0, 0],
  averageExecution: 70 * minute,
  median: 60 * minute,
  shortest: ref(5, 30),
  longest: ref(1, 120),
  turnaround: {
    count: 6,
    average: 35 * minute,
    median: 30 * minute,
    shortest: ref(4, 15),
    longest: ref(2, 60),
  },
  completion: {
    count: 6,
    average: 815 * minute,
    median: 405 * minute,
    shortest: ref(1, 240),
    longest: { referenceNumber: 'WO-202611-000001', value: 3000 * minute },
  },
  deadlines: [3, 2],
  noDeadline: 1,
  onTime: 0.6,
  averageDelay: 21600001,
  latest: { referenceNumber: 'WO-202611-000001', value: 36000001 },
  most: { referenceNumber: 'WO-202612-000004', value: 3 },
  throughput: [
    [1, 1, 0],
    [1, 1, 0],
    [1, 0, 1],
    [2, 1, 0],
    [1, 1, 0],
    [22, 6, 1],
  ].map(([published, completed, cancelled], i) => ({
    month: '2026-' + String(i + 7).padStart(2, '0'),
    published,
    completed,
    cancelled,
  })),
};
export async function baseline(time: number) {
  vi.setSystemTime(time);
  const { counts, pending } = await overview();
  return { ...Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, Number(v)])), pending };
}
export async function audit(
  tx: Prisma.TransactionClient,
  profile: Profile,
  time: number,
  before: Record<string, number>,
) {
  const fixed = profile === 'verification',
    scale = profile === 'performance' ? 10 : 1;
  const current = await baseline(time);
  const delta = Object.fromEntries(Object.entries(current).map(([k, v]) => [k, v - before[k]!]));
  expect(delta).toEqual(
    fixed
      ? { ACTIVE: 16, UNCLAIMED: 3, IN_EXECUTION: 7, REVIEW: 6, OVERDUE: 5, pending: 3 }
      : {
          ACTIVE: 285 * scale,
          UNCLAIMED: 80 * scale,
          IN_EXECUTION: 130 * scale,
          REVIEW: 75 * scale,
          OVERDUE: 65 * scale,
          pending: 20 * scale,
        },
  );
  if (fixed) {
    expect(await historicalPerformance('2026-12')).toMatchObject(expected);
    expect(await historicalPerformance('2026-10')).toMatchObject({
      completed: 1,
      reviewed: 0,
      measured: 0,
      turnaround: { count: 1 },
    });
    expect(await historicalPerformance('2026-08')).toMatchObject({ completed: 1, measured: 0 });
    expect(await historicalPerformance('2026-11')).toMatchObject({ averageDelay: 1 });
    expect((await overview()).workloads).toMatchObject([
      { below: 3, above: 1, atLimit: 1 },
      { below: 1, above: 1, atLimit: 1 },
    ]);
  }
  if (!fixed) {
    const report = await historicalPerformance(undefined);
    assert(report);
    for (const row of report.throughput) {
      const start = new Date(row.month + '-01T00:00:00+07:00');
      // Jakarta midnight falls on the preceding UTC date.
      const end = new Date(Date.UTC(+row.month.slice(0, 4), +row.month.slice(5, 7), 1, -7));
      const count = await tx.workOrder.count({
        where: {
          completedAt: { gte: start, lt: new Date(Math.min(+end, time + 1)) },
          executionStatus: 'COMPLETED',
          status: 'PUBLISHED',
          cancelledAt: null,
        },
      });
      assert.equal(row.completed, count);
    }
  }
  const users = await tx.user.findMany({
    where: { email: { startsWith: 'wfm.' + profile + '.' } },
    select: { id: true, email: true, role: true, isActive: true },
  });
  const p = profiles[profile];
  assert.equal(users.length, p.admins + p.workers + p.reviewers);
  const admins = users.filter((u) => u.role === 'ADMIN').map((u) => u.id);
  const templates = await tx.workOrderTemplateVersion.findMany({
    where: { publishedBy: { in: admins } },
    select: { name: true, id: true, version: true },
  });
  assert.equal(templates.length, p.templates + p.upgrades);
  const orders: { id: string; referenceNumber: string; state: string }[] = [];
  const states: Record<string, number> = {},
    requests: Record<string, number> = {};
  let evidenceBytes = 0,
    files = 0,
    cursor: string | undefined;
  for (;;) {
    const batch = await tx.workOrder.findMany({
      where: { createdBy: { in: admins } },
      orderBy: { id: 'asc' },
      take: 100,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      include: {
        templateVersion: true,
        assignments: { orderBy: { assignedAt: 'asc' } },
        assignmentRequests: true,
        evidence: true,
        submissions: {
          orderBy: { number: 'asc' },
          include: { review: true, evidence: { include: { evidence: true } } },
        },
        history: { orderBy: { createdAt: 'asc' } },
      },
    });
    for (const o of batch) {
      const state = o.cancelledAt
        ? 'CANCELLED'
        : o.status === 'DRAFT'
          ? 'DRAFT'
          : (o.executionStatus ?? (o.assignedToId ? 'CLAIMED' : 'UNCLAIMED'));
      states[state] = (states[state] ?? 0) + 1;
      orders.push({ id: o.id, referenceNumber: o.referenceNumber, state });
      assert(
        o.templateVersion.publishedAt <= o.createdAt &&
          o.createdAt <= o.updatedAt &&
          +o.updatedAt <= time,
      );
      const { definition } = publishSchema.parse({
        name: o.templateVersion.name,
        definition: o.templateVersion.definition,
      });
      assert(
        o.history.some((h) => h.event === 'CREATED') &&
          o.history.every(
            (h) => h.createdAt >= o.createdAt && +h.createdAt <= time && h.revision <= o.revision,
          ),
      );
      for (const role of ['WORKER', 'REVIEWER']) {
        const periods = o.assignments.filter((a) => a.role === role);
        let last = +o.createdAt;
        for (const a of periods) {
          assert(+a.assignedAt >= last && (!a.endedAt || a.endedAt >= a.assignedAt));
          last = a.endedAt ? +a.endedAt : Infinity;
        }
        const open = periods.find((a) => !a.endedAt);
        if (!o.completedAt && !o.cancelledAt)
          assert.equal(open?.userId ?? null, role === 'WORKER' ? o.assignedToId : o.reviewerId);
        for (const a of periods)
          assert(
            users.some((u) => u.id === a.userId && u.role === role && u.isActive) &&
              +a.assignedAt <= time &&
              (!a.endedAt || +a.endedAt <= time),
          );
        if (open)
          assert(
            open.userId === (role === 'WORKER' ? o.assignedToId : o.reviewerId) &&
              !o.completedAt &&
              !o.cancelledAt,
          );
      }
      for (const r of o.assignmentRequests) {
        requests[r.status] = (requests[r.status] ?? 0) + 1;
        const a = o.assignments.find((a) => a.id === r.assignmentId);
        assert(a && a.userId === r.requestedById && r.requestedAt >= a.assignedAt);
        assert(
          r.status === 'PENDING'
            ? !a.endedAt && !r.resolvedAt && !o.cancelledAt && !o.completedAt
            : r.resolvedAt && r.resolvedAt >= r.requestedAt,
        );
      }
      for (const e of o.evidence) {
        await readEvidence(e);
        files++;
        evidenceBytes += e.sizeBytes;
      }
      assert.equal(o.submissions.length, o.submissionNumber);
      for (const [index, s] of o.submissions.entries()) {
        assert(
          s.number === index + 1 &&
            s.templateVersionId === o.templateVersionId &&
            s.submittedAt >= o.createdAt &&
            +s.submittedAt <= time,
        );
        assert(
          validateResponses(
            definition,
            s.responses,
            s.evidence.map((e) => e.evidence),
            'submission',
          ).success,
        );
        const r = s.review;
        if (r?.finalizedAt)
          assert(
            r.finalizedAt >= s.submittedAt &&
              +r.finalizedAt <= time &&
              o.assignments.some(
                (a) =>
                  a.role === 'REVIEWER' &&
                  a.userId === r.finalizedById &&
                  a.assignedAt <= r.finalizedAt! &&
                  (!a.endedAt || a.endedAt >= r.finalizedAt!),
              ),
          );
        if (index + 1 < o.submissions.length)
          assert(
            r?.decision === 'REQUEST_REVISION' &&
              r.finalizedAt &&
              r.finalizedAt <= o.submissions[index + 1]!.submittedAt,
          );
      }
      const review = o.submissions.at(-1)?.review;
      assert.equal(state === 'COMPLETED', !!o.completedAt);
      if (state === 'REVISION_REQUESTED')
        assert(review?.decision === 'REQUEST_REVISION' && review.finalizedAt);
      if (state === 'AWAITING_REVIEW' || state === 'UNDER_REVIEW')
        assert(o.submissionNumber > 0 && !review?.finalizedAt);
      if (o.responses)
        assert(validateResponses(definition, o.responses, o.evidence, 'draft').success);
      if (o.completedAt)
        assert(review?.decision === 'APPROVE' && Number(review.finalizedAt) === +o.completedAt);
    }
    if (batch.length < 100) break;
    cursor = batch.at(-1)!.id;
  }
  assert.equal(files, p.files);
  assert.equal(orders.length, fixed ? 30 : 1000 * scale);
  const distribution = fixed
    ? [10, 2, 2, 3, 1, 1, 3, 2, 1, 5]
    : [650, 25, 40, 80, 20, 10, 65, 35, 45, 30].map((n) => n * scale);
  expect(
    [
      'COMPLETED',
      'CANCELLED',
      'DRAFT',
      'UNCLAIMED',
      'CLAIMED',
      'EN_ROUTE',
      'IN_PROGRESS',
      'REVISION_REQUESTED',
      'AWAITING_REVIEW',
      'UNDER_REVIEW',
    ].map((key) => states[key]),
  ).toEqual(distribution);
  assert.equal(requests.PENDING, delta.pending);
  return {
    evidenceBytes,
    users,
    templates,
    orders,
    states,
    requests,
    delta,
    current,
    expected: fixed ? expected : undefined,
  };
}
