import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getServerSession } from 'next-auth';
import { revalidatePath } from 'next/cache';
import { submitReview } from '@/app/(protected)/(reviewer)/actions';
import { fetchHistoricalSubmission } from '@/app/(protected)/work-orders/actions';
import { readSession } from '@/lib/auth/session';
import { testDatabase } from '@/lib/test-database';
import { claimReview, executeWorkOrder } from './mutations';
import { finalizeReview, myReviewDraft, saveReviewDraft } from './review-drafts';
import { activeWork } from './workload';
import {
  availableReviewDetails,
  listAvailableReviews,
  listMyReviews,
  listMyWork,
  myReviewDetails,
  myReviewSubmission,
  myWorkDetails,
  myWorkExecution,
  workOrderDetails,
  reviewWorkload,
} from './queries';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('@/lib/auth/config', () => ({ options: {}, serverSession: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));
vi.mock('@/lib/db', () => ({
  get db() {
    return database.db;
  },
}));

const database = testDatabase();
const { db, close } = database;
afterAll(close);
afterEach(() => vi.unstubAllEnvs());
const worker = crypto.randomUUID();
const reviewer = crypto.randomUUID();
const other = crypto.randomUUID();
const admin = crypto.randomUUID();
const templateVersionId = crypto.randomUUID();
const ids = Array.from(
  { length: 17 },
  (_, i) => '20000000-0000-4000-8000-' + String(17 - i).padStart(12, '0'),
);
const signIn = async (sub: string, version = 0) => {
  vi.mocked(getServerSession).mockResolvedValue(
    await readSession(db, { sub, started: Date.now(), version }),
  );
};
beforeEach(async () => {
  vi.stubEnv('REVIEWER_RECOMMENDED_ACTIVE_ORDERS', undefined);
  await signIn(reviewer);
});

beforeAll(async () => {
  await db.user.createMany({
    data: [worker, reviewer, other, admin].map((id) => ({
      id,
      name: id === worker ? 'Zelda' : 'Test',
      email: id + '@example.org',
      passwordHash: 'unused',
      role:
        id === worker
          ? ('WORKER' as const)
          : id === admin
            ? ('ADMIN' as const)
            : ('REVIEWER' as const),
    })),
  });
  const field = crypto.randomUUID();
  const photo = crypto.randomUUID();
  await db.workOrderTemplate.create({
    data: {
      createdBy: admin,
      updatedBy: admin,
      publishedNameKey: 'inspection',
      versions: {
        create: {
          id: templateVersionId,
          name: 'Inspection',
          version: 1,
          publishedBy: admin,
          definition: {
            schemaVersion: 1,
            fields: [
              { id: field, label: 'Reading', type: 'input', required: true },
              {
                id: photo,
                label: 'Photo',
                type: 'file',
                allowedTypes: ['png'],
                maxSizeBytes: 100,
                required: false,
              },
            ],
          },
        },
      },
    },
  });
  // 0–10 in the pool, 11–14 assigned to this reviewer, 15 to another, 16 in progress.
  for (const [i, id] of ids.entries()) {
    const now = new Date(Date.UTC(2026, 0, i + 1));
    const where = { id };
    const revision = { increment: 1 };
    await db.workOrder.create({
      data: {
        id,
        templateVersionId,
        createdBy: admin,
        updatedBy: admin,
        referenceNumber: 'WO-202601-' + String(i + 1).padStart(6, '0'),
        title: 'Pump ' + i,
        priority: i === 3 || i === 7 ? 'URGENT' : 'NORMAL',
        instructions: 'Check valve',
        targetAsset: 'Motor',
        location: 'Depot',
        latitude: -6.2,
        longitude: 106.82,
        status: 'PUBLISHED',
        publishedAt: now,
        firstPublishedAt: now,
        claimedAt: now,
        assignedToId: worker,
      },
    });
    await db.workOrder.update({
      where,
      data: { executionStatus: 'IN_PROGRESS', startedAt: now, revision },
    });
    if (i === 16) continue;
    if (i === 3 || i === 11)
      await db.workOrderEvidence.create({
        data: {
          workOrderId: id,
          fieldId: photo,
          uploadedBy: worker,
          originalName: 'private-file.png',
          mediaType: 'image/png',
          sizeBytes: 20,
          sha256: 'a'.repeat(64),
        },
      });
    await db.workOrder.update({
      where,
      data: {
        executionStatus: 'AWAITING_REVIEW',
        submittedAt: now,
        responses: { [field]: 'private-answer' },
        revision,
      },
    });
    if (i < 11) continue;
    await db.workOrder.update({
      where,
      data: {
        executionStatus: 'UNDER_REVIEW',
        reviewerId: i === 15 ? other : reviewer,
        reviewerClaimedAt: now,
        revision,
      },
    });
    if (i === 15) continue;
    const submission = await db.workOrderSubmission.findFirstOrThrow({
      where: { workOrderId: id },
    });
    await db.workOrderReview.create({
      data: {
        submissionId: submission.id,
        reviewerId: reviewer,
        remarks: 'private-remarks',
        decision: i === 14 ? 'APPROVE' : 'REQUEST_REVISION',
        finalizedAt: i === 11 ? null : now,
        finalizedById: i === 11 ? null : reviewer,
      },
    });
    if (i === 11) continue;
    if (i === 14) {
      await db.workOrder.update({
        where,
        data: { executionStatus: 'COMPLETED', completedAt: now, revision },
      });
      continue;
    }
    await db.workOrder.update({ where, data: { executionStatus: 'REVISION_REQUESTED', revision } });
    await db.workOrder.update({
      where,
      data: { responses: { [field]: 'worker correction' }, draftSavedAt: now, revision },
    });
    if (i === 13)
      await db.workOrder.update({
        where,
        data: { executionStatus: 'UNDER_REVIEW', submittedAt: now, revision },
      });
  }
});

it('authorizes directory reads and claims before parsing input', async () => {
  const reads = [
    () => myReviewDraft(null),
    () => saveReviewDraft(null),
    () => finalizeReview(null),
    () => submitReview(null),
    () => myReviewSubmission(null),
    () => claimReview(null),
    () => listAvailableReviews(null),
    () => listMyReviews(null),
    () => availableReviewDetails(null),
    () => myReviewDetails(null),
    reviewWorkload,
  ];
  for (const sub of [worker, admin]) {
    const account = await db.user.findUniqueOrThrow({ where: { id: sub } });
    await signIn(sub, account.sessionVersion);
    for (const read of reads) await expect(read()).rejects.toThrow('/dashboard');
  }
  await signIn(reviewer, 1);
  for (const read of reads) await expect(read()).rejects.toThrow('/login');
  vi.mocked(getServerSession).mockResolvedValue({
    purpose: 'PASSWORD_CHANGE',
    expires: '',
    deadline: Date.now() + 60000,
  });
  for (const read of reads) await expect(read()).rejects.toThrow('/change-password');
});

it('limits submitted forms to the assigned reviewer and the current immutable attempt', async () => {
  const load = (i: number, number = 1) => myReviewSubmission({ id: ids[i], number });
  for (const i of [3, 13, 14, 15, 16]) expect(await load(i)).toBeNull();
  const form = await load(11);
  expect(form).toMatchObject({
    number: 1,
    templateVersion: { name: 'Inspection', version: 1 },
    evidence: [{ originalName: 'private-file.png' }],
  });
  expect(JSON.stringify(form)).not.toMatch(/private-remarks|uploadedBy|sha256|reviewerId/);
  expect(Object.values((await load(12))!.responses)).toEqual(['private-answer']);
  expect(Object.values((await load(13, 2))!.responses)).toEqual(['worker correction']);
  await expect(load(11, 0)).rejects.toThrow();
  await expect(
    myReviewSubmission({ id: ids[11], number: 1, reviewerId: reviewer }),
  ).rejects.toThrow();
  await signIn(other);
  expect(await load(11)).toBeNull();
});

it('orders eligible submissions by priority then oldest first and pages after filtering', async () => {
  const list = await listAvailableReviews();
  expect(list.total).toBe(11);
  expect(list.rows).toHaveLength(10);
  expect(list.rows.slice(0, 3).map((row) => row.id)).toEqual([ids[3], ids[7], ids[0]]);
  expect(await listAvailableReviews({ page: 99, search: 'Zelda' })).toMatchObject({
    page: 2,
    total: 11,
    rows: [{ id: ids[10] }],
  });
  expect(
    await listAvailableReviews({
      priority: 'URGENT',
      search: 'Motor',
      sort: 'submittedAt',
      order: 'desc',
    }),
  ).toMatchObject({ total: 2, rows: [{ id: ids[7] }, { id: ids[3] }] });
  expect(await availableReviewDetails(ids[11])).toBeNull();
  expect(await availableReviewDetails(ids[16])).toBeNull();
  expect(await myReviewDetails(ids[3])).toBeNull();
  const details = await availableReviewDetails(ids[3]);
  expect(details).toMatchObject({
    assignedName: 'Zelda',
    templateName: 'Inspection',
    submissionNumber: 1,
    submittedAt: expect.any(Date),
    instructions: 'Check valve',
  });
  expect(Object.keys(details!).sort()).toEqual(
    [
      'assignedName',
      'dueDate',
      'executionStatus',
      'id',
      'instructions',
      'latitude',
      'location',
      'longitude',
      'priority',
      'referenceNumber',
      'reviewerClaimedAt',
      'revision',
      'startedAt',
      'submissionNumber',
      'submittedAt',
      'targetAsset',
      'templateName',
      'title',
      'version',
    ].sort(),
  );
  for (const search of ['private-answer', 'private-file', 'private-remarks']) {
    expect((await listAvailableReviews({ search })).total).toBe(0);
    expect((await listMyReviews({ search })).total).toBe(0);
  }
});

it.each(['number', 'template version'])(
  'excludes snapshots with a mismatched %s from both review directories',
  async (mismatch) => {
    await database.onPeer(async () => {
      const peer = database.db;
      // Shadow immutable snapshots only on this connection. Keep the real triggers intact.
      await peer.$executeRaw`CREATE TEMP TABLE WorkOrderSubmission AS
      SELECT workOrderId, number, templateVersionId, submittedBy FROM main.WorkOrderSubmission`;
      const available = ids[0]!;
      const assigned = ids[13]!;
      expect((await listAvailableReviews()).total).toBe(11);
      expect((await listMyReviews()).total).toBe(3);
      expect(await availableReviewDetails(available)).toMatchObject({ submissionNumber: 1 });
      expect(await myReviewDetails(assigned)).toMatchObject({ submissionNumber: 2 });
      // Leave the assigned order's earlier snapshot available to catch stale matches.
      const changed = await peer.$executeRaw`UPDATE temp.WorkOrderSubmission
      SET number = number + ${mismatch === 'number' ? 1 : 0},
          templateVersionId = ${mismatch === 'number' ? templateVersionId : crypto.randomUUID()}
      WHERE (workOrderId = ${available} AND number = 1)
         OR (workOrderId = ${assigned} AND number = 2)`;
      expect(changed).toBe(2);
      expect((await listAvailableReviews()).total).toBe(10);
      expect(await listMyReviews()).toMatchObject({
        total: 2,
        rows: [{ id: ids[11] }, { id: ids[12] }],
      });
      expect(await availableReviewDetails(available)).toBeNull();
      expect(await myReviewDetails(assigned)).toBeNull();
    });
  },
);

it('returns site coordinates only in authorized review details', async () => {
  for (const details of [await availableReviewDetails(ids[3]), await myReviewDetails(ids[11])]) {
    expect(details).toMatchObject({ latitude: -6.2, longitude: 106.82 });
  }
  for (const list of [listAvailableReviews, listMyReviews]) {
    for (const search of ['', 'Pump']) {
      const { rows } = await list({ search });
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row).not.toHaveProperty('latitude');
        expect(row).not.toHaveProperty('longitude');
      }
    }
  }
});

