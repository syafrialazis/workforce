import { expect, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { requireAdministrator, requireWorker, requireReviewer } from '@/lib/auth/authorization';
import { testOnProviders } from '@/lib/test-providers';
import { claimWorkOrder, claimReview, executeWorkOrder, manageWorkOrder } from './mutations';
import { finalizeReview } from './review-drafts';

let connections: { db: PrismaClient };
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({
  get db() {
    return connections.db;
  },
}));
vi.mock('@/lib/auth/authorization', () => ({
  requireAdministrator: vi.fn(),
  requireWorker: vi.fn(),
  requireReviewer: vi.fn(),
}));

testOnProviders(
  'commits one order, one submission and one final decision under contention',
  async (db, pool) => {
    connections = pool;
    async function account(role: 'ADMIN' | 'WORKER' | 'REVIEWER') {
      const { id } = await db.user.create({
        data: {
          role,
          name: role,
          email: role.toLowerCase() + '@contention.invalid',
          passwordHash: 'unused',
        },
      });
      return { id, version: 0, deadline: Date.now() + 60000 };
    }
    const admin = await account('ADMIN');
    const worker = await account('WORKER');
    const reviewer = await account('REVIEWER');
    vi.mocked(requireAdministrator).mockResolvedValue(admin);
    vi.mocked(requireWorker).mockResolvedValue(worker);
    vi.mocked(requireReviewer).mockResolvedValue(reviewer);
    const field = crypto.randomUUID();
    const version = await db.workOrderTemplateVersion.create({
      data: {
        template: {
          create: {
            publishedNameKey: 'concurrent reading',
            createdBy: admin.id,
            updatedBy: admin.id,
          },
        },
        publisher: { connect: { id: admin.id } },
        version: 1,
        name: 'Concurrent reading',
        definition: {
          schemaVersion: 1,
          fields: [{ type: 'input', id: field, label: 'Reading', required: true }],
        },
      },
    });
    const create = {
      action: 'createAndPublish',
      creationRequestId: crypto.randomUUID(),
      content: {
        title: 'Meter reading',
        templateId: version.templateId,
        templateVersionId: version.id,
        priority: 'NORMAL',
      },
    };
    const [first, retry] = await Promise.all([
      manageWorkOrder(create),
      pool.onPeer(() => manageWorkOrder(create)),
    ]);
    if (!first.ok || !('id' in first)) throw Error('Creation failed');
    expect(retry).toEqual(first);
    const { id } = first;
    expect(await db.workOrder.count({ where: { createdBy: admin.id } })).toBe(1);
    expect(await claimWorkOrder({ id, revision: 0 })).toMatchObject({ ok: true });
    expect(await executeWorkOrder({ action: 'start', id, revision: 1 })).toMatchObject({
      ok: true,
    });

    const submit = (value: string) =>
      executeWorkOrder({ action: 'submit', id, revision: 2, responses: { [field]: value } });
    const answers = await Promise.all([submit('17'), pool.onPeer(() => submit('23'))]);
    expect(answers.filter((r) => r.ok)).toHaveLength(1);
    const value = answers[0].ok ? '17' : '23';
    expect(await submit(value)).toMatchObject({ ok: true });
    const where = { workOrderId: id };
    const submissions = await db.workOrderSubmission.findMany({ where });
    expect(submissions).toMatchObject([
      { number: 1, submittedBy: worker.id, responses: { [field]: value }, revision: 3 },
    ]);
    const submissionId = submissions[0]!.id;
    expect(await claimReview({ id, revision: 3 })).toMatchObject({ ok: true });

    const decide = (decision: string) =>
      finalizeReview({
        id,
        number: 1,
        submissionId,
        revision: 4,
        content: { decision, remarks: 'Check reading', fieldComments: {} },
      });
    const [approval, revision] = await Promise.all([
      decide('APPROVE'),
      pool.onPeer(() => decide('REQUEST_REVISION')),
    ]);
    expect(approval.ok).not.toBe(revision.ok);
    const decision = approval.ok ? 'APPROVE' : 'REQUEST_REVISION';
    expect(await decide(decision)).toEqual(approval.ok ? approval : revision);
    const review = await db.workOrderReview.findUniqueOrThrow({ where: { submissionId } });
    expect(review).toMatchObject({
      decision,
      finalizedById: reviewer.id,
      finalizedAt: expect.any(Date),
    });
    const order = await db.workOrder.findUniqueOrThrow({ where: { id } });
    expect(order).toMatchObject({
      revision: 5,
      submissionNumber: 1,
      executionStatus: approval.ok ? 'COMPLETED' : 'REVISION_REQUESTED',
      completedAt: approval.ok ? review.finalizedAt : null,
      responses: { [field]: value },
    });
    const events = await db.workOrderHistory.findMany({
      where,
      select: { event: true },
      orderBy: { revision: 'asc' },
    });
    expect(events.map((row) => row.event).sort()).toEqual(
      [
        'CREATED',
        'PUBLISHED',
        'CLAIMED',
        'WORK_STARTED',
        'SUBMITTED_FOR_REVIEW',
        'REVIEW_CLAIMED',
        approval.ok ? 'REVIEW_APPROVED' : 'REVISION_REQUESTED',
      ].sort(),
    );
  },
);