it('keeps the oldest submission first within each priority across both review pool pages', async () => {
  const normal = [0, 1, 2, 4, 5, 6, 8, 9, 10];
  for (const order of ['asc', 'desc']) {
    const expected = (order === 'asc' ? [...normal, 3, 7] : [3, 7, ...normal]).map((i) => ids[i]);
    const filters = { sort: 'priority', order, search: 'sUbMiSsIoN #1' };
    const first = await listAvailableReviews(filters);
    const last = await listAvailableReviews({ ...filters, page: 2 });
    expect(first.total).toBe(11);
    expect(first.rows.map((row) => row.id)).toEqual(expected.slice(0, 10));
    expect(last.rows.map((row) => row.id)).toEqual(expected.slice(10));
  }
});

it('searches only the current submission and displayed review state for the assigned reviewer', async () => {
  for (const [search, expected] of [
    ['Submission #1', [ids[11], ids[12]]],
    ['Submission #2', [ids[13]]],
    ['Awaiting Worker Revision', [ids[12]]],
    ['Under Review', [ids[11]]],
  ] as const) {
    const list = await listMyReviews({ search });
    expect(list.rows.map((row) => row.id)).toEqual(expected);
    expect(list.total).toBe(expected.length);
  }
});

it('keeps assigned reviews private, distinguishes resubmissions and counts all actionable work', async () => {
  expect((await listMyReviews()).rows.map((row) => row.id)).toEqual(ids.slice(11, 14));
  for (const [index, reviewStatus] of [
    'UNDER_REVIEW',
    'REVISION_REQUESTED',
    'RESUBMITTED',
  ].entries()) {
    expect(await listMyReviews({ reviewStatus })).toMatchObject({
      total: 1,
      rows: [{ id: ids[11 + index] }],
    });
  }
  expect(await listMyReviews({ search: 'Resubmitted' })).toMatchObject({
    total: 1,
    rows: [{ submissionNumber: 2 }],
  });
  expect(await myReviewDetails(ids[14])).toBeNull();
  expect(await myReviewDetails(ids[15])).toBeNull();
  expect(JSON.stringify(await myReviewDetails(ids[11]))).not.toContain('private-');
  expect(await reviewWorkload()).toEqual({ active: 2, recommended: 5 });
  vi.stubEnv('REVIEWER_RECOMMENDED_ACTIVE_ORDERS', '1');
  expect(await reviewWorkload()).toEqual({ active: 2, recommended: 1 });
  await signIn(other);
  expect(await listMyReviews()).toMatchObject({ total: 1, rows: [{ id: ids[15] }] });
  expect(await myReviewDetails(ids[11])).toBeNull();
  expect(await reviewWorkload()).toEqual({ active: 1, recommended: 1 });
});

it('rejects invalid configuration, proximity, forged ownership and unsupported filters', async () => {
  for (const value of ['0', '-1', '1.5', '2147483647', '']) {
    vi.stubEnv('REVIEWER_RECOMMENDED_ACTIVE_ORDERS', value);
    await expect(reviewWorkload()).rejects.toThrow();
  }
  for (const input of [
    { reviewerId: other },
    { proximity: {} },
    { limit: 100 },
    { page: 0 },
    { sort: 'responses' },
    { search: 'x'.repeat(121) },
  ]) {
    await expect(listAvailableReviews(input)).rejects.toThrow();
    await expect(listMyReviews(input)).rejects.toThrow();
  }
  await expect(listAvailableReviews({ reviewStatus: 'all' })).rejects.toThrow();
  await expect(listMyReviews({ reviewStatus: 'COMPLETED' })).rejects.toThrow();
  await expect(availableReviewDetails('invalid')).rejects.toThrow();
});

it('excludes submissions by the same account after a role change', async () => {
  const user = await db.user.update({ where: { id: worker }, data: { role: 'REVIEWER' } });
  try {
    const current = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    await signIn(worker, current.sessionVersion);
    expect((await listAvailableReviews()).total).toBe(0);
    expect(await availableReviewDetails(ids[0])).toBeNull();
    expect((await claimReview({ id: ids[0], revision: 2 })).ok).toBe(false);
  } finally {
    await db.user.update({ where: { id: worker }, data: { role: 'WORKER' } });
  }
});

it('saves incomplete private feedback once and preserves the submission and workload', async () => {
  const address = { id: ids[13]!, number: 2 };
  const initial = await myReviewDraft(address);
  expect(initial?.draftSavedAt).toBeNull();
  const before = await myReviewSubmission(address);
  const fields = before!.templateVersion.definition.fields;
  const fieldComments = { [fields[0]!.id]: 'Review this reading', [fields[1]!.id]: 'Check photo' };
  const input = {
    ...address,
    submissionId: initial!.submissionId,
    revision: initial!.revision,
    content: { fieldComments, remarks: '', decision: 'REQUEST_REVISION' },
  };
  const result = await saveReviewDraft(input);
  expect(result).toMatchObject({
    ok: true,
    draft: { content: input.content, revision: input.revision + 1, draftSavedAt: expect.any(Date) },
  });
  expect(await saveReviewDraft(input)).toEqual(result);
  expect(await myReviewDraft(address)).toEqual(result.ok ? result.draft : null);
  expect(await myReviewSubmission(address)).toEqual(before);
  expect((await reviewWorkload()).active).toBe(2);
  expect(await db.workOrder.findUnique({ where: { id: address.id } })).toMatchObject({
    executionStatus: 'UNDER_REVIEW',
    reviewerId: reviewer,
    assignedToId: worker,
    revision: input.revision + 1,
  });
  expect(
    await db.workOrderHistory.findMany({
      where: { workOrderId: address.id, event: 'REVIEW_DRAFT_SAVED' },
    }),
  ).toMatchObject([
    { actorId: reviewer, revision: input.revision + 1, submissionId: input.submissionId },
  ]);
  await signIn(other);
  expect(await myReviewDraft(address)).toBeNull();
  expect((await saveReviewDraft(input)).ok).toBe(false);
  await signIn(admin);
  expect(JSON.stringify(await workOrderDetails(address.id))).not.toContain('Check photo');
  const historical = await fetchHistoricalSubmission(address);
  expect(historical?.review).toBeNull();
  expect(JSON.stringify(historical)).not.toContain('Check photo');
  const account = await db.user.findUniqueOrThrow({ where: { id: worker } });
  await signIn(worker, account.sessionVersion);
  expect(JSON.stringify(await myWorkExecution(address.id))).not.toContain('Review this reading');
});

it('prevents competing saves from overwriting the winning draft and rolls back failed history', async () => {
  const address = { id: ids[11]!, number: 1 };
  const draft = (await myReviewDraft(address))!;
  const request = { ...address, revision: draft.revision, submissionId: draft.submissionId };
  const inputs = ['first', 'second'].map((remarks) => ({
    ...request,
    content: { fieldComments: {}, remarks, decision: null },
  }));
  await db.$executeRaw`CREATE TRIGGER fail_draft BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='REVIEW_DRAFT_SAVED' BEGIN SELECT RAISE(ABORT,'failed'); END`;
  try {
    expect((await saveReviewDraft(inputs[0])).ok).toBe(false);
    expect(await myReviewDraft(address)).toEqual(draft);
  } finally {
    await db.$executeRaw`DROP TRIGGER fail_draft`;
  }
  const results = await Promise.all(inputs.map((input) => saveReviewDraft(input)));
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  const winner = results.find((r) => r.ok)!;
  expect(await myReviewDraft(address)).toEqual(winner.draft);
  const current = { ...request, revision: winner.draft.revision, content: winner.draft.content };
  expect(await saveReviewDraft(current)).toEqual(winner);
  expect(
    (
      await saveReviewDraft({
        ...current,
        content: { remarks: '', fieldComments: {}, decision: null },
      })
    ).ok,
  ).toBe(true);
  expect((await myReviewDraft(address))?.content).toEqual({
    remarks: '',
    fieldComments: {},
    decision: null,
  });
});

it('rejects malformed, oversized, foreign and stale draft commands without writing', async () => {
  const address = { id: ids[11]!, number: 1 };
  const draft = (await myReviewDraft(address))!;
  const request = {
    ...address,
    revision: draft.revision,
    submissionId: draft.submissionId,
    content: draft.content,
  };
  const field = (await myReviewSubmission(address))!.templateVersion.definition.fields[0]!.id;
  const invalid = [
    { remarks: 'x'.repeat(5001) },
    { remarks: 'bad\u0000text' },
    { decision: 'REJECT' },
    { fieldComments: { [field]: 'x'.repeat(2001) } },
    { fieldComments: { [crypto.randomUUID()]: 'x' } },
    { fieldComments: { [field]: false } },
    { responses: {} },
    { finalizedAt: new Date() },
  ];
  for (const change of invalid) {
    expect(
      (await saveReviewDraft({ ...request, content: { ...draft.content, ...change } })).ok,
    ).toBe(false);
  }
  for (const change of [
    { submissionId: crypto.randomUUID() },
    { revision: draft.revision + 1 },
    { number: 2 },
    { reviewerId: other },
  ]) {
    expect((await saveReviewDraft({ ...request, ...change })).ok).toBe(false);
  }
  for (const i of [3, 12, 14, 15, 16]) {
    const id = ids[i]!;
    expect(await myReviewDraft({ id, number: 1 })).toBeNull();
    expect((await saveReviewDraft({ ...request, id })).ok).toBe(false);
  }
  expect(await myReviewDraft(address)).toEqual(draft);
});

async function decisionRequest(id: string) {
  const where = { id };
  const { revision } = await db.workOrder.findUniqueOrThrow({ where });
  expect(await claimReview({ id, revision })).toMatchObject({ ok: true });
  const address = { id, number: 1 };
  const draft = (await myReviewDraft(address))!;
  return {
    ...address,
    submissionId: draft.submissionId,
    revision: draft.revision,
    content: { fieldComments: {}, remarks: '', decision: 'APPROVE' },
  };
}

it('approves once without a draft and rolls back the whole transition on audit failure', async () => {
  const id = ids[3]!;
  const request = await decisionRequest(id);
  const where = { id: request.submissionId };
  const snapshot = () =>
    db.workOrderSubmission.findUniqueOrThrow({ where, include: { evidence: true } });
  const before = await snapshot();
  expect(before.evidence).toHaveLength(1);
  const { active } = await reviewWorkload();
  await db.$executeRaw`CREATE TRIGGER fail_approval BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='REVIEW_APPROVED' BEGIN SELECT RAISE(ABORT,'failed'); END`;
  try {
    expect((await finalizeReview(request)).ok).toBe(false);
    expect(await db.workOrderReview.count({ where: { submissionId: request.submissionId } })).toBe(
      0,
    );
    expect(await myReviewDraft({ id, number: 1 })).toMatchObject({ revision: request.revision });
  } finally {
    await db.$executeRaw`DROP TRIGGER fail_approval`;
  }
  const result = await finalizeReview(request);
  expect(result).toMatchObject({ ok: true, finalizedAt: expect.any(Date) });
  expect(await finalizeReview(request)).toEqual(result);
  expect((await saveReviewDraft(request)).ok).toBe(false);
  const review = await db.workOrderReview.findUniqueOrThrow({
    where: { submissionId: request.submissionId },
  });
  expect(review).toMatchObject({
    decision: 'APPROVE',
    draftSavedAt: null,
    finalizedAt: expect.any(Date),
  });
  expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
    executionStatus: 'COMPLETED',
    completedAt: review.finalizedAt,
    revision: request.revision + 1,
    assignedToId: worker,
    reviewerId: reviewer,
  });
  expect(
    await db.workOrderHistory.findMany({ where: { workOrderId: id, event: 'REVIEW_APPROVED' } }),
  ).toMatchObject([
    {
      actorId: reviewer,
      submissionId: request.submissionId,
      revision: request.revision + 1,
      createdAt: review.finalizedAt,
    },
  ]);
  expect(await snapshot()).toEqual(before);
  expect((await reviewWorkload()).active).toBe(active - 1);
  expect(await myReviewDetails(id)).toBeNull();
});

it('requires a current authorized decision and returns the same pair for correction', async () => {
  const id = ids[4]!;
  const request = await decisionRequest(id);
  const submissionId = request.submissionId;
  const snapshot = await db.workOrderSubmission.findUniqueOrThrow({ where: { id: submissionId } });
  const field = Object.keys(snapshot.responses as object)[0]!;
  const content = {
    decision: 'REQUEST_REVISION',
    remarks: 'Check the reading',
    fieldComments: { [field]: 'Verify units' },
  };
  for (const change of [
    { decision: null },
    { remarks: ' \t\n\u00a0' },
    { remarks: 'x'.repeat(5001) },
    { fieldComments: { [crypto.randomUUID()]: 'foreign' } },
    { finalizedAt: new Date() },
  ]) {
    expect((await finalizeReview({ ...request, content: { ...content, ...change } })).ok).toBe(
      false,
    );
  }
  await signIn(other);
  expect((await finalizeReview(request)).ok).toBe(false);
  await signIn(reviewer);
  expect((await saveReviewDraft(request)).ok).toBe(true);
  expect((await finalizeReview(request)).ok).toBe(false);
  const current = { ...request, revision: request.revision + 1, content };
  for (const change of [
    { submissionId: crypto.randomUUID() },
    { number: 2 },
    { revision: current.revision + 1 },
  ]) {
    expect((await finalizeReview({ ...current, ...change })).ok).toBe(false);
  }
  const workerCount = () => db.workOrder.count({ where: { ...activeWork, assignedToId: worker } });
  const count = await workerCount();
  const { active } = await reviewWorkload();
  const result = await finalizeReview(current);
  expect(result.ok).toBe(true);
  expect(await finalizeReview(current)).toEqual(result);
  expect((await finalizeReview({ ...current, content: request.content })).ok).toBe(false);
  expect(await db.workOrderReview.findUnique({ where: { submissionId } })).toMatchObject({
    ...content,
    finalizedAt: expect.any(Date),
    draftSavedAt: expect.any(Date),
  });
  expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
    executionStatus: 'REVISION_REQUESTED',
    assignedToId: worker,
    reviewerId: reviewer,
    completedAt: null,
  });
  expect(
    await db.workOrderHistory.count({
      where: { submissionId, event: 'REVISION_REQUESTED', actorId: reviewer },
    }),
  ).toBe(1);
  expect(await workerCount()).toBe(count + 1);
  expect((await reviewWorkload()).active).toBe(active - 1);
  // Simulate the later worker resubmission via the existing snapshot trigger.
  await db.workOrder.update({
    where: { id },
    data: { executionStatus: 'UNDER_REVIEW', submittedAt: new Date(), revision: { increment: 1 } },
  });
  expect((await finalizeReview(current)).ok).toBe(false);
  expect(await myReviewDraft({ id, number: 2 })).toMatchObject({
    content: { decision: null, remarks: '', fieldComments: {} },
  });
  expect(await workerCount()).toBe(count);
  expect((await reviewWorkload()).active).toBe(active);
});

it('commits just one of two competing decisions', async () => {
  const request = await decisionRequest(ids[5]!);
  const results = await Promise.all([
    finalizeReview(request),
    finalizeReview({
      ...request,
      content: { ...request.content, decision: 'REQUEST_REVISION', remarks: 'Check units' },
    }),
  ]);
  expect(results.filter((result) => result.ok)).toHaveLength(1);
  expect(
    await db.workOrderHistory.count({
      where: {
        submissionId: request.submissionId,
        event: { in: ['REVIEW_APPROVED', 'REVISION_REQUESTED'] },
      },
    }),
  ).toBe(1);
});

it('keeps finalized feedback with editable corrections and protects the reviewed snapshot', async () => {
  const id = ids[6]!;
  const request = await decisionRequest(id);
  const address = { id, number: 1 };
  const original = (await myReviewSubmission(address))!;
  const field = Object.keys(original.responses)[0]!;
  const content = {
    decision: 'REQUEST_REVISION',
    remarks: 'Check the meter',
    fieldComments: { [field]: 'Include units' },
  };
  const account = await db.user.findUniqueOrThrow({ where: { id: worker } });
  const command = { id, action: 'saveDraft', revision: request.revision, responses: {} };
  await signIn(worker, account.sessionVersion);
  expect((await executeWorkOrder(command)).ok).toBe(false);
  expect((await myWorkExecution(id))?.feedback).toBeNull();
  await signIn(reviewer);
  expect((await finalizeReview({ ...request, content })).ok).toBe(true);
  await signIn(worker, account.sessionVersion);
  const feedback = { reason: content.remarks, comments: content.fieldComments };
  const returned = (await myWorkExecution(id))!;
  expect(returned).toMatchObject({
    feedback,
    responses: original.responses,
    executionStatus: 'REVISION_REQUESTED',
  });
  expect(
    (await listMyWork({ executionStatus: 'REVISION_REQUESTED' })).rows.some((row) => row.id === id),
  ).toBe(true);
  const save = { ...command, revision: returned.revision };
  expect(
    (await executeWorkOrder({ ...save, action: 'submit', responses: original.responses })).ok,
  ).toBe(false);
  const result = await executeWorkOrder(save);
  expect(result).toMatchObject({ ok: true, executionStatus: 'REVISION_REQUESTED' });
  expect(await executeWorkOrder(save)).toEqual(result);
  expect((await executeWorkOrder({ ...save, responses: original.responses })).ok).toBe(false);
  const reopened = (await myWorkExecution(id))!;
  expect(reopened.feedback).toEqual(feedback);
  expect(reopened.responses).toEqual({});
  expect(
    await db.workOrderHistory.count({
      where: { workOrderId: id, actorId: worker, event: 'RESPONSES_SAVED' },
    }),
  ).toBe(1);
  await signIn(reviewer);
  expect(await myReviewSubmission(address)).toEqual(original);
  expect(
    await db.workOrderReview.findUnique({ where: { submissionId: request.submissionId } }),
  ).toMatchObject(content);
});

it('resubmits twice to the same reviewer with one snapshot and audit per cycle', async () => {
  const id = ids[7]!;
  const initial = await decisionRequest(id);
  const account = await db.user.findUniqueOrThrow({ where: { id: worker } });
  const submissions = () =>
    db.workOrderSubmission.findMany({
      where: { workOrderId: id },
      orderBy: { number: 'asc' },
      include: { review: true, evidence: true },
    });
  const field = Object.keys((await submissions())[0]!.responses as object)[0]!;
  const workerCount = () => db.workOrder.count({ where: { ...activeWork, assignedToId: worker } });
  const baseline = await workerCount();
  const { active } = await reviewWorkload();
  for (const number of [1, 2]) {
    const draft = (await myReviewDraft({ id, number }))!;
    expect(draft.content).toEqual({ decision: null, fieldComments: {}, remarks: '' });
    const request = {
      id,
      number,
      submissionId: draft.submissionId,
      revision: draft.revision,
      content: {
        decision: 'REQUEST_REVISION',
        remarks: 'Correction ' + number,
        fieldComments: { [field]: 'Check ' + number },
      },
    };
    expect((await finalizeReview(request)).ok).toBe(true);
    const history = await submissions();
    expect((await reviewWorkload()).active).toBe(active - 1);
    expect(await workerCount()).toBe(baseline + 1);
    await signIn(worker, account.sessionVersion);
    const order = (await myWorkExecution(id))!;
    expect(order.feedback?.reason).toBe(request.content.remarks);
    const command = {
      id,
      revision: order.revision,
      action: 'resubmit',
      responses: { [field]: 'Corrected ' + number },
    };
    expect((await executeWorkOrder({ ...command, responses: {} })).ok).toBe(false);
    expect((await executeWorkOrder({ ...command, revision: initial.revision })).ok).toBe(false);
    if (number === 1) {
      await db.$executeRaw`CREATE TRIGGER fail_resubmit BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='RESUBMITTED_FOR_REVIEW' BEGIN SELECT RAISE(ABORT,'failed'); END`;
      try {
        expect((await executeWorkOrder(command)).ok).toBe(false);
        expect(await submissions()).toEqual(history);
        expect(await myWorkExecution(id)).toEqual(order);
      } finally {
        await db.$executeRaw`DROP TRIGGER fail_resubmit`;
      }
    }
    const [first, retry] = await Promise.all([
      executeWorkOrder(command),
      executeWorkOrder(command),
    ]);
    expect(first).toMatchObject({
      ok: true,
      executionStatus: 'UNDER_REVIEW',
      revision: order.revision + 1,
    });
    expect(retry).toEqual(first);
    expect((await executeWorkOrder({ ...command, responses: { [field]: 'other' } })).ok).toBe(
      false,
    );
    expect((await executeWorkOrder({ ...command, action: 'submit' })).ok).toBe(false);
    expect(await myWorkExecution(id)).toMatchObject({
      executionStatus: 'UNDER_REVIEW',
      responses: command.responses,
      feedback: null,
    });
    const all = await submissions();
    expect(all.slice(0, -1)).toEqual(history);
    expect(all).toHaveLength(number + 1);
    const latest = all.at(-1)!;
    expect(latest).toMatchObject({
      responses: command.responses,
      review: null,
      submittedBy: worker,
      number: number + 1,
    });
    expect(
      await db.workOrderHistory.findMany({
        where: { submissionId: latest.id, event: 'RESUBMITTED_FOR_REVIEW' },
      }),
    ).toMatchObject([{ actorId: worker, revision: latest.revision }]);
    await signIn(reviewer);
    expect((await finalizeReview(request)).ok).toBe(false);
    expect(await availableReviewDetails(id)).toBeNull();
    expect(
      (await listMyReviews({ reviewStatus: 'RESUBMITTED' })).rows.some((row) => row.id === id),
    ).toBe(true);
    expect((await reviewWorkload()).active).toBe(active);
    expect(await workerCount()).toBe(baseline);
  }
  const last = (await myReviewDraft({ id, number: 3 }))!;
  expect(
    (
      await finalizeReview({
        ...initial,
        number: 3,
        submissionId: last.submissionId,
        revision: last.revision,
      })
    ).ok,
  ).toBe(true);
  expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
    executionStatus: 'COMPLETED',
    submissionNumber: 3,
    assignedToId: worker,
    reviewerId: reviewer,
  });
  expect((await reviewWorkload()).active).toBe(active - 1);
  expect(await workerCount()).toBe(baseline);
  await signIn(admin);
  const details = await workOrderDetails(id);
  expect(details).toMatchObject({
    reviewer: { name: 'Test' },
    completedAt: expect.any(Date),
    reviewerClaimedAt: expect.any(Date),
  });
  expect(
    details?.history
      .filter((h) => h.event === 'RESUBMITTED_FOR_REVIEW')
      .map((h) => h.submission?.number),
  ).toEqual([3, 2]);
  expect(JSON.stringify(details)).not.toMatch(/Corrected 1|Correction 2|Check 1/);
  for (const number of [1, 2, 3]) {
    const item = await fetchHistoricalSubmission({ id, number });
    expect(item?.responses[field]).toBe(
      number === 1 ? 'private-answer' : 'Corrected ' + (number - 1),
    );
    expect(item?.review).toMatchObject(
      number === 3
        ? { decision: 'APPROVE', comments: {} }
        : {
            decision: 'REQUEST_REVISION',
            remarks: 'Correction ' + number,
            comments: { [field]: 'Check ' + number },
          },
    );
  }
});

it('restricts historical reads to administrators and excludes drafts, corrections and storage details', async () => {
  const address = { id: ids[11]!, number: 1 };
  await expect(fetchHistoricalSubmission(address)).rejects.toThrow('/dashboard');
  const account = await db.user.findUniqueOrThrow({ where: { id: worker } });
  await signIn(worker, account.sessionVersion);
  await expect(fetchHistoricalSubmission(address)).rejects.toThrow('/dashboard');
  await signIn(admin, 1);
  await expect(fetchHistoricalSubmission(address)).rejects.toThrow('/login');
  await signIn(admin);
  await expect(fetchHistoricalSubmission({ ...address, number: 0 })).rejects.toThrow();
  await expect(fetchHistoricalSubmission({ ...address, review: true })).rejects.toThrow();
  expect(await fetchHistoricalSubmission({ ...address, number: 2 })).toBeNull();
  const snapshot = await fetchHistoricalSubmission(address);
  expect(snapshot).toMatchObject({
    worker: 'Zelda',
    review: null,
    templateVersion: { version: 1 },
  });
  expect(snapshot?.evidence).toMatchObject([
    { originalName: 'private-file.png', mediaType: 'image/png', uploadedAt: expect.any(Date) },
  ]);
  expect(JSON.stringify(snapshot)).not.toMatch(
    /sha256|uploadedBy|storagePath|draftSavedAt|private-remarks/,
  );
  const returned = await fetchHistoricalSubmission({ id: ids[12]!, number: 1 });
  expect(Object.values(returned!.responses)).toEqual(['private-answer']);
  expect(returned?.review?.decision).toBe('REQUEST_REVISION');
});

it.each(['APPROVE', 'REQUEST_REVISION'])(
  'refreshes active queues only after a successful %s action',
  async (decision) => {
    const approved = decision === 'APPROVE';
    const id = approved ? ids[8]! : ids[9]!;
    const request = await decisionRequest(id);
    const content = { ...request.content, decision, remarks: approved ? '' : 'Verify the reading' };
    vi.mocked(revalidatePath).mockClear();
    expect((await submitReview({ ...request, content: { ...content, decision: null } })).ok).toBe(
      false,
    );
    expect(
      (
        await submitReview({
          ...request,
          content: { ...content, decision: 'REQUEST_REVISION', remarks: '  ' },
        })
      ).ok,
    ).toBe(false);
    await signIn(other);
    expect((await submitReview({ ...request, content })).ok).toBe(false);
    expect(revalidatePath).not.toHaveBeenCalled();
    await signIn(reviewer);
    expect((await submitReview({ ...request, content })).ok).toBe(true);
    for (const path of [
      '/my-reviews',
      '/available-reviews',
      '/my-work',
      '/available-work',
      '/users',
      '/work-orders',
    ])
      expect(revalidatePath).toHaveBeenCalledWith(path);
    expect(await availableReviewDetails(id)).toBeNull();
    const search = 'Pump ' + (approved ? 8 : 9);
    expect((await listMyReviews({ search })).total).toBe(approved ? 0 : 1);
    const account = await db.user.findUniqueOrThrow({ where: { id: worker } });
    await signIn(worker, account.sessionVersion);
    expect((await listMyWork({ search })).total).toBe(approved ? 0 : 1);
    if (approved) {
      expect(await myWorkDetails(id)).toBeNull();
      expect(await myWorkExecution(id)).toBeNull();
    } else {
      expect(await myWorkExecution(id)).toMatchObject({ feedback: { reason: content.remarks } });
    }
  },
);
