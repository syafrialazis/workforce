import { readSheet } from 'read-excel-file/node';
import { exportRegister } from './register';
import { reportData } from './report/data';
import { historicalPerformance } from '@/lib/dashboard/history';
import Operations from '@/app/(protected)/dashboard/operations/page';
import { renderToStaticMarkup } from 'react-dom/server';
import { overview } from '@/lib/dashboard/queries';
import { cancelWorkOrder } from './cancellation';
import { exportWorkbook } from './export';
import { parseOrders } from './import/workbook';
import { exportSchema } from './validation';
import { amendWorkOrder } from './amendments';
import { DatabaseSync } from 'node:sqlite';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '@/generated/prisma/client';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { testDatabase } from '@/lib/test-database';
import {
  requireRole,
  requireAdministrator,
  requireAssignee,
  requireWorker,
  requireReviewer,
} from '@/lib/auth/authorization';
import { claimReview, claimWorkOrder, executeWorkOrder, manageWorkOrder } from './mutations';
import { approveAssignmentRequest, changeAssignment } from './assignments';
import {
  createAssignmentRequest,
  rejectAssignmentRequest,
  withdrawAssignmentRequest,
} from './assignment-requests';
import {
  selectedRequest,
  listAssignmentRequests,
  myAssignmentContext,
  myAssignmentRequests,
  nominationOptions,
  replacementOptions,
} from './assignment-request-queries';
import { finalizeReview, myReviewDraft, saveReviewDraft } from './review-drafts';
import { listUsers, userDetails } from '@/lib/users/queries';
import { administer, outstandingAssignments } from '@/lib/users/administration';
import { revisionOf } from '@/lib/users/issuance';
import { readSession } from '@/lib/auth/session';
import { activeReviews, activeWork, recommendedWorkload } from './workload';
import {
  availableWorkDetails,
  historicalSubmission,
  listAvailableReviews,
  listMyReviews,
  listAvailableWork,
  listEligibleTemplates,
  listWorkOrders,
  myWorkExecution,
  listMyWork,
  myWorkDetails,
  workOrderDetails,
  workerWorkload,
  availableReviewDetails,
  myReviewDetails,
  myReviewSubmission,
} from './queries';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({
  get db() {
    return connection.getStore() ?? db;
  },
}));
vi.mock('@/lib/auth/authorization', () => ({
  requireRole: vi.fn(),
  requireAdministrator: vi.fn(),
  requireAssignee: vi.fn(),
  requireWorker: vi.fn(),
  requireReviewer: vi.fn(),
}));
const { db, file, close } = testDatabase();
const connection = new AsyncLocalStorage<PrismaClient>();
afterAll(close);
const actor = { id: crypto.randomUUID(), version: 0, deadline: Date.now() + 600000 };
const admin = actor.id;
const definition = {
  schemaVersion: 1,
  fields: [{ type: 'input', id: crypto.randomUUID(), label: 'Reading', required: true }],
};
async function template(name: string) {
  const templateId = crypto.randomUUID();
  const templateVersionId = crypto.randomUUID();
  await db.workOrderTemplate.create({
    data: {
      id: templateId,
      publishedNameKey: name.toLowerCase(),
      createdBy: admin,
      updatedBy: admin,
      versions: {
        create: { id: templateVersionId, version: 1, name, publishedBy: admin, definition },
      },
    },
  });
  return { templateId, templateVersionId, title: 'Pump', priority: 'NORMAL' };
}
let base: Awaited<ReturnType<typeof template>>;
beforeAll(async () => {
  vi.mocked(requireAdministrator).mockResolvedValue(actor);
  await db.user.create({
    data: {
      id: admin,
      email: 'admin@example.org',
      passwordHash: 'unused',
      role: 'ADMIN',
      name: 'Admin',
    },
  });
  base = await template('General inspection');
});

async function claimant() {
  const { id } = await db.user.create({
    data: { name: 'Alex', email: crypto.randomUUID() + '@example.org', passwordHash: 'unused' },
  });
  return { ...actor, id };
}

it('authorizes the overview and matches the operational directory across ownership changes', async () => {
  vi.mocked(requireAdministrator).mockRejectedValueOnce(new Error('denied'));
  await expect(overview()).rejects.toThrow('denied');
  expect((await overview()).counts.ACTIVE).toBe(0n);
  await run(create());
  const expired = { ...base, dueDate: '2001-01-01' };
  const future = { ...base, dueDate: '2099-01-01' };
  await run(create(expired, 'createAndPublish'));
  const published = await run(create(future, 'createAndPublish'));
  await run({ action: 'unpublish', id: published.id, revision: 0 });
  await run({ action: 'publish', id: published.id, revision: 1, content: future });
  const republished = await db.workOrder.findUniqueOrThrow({ where: { id: published.id } });
  expect(
    new Date((await overview()).waiting.find((row) => row.id === published.id)!.since!),
  ).toEqual(republished.publishedAt);
  const { id } = await assignment();
  const before = await overview();
  expect(before.counts).toMatchObject({ ACTIVE: 3n, IN_EXECUTION: 1n, UNCLAIMED: 2n, OVERDUE: 1n });
  expect(before.upcoming.map((r) => r.dueDate)).toEqual(['2099-01-01']);
  expect((await changeAssignment(await releaseCommand(id))).ok).toBe(true);
  const data = await overview();
  const period = await db.workOrderAssignment.findFirstOrThrow({ where: { workOrderId: id } });
  expect(new Date(data.waiting.find((r) => r.id === id)!.since!)).toEqual(period.endedAt);
  for (const [status, count] of Object.entries(data.counts))
    expect((await listWorkOrders({ status })).total).toEqual(Number(count));
  expect(
    (await listWorkOrders({ status: 'UNCLAIMED', sort: 'availableSince', order: 'asc' })).rows.map(
      (r) => r.id,
    ),
  ).toEqual(data.waiting.map((r) => r.id));
  expect(data.workloads[0]?.below).toBe(1);
  const html = renderToStaticMarkup(
    await Operations({ searchParams: Promise.resolve({}), params: Promise.resolve({}) }),
  );
  expect(html).toContain('status=UPCOMING&amp;sort=dueDate&amp;direction=asc');
  expect(html).toContain('/work-orders?order=' + id);
  expect(html).toContain('No pending requests.');
});

it('keeps review responsibility separate from workload and limits administrative previews', async () => {
  vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', '1');
  vi.stubEnv('REVIEWER_RECOMMENDED_ACTIVE_ORDERS', '1');
  try {
    const { address, worker, reviewer } = await claimedAttempt();
    const request = await createPending(await requestFor(address.id, worker));
    await createPending(await requestFor(address.id, reviewer, 'REVIEWER'));
    const data = await overview();
    expect(data.pending).toBe(2);
    expect(data.requests.map((r) => r.id)).toEqual(
      (await listAssignmentRequests({ order: 'asc' })).rows.map((r) => r.id),
    );
    expect(await selectedRequest(request)).toMatchObject({ id: request, status: 'PENDING' });
    expect(await selectedRequest('bad')).toBeNull();
    expect(data.workloads[0]?.people).toEqual([]);
    expect(data.workloads[1]).toMatchObject({
      atLimit: 1,
      people: [{ id: reviewer.id, active: 1 }],
    });
    expect(data.counts.REVIEW).toBe(1n);
    expect(
      (
        await changeAssignment({
          ...(await releaseCommand(address.id)),
          expectedPendingId: request,
        })
      ).ok,
    ).toBe(true);
    const after = await overview();
    expect(after.counts.REVIEW).toBe(1n);
    expect(after.counts.UNCLAIMED).toBe(data.counts.UNCLAIMED + 1n);
    expect(after.requests.some((r) => r.id === request)).toBe(false);
    const tied = { ...base, dueDate: '2098-01-01' };
    for (let i = 0; i < 6; i++) await run(create(tied, 'createAndPublish'));
    const preview = await overview();
    expect(preview.waiting).toHaveLength(5);
    const upcoming = await listWorkOrders({ status: 'UPCOMING', sort: 'dueDate', order: 'asc' });
    expect(preview.upcoming).toHaveLength(5);
    expect(preview.upcoming.map((r) => r.id)).toEqual(upcoming.rows.slice(0, 5).map((r) => r.id));
  } finally {
    vi.unstubAllEnvs();
  }
});

it('matches worker capacity to active assignments and separates inactive responsibilities', async () => {
  vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', '1');
  try {
    const { worker } = await assignment();
    const at = (await overview()).workloads[0]!;
    expect(at.atLimit).toBe(1);
    await claimant();
    expect((await overview()).workloads[0]).toMatchObject({
      below: at.below + 1,
      atLimit: 1,
      people: at.people,
    });
    const { id } = await run(create(base, 'createAndPublish'));
    expect(
      (await claimWorkOrder({ id, revision: 0, acknowledgement: { active: 1, recommended: 1 } }))
        .ok,
    ).toBe(true);
    const above = (await overview()).workloads[0]!;
    expect(above.above).toBe(1);
    expect(above.people[0]?.active).toBe(
      await db.workOrder.count({ where: { ...activeWork, assignedToId: worker.id } }),
    );
    await db.user.update({ where: { id: worker.id }, data: { isActive: false } });
    expect((await overview()).workloads[0]).toMatchObject({ inactive: 1, above: 0, people: [] });
  } finally {
    vi.unstubAllEnvs();
  }
});

it('reconciles a finalized approval with its month, directory and recorded worker period', async () => {
  const prior = await historicalPerformance('2000-01');
  expect(prior?.completed).toBe(0);
  expect(prior?.throughput.map((m) => m.month)).toEqual([
    '1999-08',
    '1999-09',
    '1999-10',
    '1999-11',
    '1999-12',
    '2000-01',
  ]);
  const before = await historicalPerformance(undefined);
  const published = await run(create(base, 'createAndPublish'));
  await run({ action: 'unpublish', id: published.id, revision: 0 });
  expect((await historicalPerformance(undefined))!.throughput.at(-1)!.published).toBe(
    before!.throughput.at(-1)!.published + 1,
  );
  await run({ action: 'publish', id: published.id, revision: 1, content: base });
  expect((await cancelWorkOrder(cancelInput(published.id, 2))).ok).toBe(true);
  const { decision, address } = await claimedAttempt();
  expect(
    (await finalizeReview({ ...decision, content: { ...decision.content, decision: 'APPROVE' } }))
      .ok,
  ).toBe(true);
  const data = await historicalPerformance(undefined);
  expect(data).toMatchObject({
    completed: 1,
    reviewed: 1,
    measured: 1,
    firstPass: 1,
    averageRevisions: 0,
    dated: 0,
    onTime: null,
    shortest: { id: address.id },
  });
  expect(data?.throughput.at(-1)).toMatchObject({
    completed: data?.completed,
    published: before!.throughput.at(-1)!.published + 2,
    cancelled: before!.throughput.at(-1)!.cancelled + 1,
  });
  expect(data?.completion.count).toBe(1);
  expect(data?.turnaround.count).toBe(1);
  const status = 'COMPLETED';
  expect(
    (await listWorkOrders({ status, completedMonth: data!.range.month })).rows.map((r) => r.id),
  ).toEqual([address.id]);
  expect((await listWorkOrders({ status, completedMonth: '2000-01' })).total).toBe(0);
});

it('rejects malformed, unauthorized and stale claims and preserves a single claim on retry', async () => {
  const worker = await claimant();
  const { id } = await run(create(base, 'createAndPublish'));
  const request = { id, revision: 0 };
  const auth = vi.mocked(requireWorker);
  auth.mockResolvedValue(worker);
  auth.mockRejectedValueOnce(new Error('denied'));
  await expect(claimWorkOrder(null)).rejects.toThrow('denied');
  for (const change of [{ id: admin }, { version: 1 }, { deadline: 0 }]) {
    auth.mockResolvedValueOnce({ ...worker, ...change });
    expect((await claimWorkOrder(request)).ok).toBe(false);
  }
  for (const change of [
    { id: 'bad' },
    { revision: -1 },
    { revision: 1 },
    { assignedToId: admin },
  ]) {
    expect((await claimWorkOrder({ ...request, ...change })).ok).toBe(false);
  }
  await run({ action: 'unpublish', ...request });
  expect((await claimWorkOrder({ id, revision: 1 })).ok).toBe(false);
  await run({ action: 'publish', id, revision: 1, content: base });
  expect((await claimWorkOrder(request)).ok).toBe(false);
  const claim = { id, revision: 2 };
  expect(await claimWorkOrder(claim)).toMatchObject({ ok: true, alreadyAssigned: false });
  expect(await claimWorkOrder(claim)).toMatchObject({ ok: true, alreadyAssigned: true });
  const order = await workOrderDetails(id);
  expect(order).toMatchObject({
    assignedTo: { name: 'Alex' },
    assignedToId: worker.id,
    updatedBy: worker.id,
    revision: 3,
  });
  expect(order?.history.filter((event) => event.event === 'CLAIMED')).toMatchObject([
    { actor: { id: worker.id }, revision: 3, createdAt: order?.claimedAt },
  ]);
  expect((await listWorkOrders({ search: order?.referenceNumber })).rows[0]?.assignedName).toBe(
    'Alex',
  );
});

it.each(['another worker', 'same worker', 'unpublish'])(
  'serializes claims against %s on independent connections',
  async (race) => {
    const first = await claimant();
    const second = race === 'same worker' ? first : await claimant();
    const { id } = await run(create(base, 'createAndPublish'));
    const request = { id, revision: 0 };
    vi.mocked(requireWorker).mockResolvedValue(first).mockResolvedValueOnce(first);
    if (race !== 'unpublish') vi.mocked(requireWorker).mockResolvedValueOnce(second);
    const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
    try {
      await peer.$connect();
      const results = await Promise.all([
        claimWorkOrder(request),
        connection.run(peer, async () =>
          race === 'unpublish'
            ? manageWorkOrder({ ...request, action: 'unpublish' })
            : claimWorkOrder(request),
        ),
      ]);
      const order = await workOrderDetails(id);
      expect(order?.revision).toBe(1);
      expect(
        results.filter(
          (result) => result.ok && !('alreadyAssigned' in result && result.alreadyAssigned),
        ),
      ).toHaveLength(1);
      const events = order?.history.filter((event) => event.revision === 1);
      if (order?.status === 'DRAFT') {
        expect(race).toBe('unpublish');
        expect(order.assignedToId).toBeNull();
        expect(events).toMatchObject([{ event: 'UNPUBLISHED' }]);
      } else {
        expect(order?.assignedToId).toBe(results[0].ok ? first.id : second.id);
        expect(events).toMatchObject([{ event: 'CLAIMED', actor: { id: order?.assignedToId } }]);
      }
    } finally {
      await peer.$disconnect();
    }
  },
);

it('defaults to five and rejects malformed workload settings', () => {
  try {
    vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', undefined);
    expect(recommendedWorkload()).toBe(5);
    for (const invalid of ['', '0', '-1', '1.5', 'abc', '2147483647']) {
      vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', invalid);
      expect(recommendedWorkload).toThrow();
    }
  } finally {
    vi.unstubAllEnvs();
  }
});

it('rechecks concurrent claims and records only the first crossing with its actual workload', async () => {
  const worker = await claimant();
  vi.mocked(requireWorker).mockResolvedValue(worker);
  const requests: { id: string; revision: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const { id } = await run(create(base, 'createAndPublish'));
    requests.push({ id, revision: 0 });
  }
  const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
  vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', '1');
  try {
    await peer.$connect();
    const results = await Promise.all([
      claimWorkOrder(requests[0]),
      connection.run(peer, () => claimWorkOrder(requests[1])),
    ]);
    const acknowledgement = { active: 1, recommended: 1 };
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toEqual({ ok: false, warning: acknowledgement });
    const pending = requests[results[0].ok ? 1 : 0]!;
    expect(await workOrderDetails(pending.id)).toMatchObject({ assignedToId: null, revision: 0 });
    expect(
      await claimWorkOrder({ ...pending, acknowledgement: { active: 1, recommended: 2 } }),
    ).toEqual({ ok: false, warning: acknowledgement });
    expect((await claimWorkOrder({ ...pending, acknowledgement: true })).ok).toBe(false);
    const sqlite = new DatabaseSync(file);
    try {
      sqlite.exec(
        "CREATE TRIGGER fail_crossing BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='WORKLOAD_THRESHOLD_EXCEEDED' BEGIN SELECT RAISE(ABORT,'failed'); END",
      );
      expect((await claimWorkOrder({ ...pending, acknowledgement })).ok).toBe(false);
      expect(await workOrderDetails(pending.id)).toMatchObject({ assignedToId: null, revision: 0 });
    } finally {
      sqlite.exec('DROP TRIGGER fail_crossing');
      sqlite.close();
    }
    expect((await claimWorkOrder({ ...pending, acknowledgement })).ok).toBe(true);
    expect(await claimWorkOrder(pending)).toMatchObject({ alreadyAssigned: true });
    const updated = { active: 2, recommended: 1 };
    expect(await claimWorkOrder({ ...requests[2], acknowledgement })).toEqual({
      ok: false,
      warning: updated,
    });
    expect((await claimWorkOrder({ ...requests[2], acknowledgement: updated })).ok).toBe(true);
    const events = await db.workOrderHistory.findMany({ where: { actorId: worker.id } });
    expect(events.filter((e) => e.event === 'CLAIMED')).toHaveLength(3);
    expect(events.filter((e) => e.event === 'WORKLOAD_THRESHOLD_EXCEEDED')).toMatchObject([
      { workOrderId: pending.id, revision: 1, activeWorkload: 2, recommendedWorkload: 1 },
    ]);
    for (const search of ['Alex', 'High Workload', 'Active work orders: 3']) {
      vi.mocked(requireRole).mockResolvedValueOnce({
        id: admin,
        name: 'Admin',
        role: 'ADMIN',
        email: 'admin@example.org',
      });
      const list = await listUsers({ search, limit: 50 });
      expect(list.workload[worker.id]).toBe(3);
      expect(list.recommended).toBe(1);
    }
    expect((await userDetails(worker.id))?.workload).toEqual({ active: 3, recommended: 1 });
    expect((await userDetails(admin))?.workload).toBeNull();
  } finally {
    vi.unstubAllEnvs();
    await peer.$disconnect();
  }
});

it('rolls back assignment and history if the session expires before commit', async () => {
  const worker = await claimant();
  const { id } = await run(create(base, 'createAndPublish'));
  const deadline = vi.fn().mockReturnValueOnce(worker.deadline).mockReturnValue(0);
  vi.mocked(requireWorker).mockResolvedValueOnce({
    ...worker,
    get deadline() {
      return deadline();
    },
  });
  expect((await claimWorkOrder({ id, revision: 0 })).ok).toBe(false);
  expect(deadline).toHaveBeenCalledTimes(2);
  const order = await workOrderDetails(id);
  expect(order).toMatchObject({ assignedToId: null, claimedAt: null, revision: 0 });
  expect(order?.history.some((event) => event.event === 'CLAIMED')).toBe(false);
});

it('rolls back the entire claim when history fails', async () => {
  const worker = await claimant();
  vi.mocked(requireWorker).mockResolvedValue(worker);
  const { id } = await run(create(base, 'createAndPublish'));
  const sqlite = new DatabaseSync(file);
  try {
    sqlite.exec(
      "CREATE TRIGGER fail_claim BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='CLAIMED' BEGIN SELECT RAISE(ABORT,'failed'); END",
    );
    expect((await claimWorkOrder({ id, revision: 0 })).ok).toBe(false);
    expect(await workOrderDetails(id)).toMatchObject({
      assignedToId: null,
      claimedAt: null,
      revision: 0,
    });
  } finally {
    sqlite.exec('DROP TRIGGER fail_claim');
    sqlite.close();
  }
});
const create = (content: typeof base = base, action = 'create') => ({
  action,
  creationRequestId: crypto.randomUUID(),
  content,
});
async function run(command: unknown) {
  const result = await manageWorkOrder(command);
  if (!result.ok || !('revision' in result)) throw Error(JSON.stringify(result));
  return result;
}
async function reject(command: unknown) {
  expect(await manageWorkOrder(command)).toMatchObject({ ok: false });
}

async function registered(id: string) {
  const { referenceNumber } = await db.workOrder.findUniqueOrThrow({ where: { id } });
  const { file, count } = await exportRegister(
    exportSchema.parse({ search: referenceNumber }),
    admin,
  );
  expect(count).toBe(1);
  const [headers, values] = await readSheet(file, 'Work Orders');
  return Object.fromEntries(headers!.map((k, i) => [String(k), values![i]]));
}
it('tracks lifetime worker changes across release, reclaim and return', async () => {
  const { worker, id } = await assignment();
  for (const [index, user] of [worker, await claimant(), worker].entries()) {
    expect((await changeAssignment(await releaseCommand(id))).ok).toBe(true);
    expect(await registered(id)).toMatchObject({
      Worker: null,
      'Worker Assigned At': null,
      'Worker Changed': index < 2 ? 'No' : 'Yes',
    });
    vi.mocked(requireWorker).mockResolvedValue(user);
    expect((await claimWorkOrder({ id, revision: 2 + index * 2 })).ok).toBe(true);
    expect(await registered(id)).toMatchObject({
      Worker: expect.any(String),
      'Worker Assigned At': expect.any(Date),
      'Worker Changed': index ? 'Yes' : 'No',
      'Reviewer Changed': 'No',
    });
  }
});
async function assignment(title = base.title) {
  const worker = await claimant();
  vi.mocked(requireWorker).mockResolvedValue(worker);
  const { id } = await run(create({ ...base, title }, 'createAndPublish'));
  expect((await claimWorkOrder({ id, revision: 0 })).ok).toBe(true);
  return { worker, id };
}

async function releaseCommand(id: string, role: 'WORKER' | 'REVIEWER' = 'WORKER') {
  const period = await db.workOrderAssignment.findFirstOrThrow({
    where: { workOrderId: id, role, endedAt: null },
    select: { id: true, workOrder: { select: { revision: true } } },
  });
  return {
    id,
    revision: period.workOrder.revision,
    assignmentId: period.id,
    action: 'release',
    reason: ' Shift ended ',
  };
}

async function requestFor(id: string, user: typeof actor, role: 'WORKER' | 'REVIEWER' = 'WORKER') {
  vi.mocked(requireAssignee).mockResolvedValue({ ...user, role });
  const { assignmentId } = await releaseCommand(id, role);
  return {
    assignmentId,
    creationRequestId: crypto.randomUUID(),
    type: 'RELEASE',
    reason: ' Temporary absence ',
  };
}

async function createPending(input: unknown) {
  const result = await createAssignmentRequest(input);
  if (!result.ok) throw Error(result.message);
  return result.requestId;
}

it('validates request ownership, payloads, idempotency and private withdrawal history', async () => {
  const { worker, id } = await assignment();
  const other = await claimant();
  const input = await requestFor(id, worker);
  for (const extra of [
    { reason: ' ' },
    { reason: 'x'.repeat(2001) },
    { reason: 'a\0b' },
    { requestedById: other.id },
    { nominatedUserId: other.id },
    { type: 'REASSIGNMENT', nominatedUserId: worker.id },
    { type: 'REASSIGNMENT', nominatedUserId: admin },
  ]) {
    expect((await createAssignmentRequest({ ...input, ...extra })).ok).toBe(false);
  }
  for (const user of [other, { ...worker, version: 1 }, { ...worker, deadline: 0 }]) {
    vi.mocked(requireAssignee).mockResolvedValueOnce({ ...user, role: 'WORKER' });
    expect((await createAssignmentRequest(input)).ok).toBe(false);
  }
  const requestId = await createPending(input);
  expect(await createPending(input)).toBe(requestId);
  expect((await createAssignmentRequest({ ...input, reason: 'Moved' })).ok).toBe(false);
  expect(
    (await createAssignmentRequest({ ...input, creationRequestId: crypto.randomUUID() })).ok,
  ).toBe(false);
  expect(await myAssignmentContext(id)).toMatchObject({
    id: input.assignmentId,
    requests: [{ id: requestId, status: 'PENDING', reason: 'Temporary absence' }],
  });
  expect(await workerWorkload()).toMatchObject({ active: 1 });
  expect((await listMyWork()).rows).toMatchObject([
    { id, pendingRequest: 'RELEASE', executionStatus: null },
  ]);
  expect((await listMyWork({ sort: 'priority' })).rows).toMatchObject([
    { id, pendingRequest: 'RELEASE' },
  ]);
  expect((await workOrderDetails(id))?.revision).toBe(1);
  vi.mocked(requireAssignee).mockResolvedValue({ ...other, role: 'WORKER' });
  expect((await withdrawAssignmentRequest({ requestId })).ok).toBe(false);
  expect(await myAssignmentContext(id)).toBeNull();
  expect((await myAssignmentRequests()).total).toBe(0);
  await expect(myAssignmentRequests({ requestedById: worker.id })).rejects.toThrow();
  vi.mocked(requireAssignee).mockResolvedValue({ ...worker, role: 'WORKER' });
  for (let i = 0; i < 2; i++)
    expect((await withdrawAssignmentRequest({ requestId })).ok).toBe(true);
  expect((await listMyWork()).rows).toMatchObject([{ id, pendingRequest: null }]);
  expect((await myAssignmentRequests()).rows).toMatchObject([
    { status: 'WITHDRAWN', resolutionReason: 'Withdrawn by requester.' },
  ]);
  expect(await db.workOrderHistory.count({ where: { assignmentRequestId: requestId } })).toBe(2);
  expect((await rejectAssignmentRequest({ requestId, reason: 'Late' })).ok).toBe(false);
  expect(await createPending({ ...input, creationRequestId: crypto.randomUUID() })).not.toBe(
    requestId,
  );
});

it('allows approval after progress and requires a fresh workload acknowledgement for the selected replacement', async () => {
  const { worker, id } = await assignment();
  const { worker: next } = await assignment();
  const nominee = await claimant();
  await db.user.update({ where: { id: nominee.id }, data: { name: 'Unique nominee' } });
  vi.mocked(requireWorker).mockResolvedValue(worker);
  const input = await requestFor(id, worker);
  expect(
    await nominationOptions({ assignmentId: input.assignmentId, search: 'Unique nominee' }),
  ).toEqual([{ id: nominee.id, name: 'Unique nominee' }]);
  const requestId = await createPending({
    ...input,
    type: 'REASSIGNMENT',
    nominatedUserId: nominee.id,
  });
  vi.mocked(requireWorker).mockResolvedValueOnce(nominee);
  expect(await myWorkDetails(id)).toBeNull();
  expect((await administer(await deactivateCommand(nominee.id))).ok).toBe(true);
  expect((await executeWorkOrder({ id, revision: 1, action: 'start' })).ok).toBe(true);
  const search = (await workOrderDetails(id))!.referenceNumber;
  expect(await listAssignmentRequests({ search })).toMatchObject({
    total: 1,
    rows: [{ id: requestId, status: 'PENDING', workOrder: { revision: 2 } }],
  });
  expect(
    (await listAssignmentRequests({ search: 'UNIQUE NOMINEE', sort: 'nominee' })).rows.map(
      (row) => row.id,
    ),
  ).toContain(requestId);
  const approval = { requestId, revision: 2, reason: 'Approved coverage', replacementId: next.id };
  vi.mocked(requireAdministrator).mockResolvedValueOnce(worker);
  expect((await approveAssignmentRequest(approval)).ok).toBe(false);
  for (const extra of [
    { replacementId: undefined },
    { reason: ' ' },
    { revision: 1 },
    { replacementId: nominee.id },
  ]) {
    expect((await approveAssignmentRequest({ ...approval, ...extra })).ok).toBe(false);
  }
  vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', '1');
  try {
    const acknowledgement = { active: 1, recommended: 1 };
    expect(await approveAssignmentRequest(approval)).toEqual({
      ok: false,
      warning: acknowledgement,
    });
    expect((await listAssignmentRequests({ search })).total).toBe(1);
    for (let i = 0; i < 2; i++)
      expect((await approveAssignmentRequest({ ...approval, acknowledgement })).ok).toBe(true);
  } finally {
    vi.unstubAllEnvs();
  }
  expect(await workOrderDetails(id)).toMatchObject({
    revision: 3,
    assignedToId: next.id,
    executionStatus: null,
  });
  expect(await myAssignmentContext(id)).toBeNull();
  const mine = await myAssignmentRequests();
  expect(mine.rows).toMatchObject([{ status: 'APPROVED', resolutionReason: approval.reason }]);
  expect(mine.rows[0]!.workOrder).toEqual({ referenceNumber: search });
  expect((await listAssignmentRequests({ search })).total).toBe(0);
  expect((await listAssignmentRequests({ search, status: 'all' })).rows).toMatchObject([
    { nominatedUserId: nominee.id, status: 'APPROVED' },
  ]);
  expect(await db.workOrderHistory.count({ where: { assignmentRequestId: requestId } })).toBe(3);
});

it('shows only eligible replacements and projects the active workload for each role', async () => {
  const { worker: next } = await assignment();
  const { reviewer: other } = await claimedAttempt();
  const {
    address: { id },
    worker,
    decision,
  } = await claimedAttempt();
  const lookup = async (role: 'WORKER' | 'REVIEWER', candidate: string) => {
    const { assignmentId } = await releaseCommand(id, role);
    const user = await db.user.findUniqueOrThrow({ where: { id: candidate } });
    return replacementOptions({ assignmentId, search: user.email });
  };
  vi.mocked(requireAdministrator).mockRejectedValueOnce(new Error('denied'));
  await expect(lookup('WORKER', next.id)).rejects.toThrow('denied');
  vi.mocked(requireAdministrator).mockRejectedValueOnce(new Error('denied'));
  await expect(listAssignmentRequests()).rejects.toThrow('denied');
  expect(await lookup('WORKER', worker.id)).toEqual([]);
  expect(await lookup('WORKER', other.id)).toEqual([]);
  expect(await lookup('WORKER', next.id)).toMatchObject([{ id: next.id, active: 1, projected: 1 }]);
  expect(await lookup('REVIEWER', other.id)).toMatchObject([
    { id: other.id, active: 1, projected: 2 },
  ]);
  expect((await finalizeReview(decision)).ok).toBe(true);
  expect(await lookup('WORKER', next.id)).toMatchObject([{ id: next.id, active: 1, projected: 2 }]);
  expect(await lookup('REVIEWER', other.id)).toMatchObject([
    { id: other.id, active: 1, projected: 1 },
  ]);
  await db.user.update({ where: { id: next.id }, data: { isActive: false } });
  expect(await lookup('WORKER', next.id)).toEqual([]);
});

it('requires the pending request shown at direct confirmation and keeps the resulting history', async () => {
  const { id, worker } = await assignment();
  const command = await releaseCommand(id);
  const requestId = await createPending(await requestFor(id, worker));
  expect((await changeAssignment({ ...command, expectedPendingId: null })).ok).toBe(false);
  expect((await changeAssignment({ ...command, expectedPendingId: crypto.randomUUID() })).ok).toBe(
    false,
  );
  expect((await workOrderDetails(id))?.assignments).toMatchObject([
    { requests: [{ id: requestId }] },
  ]);
  expect((await changeAssignment({ ...command, expectedPendingId: requestId })).ok).toBe(true);
  const details = await workOrderDetails(id);
  expect(details?.assignments).toMatchObject([
    { requests: [], endReason: 'RELEASED', endedBy: { id: admin }, user: { id: worker.id } },
  ]);
  expect(details?.history.find((event) => event.event === 'ASSIGNMENT_RELEASED')).toMatchObject({
    assignmentReason: command.reason.trim(),
    assignment: { role: 'WORKER', user: { id: worker.id } },
  });
  expect(
    await replacementOptions({ assignmentId: command.assignmentId, search: 'Alex' }),
  ).toBeNull();
  expect(
    (
      await listAssignmentRequests({
        search: details!.referenceNumber,
        status: 'INVALIDATED',
        type: 'RELEASE',
        role: 'WORKER',
      })
    ).rows,
  ).toMatchObject([{ id: requestId, resolvedById: admin }]);
});

it('keeps both requests pending across revision and invalidates both on completion', async () => {
  const {
    worker,
    reviewer,
    address: { id },
    decision,
  } = await claimedAttempt();
  await createPending(await requestFor(id, worker));
  await createPending(await requestFor(id, reviewer, 'REVIEWER'));
  expect((await finalizeReview(decision)).ok).toBe(true);
  const revision = decision.revision + 1;
  expect(
    (
      await executeWorkOrder({
        id,
        revision,
        action: 'resubmit',
        responses: { [definition.fields[0]!.id]: 'Corrected' },
      })
    ).ok,
  ).toBe(true);
  expect(
    await db.workOrderAssignmentRequest.count({ where: { workOrderId: id, status: 'PENDING' } }),
  ).toBe(2);
  const draft = (await myReviewDraft({ id, number: 2 }))!;
  expect(
    (
      await finalizeReview({
        id,
        number: 2,
        revision: draft.revision,
        submissionId: draft.submissionId,
        content: { ...draft.content, decision: 'APPROVE' },
      })
    ).ok,
  ).toBe(true);
  expect(
    await db.workOrderAssignmentRequest.count({
      where: { workOrderId: id, status: 'INVALIDATED', resolvedById: reviewer.id },
    }),
  ).toBe(2);
  expect(
    await db.workOrderHistory.count({
      where: { workOrderId: id, event: 'ASSIGNMENT_REQUEST_INVALIDATED' },
    }),
  ).toBe(2);
  expect(await registered(id)).toMatchObject({
    'Execution Status': 'COMPLETED',
    Worker: expect.any(String),
    Reviewer: expect.any(String),
    'Started At': expect.any(Date),
    'Submitted At': expect.any(Date),
    'Completed At': expect.any(Date),
    'Revision Count': 1,
    'Worker Changed': 'No',
    'Reviewer Changed': 'No',
  });
});

it('requires an administrator reason and rejects without changing reviewer ownership', async () => {
  const {
    reviewer,
    address: { id },
    decision,
  } = await claimedAttempt();
  const requestId = await createPending({
    ...(await requestFor(id, reviewer, 'REVIEWER')),
    type: 'REASSIGNMENT',
  });
  expect((await listMyReviews()).rows).toMatchObject([
    { id, pendingRequest: 'REASSIGNMENT', executionStatus: 'UNDER_REVIEW' },
  ]);
  expect((await listMyWork()).rows).toMatchObject([{ id, pendingRequest: null }]);
  expect((await rejectAssignmentRequest({ requestId, reason: ' ' })).ok).toBe(false);
  const reject = { requestId, reason: 'Coverage unavailable' };
  vi.mocked(requireAdministrator).mockResolvedValueOnce(reviewer);
  expect((await rejectAssignmentRequest(reject)).ok).toBe(false);
  expect((await rejectAssignmentRequest(reject)).ok).toBe(true);
  expect((await rejectAssignmentRequest(reject)).ok).toBe(true);
  expect((await withdrawAssignmentRequest({ requestId })).ok).toBe(false);
  expect((await myAssignmentRequests()).rows).toMatchObject([
    { status: 'REJECTED', resolutionReason: reject.reason },
  ]);
  expect(await myReviewDraft({ id, number: 1 })).toMatchObject({ revision: decision.revision });
});

it.each(['approve', 'reject', 'withdraw', 'direct'])(
  'serializes reviewer approval against %s on another connection',
  async (race) => {
    const {
      reviewer,
      address: { id },
      decision,
    } = await claimedAttempt();
    const first = await reviewerActor();
    const second = await reviewerActor();
    const requestId = await createPending({
      ...(await requestFor(id, reviewer, 'REVIEWER')),
      type: 'REASSIGNMENT',
    });
    const command = {
      requestId,
      revision: decision.revision,
      reason: 'Coverage',
      replacementId: first.id,
    };
    const direct = await releaseCommand(id, 'REVIEWER');
    const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
    try {
      await peer.$connect();
      const results = await Promise.all([
        approveAssignmentRequest(command),
        connection.run(peer, async () => {
          if (race === 'approve')
            return approveAssignmentRequest({ ...command, replacementId: second.id });
          if (race === 'reject') return rejectAssignmentRequest({ requestId, reason: 'Keep' });
          if (race === 'withdraw') return withdrawAssignmentRequest({ requestId });
          return changeAssignment(direct);
        }),
      ]);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      const request = await db.workOrderAssignmentRequest.findUniqueOrThrow({
        where: { id: requestId },
      });
      const order = await db.workOrder.findUniqueOrThrow({ where: { id } });
      const approved = results[0].ok || race === 'approve';
      const released = !results[0].ok && race === 'direct';
      expect(request.status).toBe(
        approved
          ? 'APPROVED'
          : released
            ? 'INVALIDATED'
            : race === 'reject'
              ? 'REJECTED'
              : 'WITHDRAWN',
      );
      expect(order.reviewerId).toBe(
        approved ? (results[0].ok ? first.id : second.id) : released ? null : reviewer.id,
      );
      expect(order.revision).toBe(decision.revision + Number(approved || released));
      expect(
        await db.workOrderHistory.count({
          where: {
            assignmentRequestId: requestId,
            event: {
              in: [
                'ASSIGNMENT_REQUEST_APPROVED',
                'ASSIGNMENT_REQUEST_REJECTED',
                'ASSIGNMENT_REQUEST_WITHDRAWN',
                'ASSIGNMENT_REQUEST_INVALIDATED',
              ],
            },
          },
        }),
      ).toBe(1);
    } finally {
      await peer.$disconnect();
    }
  },
);

it('admits one concurrent request per period and rejects stale periods after release and reclaim', async () => {
  const { id, worker } = await assignment();
  const input = await requestFor(id, worker);
  const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
  try {
    await peer.$connect();
    const results = await Promise.all([
      createAssignmentRequest(input),
      connection.run(peer, () =>
        createAssignmentRequest({
          ...input,
          creationRequestId: crypto.randomUUID(),
          type: 'REASSIGNMENT',
        }),
      ),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const pending = (await myAssignmentContext(id))!.requests;
    expect(pending).toHaveLength(1);
    const requestId = pending[0]!.id;
    expect((await changeAssignment(await releaseCommand(id))).ok).toBe(true);
    expect((await claimWorkOrder({ id, revision: 2 })).ok).toBe(true);
    expect(
      (
        await approveAssignmentRequest({
          requestId,
          revision: 3,
          reason: 'Late decision',
          replacementId: pending[0]!.type === 'REASSIGNMENT' ? (await claimant()).id : undefined,
        })
      ).ok,
    ).toBe(false);
    expect(
      (await createAssignmentRequest({ ...input, creationRequestId: crypto.randomUUID() })).ok,
    ).toBe(false);
    expect((await myAssignmentRequests()).rows).toMatchObject([{ status: 'INVALIDATED' }]);
    expect((await myAssignmentContext(id))!.requests).toEqual([]);
  } finally {
    await peer.$disconnect();
  }
});

it('rolls back completion if recording automatic invalidation fails', async () => {
  const {
    worker,
    address: { id },
    decision,
  } = await claimedAttempt();
  const requestId = await createPending(await requestFor(id, worker));
  const sqlite = new DatabaseSync(file);
  try {
    sqlite.exec(
      "CREATE TRIGGER fail_invalidation BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='ASSIGNMENT_REQUEST_INVALIDATED' BEGIN SELECT RAISE(ABORT,'failed'); END",
    );
    expect(
      (await finalizeReview({ ...decision, content: { ...decision.content, decision: 'APPROVE' } }))
        .ok,
    ).toBe(false);
    expect(await myAssignmentContext(id)).toMatchObject({
      requests: [{ id: requestId, status: 'PENDING' }],
    });
    expect(await workOrderDetails(id)).toMatchObject({
      revision: decision.revision,
      executionStatus: 'UNDER_REVIEW',
    });
    expect(
      await db.workOrderReview.findUnique({ where: { submissionId: decision.submissionId } }),
    ).toBeNull();
  } finally {
    sqlite.exec('DROP TRIGGER fail_invalidation');
    sqlite.close();
  }
});

it('rolls back request approval when the transfer audit fails', async () => {
  const { worker, id } = await assignment();
  const requestId = await createPending(await requestFor(id, worker));
  const command = { requestId, revision: 1, reason: 'Release' };
  const sqlite = new DatabaseSync(file);
  try {
    sqlite.exec(
      "CREATE TRIGGER fail_approved_release BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='ASSIGNMENT_RELEASED' BEGIN SELECT RAISE(ABORT,'failed'); END",
    );
    expect((await approveAssignmentRequest(command)).ok).toBe(false);
    expect(await myAssignmentContext(id)).toMatchObject({ requests: [{ status: 'PENDING' }] });
    expect(await db.workOrderHistory.count({ where: { assignmentRequestId: requestId } })).toBe(1);
  } finally {
    sqlite.exec('DROP TRIGGER fail_approved_release');
    sqlite.close();
  }
  expect((await approveAssignmentRequest(command)).ok).toBe(true);
  expect(await workOrderDetails(id)).toMatchObject({ assignedToId: null, revision: 2 });
});

it('rejects invalid, unauthorized and stale changes without ending the period', async () => {
  const { id, worker } = await assignment();
  const release = await releaseCommand(id);
  const inactive = await claimant();
  await db.user.update({ where: { id: inactive.id }, data: { isActive: false } });
  vi.mocked(requireAdministrator).mockResolvedValueOnce(worker);
  expect((await changeAssignment(release)).ok).toBe(false);
  for (const change of [
    { reason: ' ' },
    { reason: 'x'.repeat(2001) },
    { revision: 0 },
    { assignmentId: crypto.randomUUID() },
    { action: 'reassign' },
    { replacementId: inactive.id },
  ]) {
    expect((await changeAssignment({ ...release, ...change })).ok).toBe(false);
  }
  for (const replacementId of [worker.id, admin, inactive.id, crypto.randomUUID()]) {
    expect((await changeAssignment({ ...release, action: 'reassign', replacementId })).ok).toBe(
      false,
    );
  }
  expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
    revision: 1,
    assignedToId: worker.id,
  });
});

it('preserves saved work, closes execution and protects released work from management and stale retries', async () => {
  const { id, worker } = await assignment();
  const responses = { [definition.fields[0]!.id]: 'retained' };
  await executeWorkOrder({ id, revision: 1, action: 'enRoute' });
  await executeWorkOrder({ id, revision: 2, action: 'start' });
  await executeWorkOrder({ id, revision: 3, action: 'saveDraft', responses });
  const release = await releaseCommand(id);
  const result = await changeAssignment(release);
  expect(result).toMatchObject({ ok: true, revision: 5 });
  expect(await changeAssignment(release)).toEqual(result);
  expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
    assignedToId: null,
    claimedAt: null,
    enRouteAt: null,
    startedAt: null,
    executionStatus: null,
    responses,
    draftSavedById: worker.id,
  });
  expect(
    await db.workOrderAssignment.findUnique({ where: { id: release.assignmentId } }),
  ).toMatchObject({
    endReason: 'RELEASED',
    endedById: admin,
    startedAt: expect.any(Date),
    enRouteAt: expect.any(Date),
  });
  expect(
    await db.workOrderHistory.findMany({ where: { assignmentId: release.assignmentId } }),
  ).toMatchObject([
    { event: 'ASSIGNMENT_RELEASED', actorId: admin, assignmentReason: 'Shift ended' },
  ]);
  await reject({ id, revision: 5, action: 'unpublish' });
  expect((await claimWorkOrder({ id, revision: 5 })).ok).toBe(true);
  expect((await changeAssignment({ ...release, revision: 6 })).ok).toBe(false);
});

it('rolls back a failed audit write and supersedes only the released reviewer request', async () => {
  const {
    address: { id },
    reviewer,
    worker,
    decision,
  } = await claimedAttempt();
  expect((await saveReviewDraft(decision)).ok).toBe(true);
  expect(await registered(decision.id)).toMatchObject({ 'Revision Count': 0 });
  const release = await releaseCommand(id, 'REVIEWER');
  for (const [role, requestedById] of [
    ['WORKER', worker.id],
    ['REVIEWER', reviewer.id],
  ] as const) {
    const { assignmentId } = await releaseCommand(id, role);
    await db.workOrderAssignmentRequest.create({
      data: {
        role,
        assignmentId,
        workOrderId: id,
        requestedById,
        type: 'RELEASE',
        reason: 'Leave',
        requestedAt: new Date(),
        creationRequestId: crypto.randomUUID(),
      },
    });
  }
  const sqlite = new DatabaseSync(file);
  try {
    sqlite.exec(
      "CREATE TRIGGER fail_release BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='ASSIGNMENT_RELEASED' BEGIN SELECT RAISE(ABORT,'failed'); END",
    );
    expect((await changeAssignment(release)).ok).toBe(false);
    expect(
      await db.workOrderAssignmentRequest.count({ where: { workOrderId: id, status: 'PENDING' } }),
    ).toBe(2);
    expect(await db.workOrderHistory.count({ where: { assignmentId: release.assignmentId } })).toBe(
      0,
    );
    expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
      reviewerId: reviewer.id,
      revision: release.revision,
    });
  } finally {
    sqlite.exec('DROP TRIGGER fail_release');
    sqlite.close();
  }
  expect((await changeAssignment(release)).ok).toBe(true);
  expect(
    await db.workOrderAssignmentRequest.findMany({
      where: { workOrderId: id },
      orderBy: { role: 'asc' },
    }),
  ).toMatchObject([
    { role: 'REVIEWER', status: 'INVALIDATED', resolvedById: admin },
    { role: 'WORKER', status: 'PENDING' },
  ]);
  expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
    reviewerId: null,
    assignedToId: worker.id,
    executionStatus: 'AWAITING_REVIEW',
    submissionNumber: 1,
  });
  expect(
    await db.workOrderReview.findUnique({ where: { submissionId: decision.submissionId } }),
  ).toMatchObject({ draftSavedById: reviewer.id, remarks: decision.content.remarks });
});

it('rechecks workload when a claim and transfer target the same last recommended slot', async () => {
  const { id } = await assignment();
  const candidate = await claimant();
  const transfer = {
    ...(await releaseCommand(id)),
    action: 'reassign',
    replacementId: candidate.id,
  };
  const available = await run(create(base, 'createAndPublish'));
  vi.mocked(requireWorker).mockResolvedValue(candidate);
  const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
  vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', '1');
  try {
    await peer.$connect();
    const results = await Promise.all([
      changeAssignment(transfer),
      connection.run(peer, () => claimWorkOrder({ id: available.id, revision: 0 })),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({
      ok: false,
      warning: { active: 1, recommended: 1 },
    });
    expect(await db.workOrder.count({ where: { ...activeWork, assignedToId: candidate.id } })).toBe(
      1,
    );
  } finally {
    vi.unstubAllEnvs();
    await peer.$disconnect();
  }
});

it('hides available reviews from a former worker even when someone else submitted', async () => {
  const { id, worker } = await assignment();
  const next = await claimant();
  const transfer = { ...(await releaseCommand(id)), action: 'reassign', replacementId: next.id };
  expect((await changeAssignment(transfer)).ok).toBe(true);
  vi.mocked(requireWorker).mockResolvedValue(next);
  expect((await executeWorkOrder({ action: 'start', id, revision: 2 })).ok).toBe(true);
  const responses = { [definition.fields[0]!.id]: 'submitted reading' };
  expect((await executeWorkOrder({ action: 'submit', id, revision: 3, responses })).ok).toBe(true);

  const { referenceNumber: search } = (await workOrderDetails(id))!;
  vi.mocked(requireReviewer).mockResolvedValue(await reviewerActor());
  expect(await listAvailableReviews({ search })).toMatchObject({ total: 1, rows: [{ id }] });
  await db.user.update({ where: { id: worker.id }, data: { role: 'REVIEWER' } });
  const { sessionVersion } = await db.user.findUniqueOrThrow({ where: { id: worker.id } });
  vi.mocked(requireReviewer).mockResolvedValue({ ...worker, version: sessionVersion });
  expect(await listAvailableReviews({ search })).toMatchObject({ total: 0, rows: [] });
  expect(await availableReviewDetails(id)).toBeNull();
  const { revision } = await db.workOrder.findUniqueOrThrow({ where: { id } });
  expect((await claimReview({ id, revision })).ok).toBe(false);
  expect(await db.workOrder.findUniqueOrThrow({ where: { id } })).toMatchObject({
    reviewerId: null,
    revision,
  });
});

it('rejects a former worker as reviewer and preserves the original submission after role changes', async () => {
  const {
    address: { id },
    worker,
    decision,
  } = await claimedAttempt();
  expect((await changeAssignment(await releaseCommand(id))).ok).toBe(true);
  await db.user.update({ where: { id: worker.id }, data: { role: 'REVIEWER' } });
  const command = {
    ...(await releaseCommand(id, 'REVIEWER')),
    action: 'reassign',
    replacementId: worker.id,
  };
  expect((await changeAssignment(command)).ok).toBe(false);
  const next = await reviewerActor();
  expect((await changeAssignment({ ...command, replacementId: next.id })).ok).toBe(true);
  expect(
    await db.workOrderSubmission.findUnique({ where: { id: decision.submissionId } }),
  ).toMatchObject({ submittedBy: worker.id });
  expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
    reviewerId: next.id,
    assignedToId: null,
    executionStatus: 'UNDER_REVIEW',
  });
});

it('warns on active reviewer capacity and blocks changes after approval', async () => {
  const { reviewer } = await claimedAttempt();
  const {
    address: { id },
    decision,
  } = await claimedAttempt();
  const command = {
    ...(await releaseCommand(id, 'REVIEWER')),
    action: 'reassign',
    replacementId: reviewer.id,
  };
  vi.stubEnv('REVIEWER_RECOMMENDED_ACTIVE_ORDERS', '1');
  try {
    expect(await changeAssignment(command)).toEqual({
      ok: false,
      warning: { active: 1, recommended: 1 },
    });
    expect(
      (await finalizeReview({ ...decision, content: { ...decision.content, decision: 'APPROVE' } }))
        .ok,
    ).toBe(true);
    expect(
      (
        await changeAssignment({
          ...command,
          revision: command.revision + 1,
          acknowledgement: { active: 1, recommended: 1 },
        })
      ).ok,
    ).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('serializes competing administrator transfers on separate connections', async () => {
  const { id } = await assignment();
  const command = { ...(await releaseCommand(id)), action: 'reassign' };
  const first = { ...command, replacementId: (await claimant()).id };
  const second = { ...command, replacementId: (await claimant()).id };
  const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
  try {
    await peer.$connect();
    const results = await Promise.all([
      changeAssignment(first),
      connection.run(peer, () => changeAssignment(second)),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(
      await db.workOrderAssignment.findMany({ where: { workOrderId: id, endedAt: null } }),
    ).toMatchObject([
      { userId: results[0].ok ? first.replacementId : second.replacementId, assignedById: admin },
    ]);
  } finally {
    await peer.$disconnect();
  }
});

it('requires current workload acknowledgement and links the threshold to the incoming owner', async () => {
  const { worker } = await assignment();
  const { id } = await assignment();
  const command = { ...(await releaseCommand(id)), action: 'reassign', replacementId: worker.id };
  vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', '1');
  try {
    const acknowledgement = { active: 1, recommended: 1 };
    expect(await changeAssignment(command)).toEqual({ ok: false, warning: acknowledgement });
    expect(
      await changeAssignment({ ...command, acknowledgement: { active: 2, recommended: 1 } }),
    ).toEqual({ ok: false, warning: acknowledgement });
    expect((await changeAssignment({ ...command, acknowledgement })).ok).toBe(true);
    expect(
      await db.workOrderHistory.findFirst({
        where: { workOrderId: id, event: 'WORKLOAD_THRESHOLD_EXCEEDED' },
        include: { assignment: true },
      }),
    ).toMatchObject({
      actorId: admin,
      activeWorkload: 2,
      assignment: { userId: worker.id },
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

it('keeps worker and reviewer changes independent through review and revision', async () => {
  const {
    address: { id },
    reviewer,
    decision,
  } = await claimedAttempt();
  const { worker } = await assignment();
  const next = await reviewerActor();
  vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', '1');
  try {
    expect(
      (
        await changeAssignment({
          ...(await releaseCommand(id)),
          action: 'reassign',
          replacementId: worker.id,
        })
      ).ok,
    ).toBe(true);
    expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
      assignedToId: worker.id,
      reviewerId: reviewer.id,
      executionStatus: 'UNDER_REVIEW',
    });
    expect(await registered(id)).toMatchObject({
      'Worker Changed': 'Yes',
      'Reviewer Changed': 'No',
      'Started At': null,
      'Revision Count': 0,
    });
    expect((await finalizeReview({ ...decision, revision: decision.revision + 1 })).ok).toBe(true);
    expect(
      (
        await changeAssignment({
          ...(await releaseCommand(id, 'REVIEWER')),
          action: 'reassign',
          replacementId: next.id,
        })
      ).ok,
    ).toBe(true);
    expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
      assignedToId: worker.id,
      reviewerId: next.id,
      executionStatus: 'REVISION_REQUESTED',
    });
    expect((await changeAssignment(await releaseCommand(id, 'REVIEWER'))).ok).toBe(true);
    expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
      assignedToId: worker.id,
      reviewerId: null,
      executionStatus: 'REVISION_REQUESTED',
    });
    expect(await registered(id)).toMatchObject({
      'Worker Changed': 'Yes',
      'Reviewer Changed': 'Yes',
      Reviewer: null,
      'Revision Count': 1,
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each([true, false])('starts once and resumes saved work (departure %s)', async (travel) => {
  const { worker, id } = await assignment();
  let revision = 1;
  const depart = { action: 'enRoute', id, revision };
  expect((await executeWorkOrder({ action: 'saveDraft', id, revision, responses: {} })).ok).toBe(
    false,
  );
  if (travel) {
    const result = await executeWorkOrder(depart);
    expect(result).toMatchObject({
      ok: true,
      executionStatus: 'EN_ROUTE',
      enRouteAt: expect.any(Date),
    });
    expect(await executeWorkOrder(depart)).toEqual(result);
    revision++;
    expect((await executeWorkOrder({ action: 'start', id, revision: 1 })).ok).toBe(false);
    expect((await executeWorkOrder({ action: 'saveDraft', id, revision, responses: {} })).ok).toBe(
      false,
    );
  }
  const start = { action: 'start', id, revision };
  const started = await executeWorkOrder(start);
  expect(started).toMatchObject({
    ok: true,
    executionStatus: 'IN_PROGRESS',
    startedAt: expect.any(Date),
  });
  expect(await executeWorkOrder(start)).toEqual(started);
  revision++;
  expect((await executeWorkOrder({ ...depart, revision })).ok).toBe(false);
  const draft = { action: 'saveDraft', id, revision, responses: {} };
  const saved = await executeWorkOrder(draft);
  expect(saved).toMatchObject({ ok: true, revision: revision + 1, draftSavedAt: expect.any(Date) });
  expect(await executeWorkOrder(draft)).toEqual(saved);
  expect(await executeWorkOrder({ ...draft, revision: revision + 1 })).toEqual(saved);
  const field = definition.fields[0]!.id;
  expect(
    await executeWorkOrder({ ...draft, revision: revision + 1, responses: { [field]: true } }),
  ).toMatchObject({ ok: false, issues: [{ path: [field] }] });
  const responses = { [field]: '42' };
  expect((await executeWorkOrder({ ...draft, responses })).ok).toBe(false);
  expect((await executeWorkOrder({ ...draft, revision: revision + 1, responses })).ok).toBe(true);
  const resumed = await myWorkExecution(id);
  expect(resumed).toMatchObject({
    responses,
    revision: revision + 2,
    executionStatus: 'IN_PROGRESS',
  });
  const history = await db.workOrderHistory.findMany({
    where: { workOrderId: id, actorId: worker.id },
    orderBy: { revision: 'asc' },
  });
  expect(history.map((row) => row.event)).toEqual([
    'CLAIMED',
    ...(travel ? ['EN_ROUTE'] : []),
    'WORK_STARTED',
    'RESPONSES_SAVED',
    'RESPONSES_SAVED',
  ]);
  expect(history.at(-1)?.createdAt).toEqual(resumed?.draftSavedAt);
  expect(history.at(-1)?.templateVersionId).toBe(base.templateVersionId);
  await db.workOrder.update({
    where: { id },
    data: { executionStatus: 'AWAITING_REVIEW', submittedAt: new Date() },
  });
  for (const request of [depart, start, draft]) {
    expect((await executeWorkOrder({ ...request, revision: revision + 2 })).ok).toBe(false);
  }
});

it('submits final answers once, keeps the assignment and releases active workload', async () => {
  const { worker, id } = await assignment();
  const field = definition.fields[0]!.id;
  const submit = { action: 'submit', id, revision: 2, responses: { [field]: 'final' } };
  expect((await executeWorkOrder({ ...submit, revision: 1 })).ok).toBe(false);
  await executeWorkOrder({ action: 'start', id, revision: 1 });
  expect((await userDetails(worker.id))?.workload?.active).toBe(1);
  expect((await workerWorkload()).active).toBe(1);
  vi.mocked(requireWorker).mockResolvedValueOnce(await claimant());
  expect((await executeWorkOrder(submit)).ok).toBe(false);
  expect(await executeWorkOrder({ ...submit, responses: {} })).toMatchObject({
    ok: false,
    issues: [{ path: [field] }],
  });
  expect((await executeWorkOrder({ ...submit, revision: 1 })).ok).toBe(false);
  const results = await Promise.all([executeWorkOrder(submit), executeWorkOrder(submit)]);
  expect(results[0]).toMatchObject({
    ok: true,
    revision: 3,
    executionStatus: 'AWAITING_REVIEW',
    submittedAt: expect.any(Date),
  });
  expect(results[1]).toEqual(results[0]);
  expect((await executeWorkOrder({ ...submit, responses: { [field]: 'different' } })).ok).toBe(
    false,
  );
  expect((await executeWorkOrder({ ...submit, revision: 3, action: 'saveDraft' })).ok).toBe(false);
  const saved = await myWorkExecution(id);
  expect(saved).toMatchObject({ responses: submit.responses, revision: 3 });
  const snapshots = await db.workOrderSubmission.findMany({ where: { workOrderId: id } });
  expect(snapshots).toMatchObject([
    { number: 1, revision: 3, submittedBy: worker.id, responses: submit.responses },
  ]);
  expect(
    await db.workOrderHistory.findMany({
      where: { workOrderId: id, event: 'SUBMITTED_FOR_REVIEW' },
    }),
  ).toMatchObject([
    {
      revision: 3,
      actorId: worker.id,
      createdAt: saved?.submittedAt,
      submissionId: snapshots[0]!.id,
    },
  ]);
  expect((await userDetails(worker.id))?.workload?.active).toBe(0);
  expect((await workerWorkload()).active).toBe(0);
  expect((await listMyWork()).rows).toMatchObject([{ id, executionStatus: 'AWAITING_REVIEW' }]);
  expect(await myWorkDetails(id)).toMatchObject({ submittedAt: saved?.submittedAt });
});

it('filters only the current worker’s assignments and exposes milestones without answers', async () => {
  await assignment();
  const { id } = await assignment();
  await expect(listMyWork({ executionStatus: 'PUBLISHED' })).rejects.toThrow();
  expect((await listMyWork({ executionStatus: 'ASSIGNED' })).rows).toMatchObject([{ id }]);
  for (const [revision, action, executionStatus] of [
    [1, 'enRoute', 'EN_ROUTE'],
    [2, 'start', 'IN_PROGRESS'],
  ] as const) {
    expect((await executeWorkOrder({ id, revision, action })).ok).toBe(true);
    expect((await listMyWork({ executionStatus })).rows).toMatchObject([{ id }]);
    const reference = (await workOrderDetails(id))!.referenceNumber;
    expect(
      (await listWorkOrders({ status: executionStatus, search: reference })).rows,
    ).toMatchObject([{ id, executionStatus }]);
    expect((await listWorkOrders({ status: 'ASSIGNED', search: reference })).total).toBe(0);
    expect((await listMyWork({ executionStatus: 'ASSIGNED' })).total).toBe(0);
  }
  const responses = { [definition.fields[0]!.id]: 'final' };
  expect((await executeWorkOrder({ id, revision: 3, action: 'saveDraft', responses })).ok).toBe(
    true,
  );
  expect((await executeWorkOrder({ id, revision: 4, action: 'submit', responses })).ok).toBe(true);
  expect((await listMyWork({ executionStatus: 'AWAITING_REVIEW' })).rows).toMatchObject([{ id }]);
  expect((await listMyWork({ search: 'Awaiting Review' })).rows).toMatchObject([{ id }]);
  const awaiting = await listWorkOrders({
    status: 'AWAITING_REVIEW',
    search: 'aWaItInG ReViEw',
    limit: 50,
  });
  expect(awaiting.rows).toContainEqual(
    expect.objectContaining({ id, executionStatus: 'AWAITING_REVIEW' }),
  );
  expect((await listMyWork({ executionStatus: 'IN_PROGRESS' })).total).toBe(0);
  const details = await workOrderDetails(id);
  expect(details).toMatchObject({
    executionStatus: 'AWAITING_REVIEW',
    enRouteAt: expect.any(Date),
    startedAt: expect.any(Date),
    draftSavedAt: expect.any(Date),
    submittedAt: expect.any(Date),
  });
  expect(details).not.toHaveProperty('responses');
  expect(details).not.toHaveProperty('evidence');
});

it('confirms an exact lost submission response after claim without changing the review', async () => {
  const { id } = await assignment();
  await executeWorkOrder({ action: 'start', id, revision: 1 });
  const field = definition.fields[0]!.id;
  const request = { action: 'submit', id, revision: 2, responses: { [field]: 'original' } };
  const result = await executeWorkOrder(request);
  expect(result).toMatchObject({ ok: true, revision: 3 });
  const reviewer = await db.user.create({
    data: {
      role: 'REVIEWER',
      name: 'Reviewer',
      email: crypto.randomUUID() + '@example.org',
      passwordHash: 'unused',
    },
  });
  await db.workOrder.update({
    where: { id },
    data: {
      reviewerId: reviewer.id,
      reviewerClaimedAt: new Date(),
      executionStatus: 'UNDER_REVIEW',
      revision: 4,
    },
  });
  expect(await executeWorkOrder(request)).toEqual(result);
  expect(await executeWorkOrder({ ...request, revision: 3 })).toEqual(result);
  for (const revision of [1, 4, 5]) {
    expect((await executeWorkOrder({ ...request, revision })).ok).toBe(false);
  }
  expect((await executeWorkOrder({ ...request, responses: { [field]: 'changed' } })).ok).toBe(
    false,
  );
  vi.mocked(requireWorker).mockResolvedValueOnce(await claimant());
  expect((await executeWorkOrder(request)).ok).toBe(false);
  expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
    revision: 4,
    executionStatus: 'UNDER_REVIEW',
    reviewerId: reviewer.id,
    submissionNumber: 1,
  });
  expect(
    await db.workOrderHistory.count({ where: { workOrderId: id, event: 'SUBMITTED_FOR_REVIEW' } }),
  ).toBe(1);
});

async function reviewerActor() {
  const user = await claimant();
  await db.user.update({ where: { id: user.id }, data: { role: 'REVIEWER' } });
  const { sessionVersion } = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  return { ...user, version: sessionVersion };
}

async function deactivateCommand(id: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id } });
  return { id, revision: revisionOf(user), action: 'deactivate' };
}

it('authorizes and bounds assignment pages without exposing order contents', async () => {
  const { id } = await claimant();
  const input = { id, page: 1 };
  vi.mocked(requireAdministrator).mockRejectedValueOnce(new Error('denied'));
  await expect(outstandingAssignments(input)).rejects.toThrow('denied');
  for (const invalid of [{ page: 0 }, { limit: 100 }, { id: 'invalid' }, { role: 'ADMIN' }])
    await expect(outstandingAssignments({ ...input, ...invalid })).rejects.toThrow();
  for (let index = 0; index < 11; index++) {
    const order = await run(create(base, 'createAndPublish'));
    const now = new Date();
    await db.workOrder.update({
      where: { id: order.id },
      data: { assignedToId: id, claimedAt: now, updatedBy: id, revision: 1 },
    });
  }
  const first = await outstandingAssignments(input);
  const last = await outstandingAssignments({ id, page: 3 });
  expect(first).toMatchObject({ total: 11, pages: 2, page: 1 });
  expect(first.rows).toHaveLength(10);
  expect(last.page).toBe(2);
  expect(last.rows).toHaveLength(1);
  expect(new Set([...first.rows, ...last.rows].map((row) => row.id)).size).toBe(11);
  expect(first.rows[0]!.workOrder).not.toHaveProperty('responses');
  expect((await outstandingAssignments({ ...input, limit: 25 })).rows).toHaveLength(11);
});

it('blocks waiting owners and incompatible roles until cancellation, then revokes access', async () => {
  const { decision, worker, reviewer } = await claimedAttempt();
  const workerCommand = await deactivateCommand(worker.id);
  const reviewerCommand = await deactivateCommand(reviewer.id);
  const where = { id: worker.id };
  const user = await db.user.findUniqueOrThrow({ where });
  expect(await db.workOrder.count({ where: { ...activeWork, assignedToId: worker.id } })).toBe(0);
  expect(await administer(workerCommand)).toMatchObject({ blocked: true });
  expect(
    await administer({
      ...where,
      name: user.name,
      email: user.email,
      role: 'REVIEWER',
      revision: workerCommand.revision,
    }),
  ).toMatchObject({ blocked: true });
  expect(await administer(reviewerCommand)).toMatchObject({ blocked: true });
  expect((await finalizeReview(decision)).ok).toBe(true);
  expect(await db.workOrder.count({ where: { ...activeReviews, reviewerId: reviewer.id } })).toBe(
    0,
  );
  expect(await outstandingAssignments({ id: reviewer.id, page: 1 })).toMatchObject({
    total: 1,
    rows: [
      { role: 'REVIEWER', workOrder: { id: decision.id, executionStatus: 'REVISION_REQUESTED' } },
    ],
  });
  expect(await administer(reviewerCommand)).toMatchObject({ blocked: true });
  expect(await administer(workerCommand)).toMatchObject({ blocked: true });
  const token = { sub: worker.id, started: Date.now(), version: worker.version };
  expect(await readSession(db, token)).toBeTruthy();
  expect((await cancelWorkOrder(cancelInput(decision.id, decision.revision + 1))).ok).toBe(true);
  expect((await administer(workerCommand)).ok).toBe(true);
  expect((await administer(reviewerCommand)).ok).toBe(true);
  expect(await readSession(db, token)).toBeNull();
  expect(
    await db.workOrderSubmission.findFirst({ where: { workOrderId: decision.id } }),
  ).toMatchObject({ submittedBy: worker.id });
});

it('keeps workers responsible while awaiting review and allows deactivation after completion', async () => {
  const { worker, request } = await submittedOrder();
  const command = await deactivateCommand(worker.id);
  expect(await administer(command)).toMatchObject({ blocked: true });
  const reviewer = await reviewerActor();
  vi.mocked(requireReviewer).mockResolvedValue(reviewer);
  expect((await claimReview(request)).ok).toBe(true);
  const address = { id: request.id, number: 1 };
  const { submissionId, revision } = (await myReviewDraft(address))!;
  expect(
    (
      await finalizeReview({
        ...address,
        submissionId,
        revision,
        content: { decision: 'APPROVE', remarks: '', fieldComments: {} },
      })
    ).ok,
  ).toBe(true);
  expect((await administer(command)).ok).toBe(true);
  expect((await administer(await deactivateCommand(reviewer.id))).ok).toBe(true);
});

it.each(['release', 'reassign'])(
  'blocks pending requests and allows deactivation after %s',
  async (action) => {
    const { worker, id } = await assignment();
    const command = await deactivateCommand(worker.id);
    const requestId = await createPending(await requestFor(id, worker));
    expect(await administer(command)).toMatchObject({ blocked: true });
    const replacement = await claimant();
    expect(
      (
        await changeAssignment({
          ...(await releaseCommand(id)),
          action,
          ...(action === 'reassign' && { replacementId: replacement.id }),
        })
      ).ok,
    ).toBe(true);
    expect((await administer(command)).ok).toBe(true);
    expect(
      await db.workOrderAssignmentRequest.findUnique({ where: { id: requestId } }),
    ).toMatchObject({ requestedById: worker.id, status: 'INVALIDATED' });
  },
);

it.each(['claim', 'transfer', 'approval'])(
  'serializes account deactivation against %s',
  async (operation) => {
    const candidate = await claimant();
    const command = await deactivateCommand(candidate.id);
    expect((await outstandingAssignments({ id: candidate.id, page: 1 })).total).toBe(0);
    let acquire: () => Promise<{ ok: boolean }>;
    if (operation === 'claim') {
      const { id } = await run(create(base, 'createAndPublish'));
      vi.mocked(requireWorker).mockResolvedValue(candidate);
      acquire = () => claimWorkOrder({ id, revision: 0 });
    } else {
      const { worker, id } = await assignment();
      const replacementId = candidate.id;
      if (operation === 'approval') {
        const requestId = await createPending({
          ...(await requestFor(id, worker)),
          type: 'REASSIGNMENT',
        });
        acquire = () =>
          approveAssignmentRequest({ requestId, revision: 1, reason: 'Coverage', replacementId });
      } else {
        const input = await releaseCommand(id);
        acquire = () => changeAssignment({ ...input, action: 'reassign', replacementId });
      }
    }
    const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
    try {
      await peer.$connect();
      const [assigned, disabled] = await Promise.all([
        acquire(),
        connection.run(peer, () => administer(command)),
      ]);
      expect(assigned.ok).toBe(!disabled.ok);
      expect((await db.user.findUniqueOrThrow({ where: { id: candidate.id } })).isActive).toBe(
        assigned.ok,
      );
      expect((await outstandingAssignments({ id: candidate.id, page: 1 })).total).toBe(
        assigned.ok ? 1 : 0,
      );
      if (assigned.ok) expect(await administer(command)).toMatchObject({ blocked: true });
      else expect((await acquire()).ok).toBe(false);
    } finally {
      await peer.$disconnect();
    }
  },
);

async function submittedOrder() {
  const { worker, id } = await assignment();
  await executeWorkOrder({ action: 'start', id, revision: 1 });
  const responses = { [definition.fields[0]!.id]: 'submitted reading' };
  const result = await executeWorkOrder({ action: 'submit', id, revision: 2, responses });
  expect(result).toMatchObject({ ok: true, revision: 3 });
  return { request: { id, revision: 3 }, worker, responses };
}

async function claimedAttempt() {
  const { request, worker, responses } = await submittedOrder();
  const reviewer = await reviewerActor();
  vi.mocked(requireReviewer).mockResolvedValue(reviewer);
  expect((await claimReview(request)).ok).toBe(true);
  const address = { id: request.id, number: 1 };
  const { submissionId, revision } = (await myReviewDraft(address))!;
  const decision = {
    ...address,
    submissionId,
    revision,
    content: { decision: 'REQUEST_REVISION', remarks: 'Check reading', fieldComments: {} },
  };
  return { reviewer, worker, responses, address, decision };
}

it('restarts execution before inheriting a draft and rejects stale edits after returning to the first owner', async () => {
  const { id, worker } = await assignment();
  const next = await claimant();
  const responses = { [definition.fields[0]!.id]: 'Inherited reading' };
  await executeWorkOrder({ id, revision: 1, action: 'start' });
  const draft = { id, action: 'saveDraft', revision: 2, responses };
  expect((await executeWorkOrder(draft)).ok).toBe(true);
  const stale = {
    ...draft,
    revision: 3,
    responses: { ...responses, [definition.fields[0]!.id]: 'obsolete' },
  };
  expect(
    (
      await changeAssignment({
        ...(await releaseCommand(id)),
        action: 'reassign',
        replacementId: next.id,
      })
    ).ok,
  ).toBe(true);
  expect(await myWorkExecution(id)).toBeNull();
  expect((await executeWorkOrder(stale)).ok).toBe(false);
  vi.mocked(requireWorker).mockResolvedValue(next);
  expect(await myWorkExecution(id)).toBeNull();
  expect((await executeWorkOrder({ id, action: 'start', revision: 4 })).ok).toBe(true);
  expect(await myWorkExecution(id)).toMatchObject({ inherited: true, responses, revision: 5 });
  expect(
    (
      await changeAssignment({
        ...(await releaseCommand(id)),
        action: 'reassign',
        replacementId: worker.id,
      })
    ).ok,
  ).toBe(true);
  vi.mocked(requireWorker).mockResolvedValue(worker);
  await executeWorkOrder({ id, action: 'start', revision: 6 });
  expect((await executeWorkOrder(stale)).ok).toBe(false);
  expect(await myWorkExecution(id)).toMatchObject({ responses, revision: 7 });
});

it('claims a waiting responsibility without a threshold warning and routes a vacant revision to the pool', async () => {
  const {
    request: { id },
    worker,
    responses,
  } = await submittedOrder();
  const { worker: next } = await assignment();
  const reviewer = await reviewerActor();
  vi.mocked(requireReviewer).mockResolvedValue(reviewer);
  expect((await changeAssignment(await releaseCommand(id))).ok).toBe(true);
  expect(await availableReviewDetails(id)).toMatchObject({
    assignedName: 'Unassigned',
    revision: 4,
  });
  expect(await myReviewSubmission({ id, number: 1 })).toBeNull();
  expect((await claimReview({ id, revision: 4 })).ok).toBe(true);
  expect(await myReviewSubmission({ id, number: 1 })).toMatchObject({ responses });
  expect(await availableWorkDetails(id)).toMatchObject({ executionStatus: 'UNDER_REVIEW' });
  expect(await availableWorkDetails(id)).not.toHaveProperty('responses');
  expect(await myWorkExecution(id)).toBeNull();
  vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', '1');
  try {
    expect((await claimWorkOrder({ id, revision: 5 })).ok).toBe(true);
    expect((await workerWorkload()).active).toBe(1);
  } finally {
    vi.unstubAllEnvs();
  }
  expect(await myWorkExecution(id)).toMatchObject({
    revision: 6,
    responses,
    startedAt: null,
    inherited: true,
  });
  expect((await executeWorkOrder({ id, revision: 2, action: 'submit', responses })).ok).toBe(false);
  const { submissionId, revision } = (await myReviewDraft({ id, number: 1 }))!;
  const content = {
    decision: 'REQUEST_REVISION',
    remarks: 'Recheck',
    fieldComments: { [definition.fields[0]!.id]: 'Read again' },
  };
  expect((await finalizeReview({ id, number: 1, submissionId, revision, content })).ok).toBe(true);
  expect((await changeAssignment(await releaseCommand(id, 'REVIEWER'))).ok).toBe(true);
  expect(await myWorkExecution(id)).toMatchObject({
    revision: 8,
    feedback: { reason: 'Recheck', comments: content.fieldComments },
  });
  expect(await availableReviewDetails(id)).toBeNull();
  const resubmit = {
    id,
    revision: 8,
    action: 'resubmit',
    responses: { [definition.fields[0]!.id]: 'Corrected' },
  };
  const result = await executeWorkOrder(resubmit);
  expect(result).toMatchObject({ ok: true, executionStatus: 'AWAITING_REVIEW', revision: 9 });
  expect(await executeWorkOrder(resubmit)).toEqual(result);
  const search = (await workOrderDetails(id))!.referenceNumber;
  expect((await listAvailableReviews({ search })).rows).toMatchObject([
    { id, submissionNumber: 2 },
  ]);
  expect((await claimReview({ id, revision: 9 })).ok).toBe(true);
  expect(await myReviewSubmission({ id, number: 2 })).toMatchObject({
    responses: resubmit.responses,
  });
  expect(
    await db.workOrderSubmission.findMany({
      where: { workOrderId: id },
      orderBy: { number: 'asc' },
    }),
  ).toMatchObject([
    { submittedBy: worker.id, responses },
    { submittedBy: next.id, responses: resubmit.responses },
  ]);
});

it('inherits reviewer feedback without preselecting a decision and attributes finalization to the replacement', async () => {
  const { reviewer, decision, address } = await claimedAttempt();
  const { id } = address;
  const next = await reviewerActor();
  await db.user.update({ where: { id: next.id }, data: { name: 'Replacement' } });
  expect((await saveReviewDraft(decision)).ok).toBe(true);
  expect((await changeAssignment(await releaseCommand(id, 'REVIEWER'))).ok).toBe(true);
  expect(await myReviewDraft(address)).toBeNull();
  expect((await finalizeReview({ ...decision, revision: 6 })).ok).toBe(false);
  vi.mocked(requireReviewer).mockResolvedValue(next);
  expect(await myReviewDraft(address)).toBeNull();
  expect((await claimReview({ id, revision: 6 })).ok).toBe(true);
  const draft = (await myReviewDraft(address))!;
  expect(draft).toMatchObject({
    inherited: true,
    content: { remarks: 'Check reading', decision: null },
  });
  expect(
    (await finalizeReview({ ...decision, revision: draft.revision, content: draft.content })).ok,
  ).toBe(false);
  const edit = {
    ...decision,
    revision: draft.revision,
    content: { ...draft.content, remarks: 'Checked by replacement' },
  };
  expect((await saveReviewDraft(edit)).ok).toBe(true);
  const final = {
    ...edit,
    revision: edit.revision + 1,
    content: { ...edit.content, decision: 'APPROVE' },
  };
  const result = await finalizeReview(final);
  expect(result.ok).toBe(true);
  expect(await finalizeReview(final)).toEqual(result);
  expect(
    await db.workOrderReview.findUnique({ where: { submissionId: decision.submissionId } }),
  ).toMatchObject({
    reviewerId: reviewer.id,
    draftSavedById: next.id,
    finalizedById: next.id,
  });
  expect(await historicalSubmission(address)).toMatchObject({
    review: { reviewer: 'Replacement', decision: 'APPROVE' },
  });
  expect((await workOrderDetails(id))?.reportAvailable).toBe(true);
  const report = await reportData(id, actor, () => {});
  expect(report.execution).toContainEqual(['Approved by', 'Replacement']);
  expect(report.remarks).toBe('Checked by replacement');
  expect(report.responses[0]?.answer).toBe('submitted reading');
});

async function exportedDefinition(id: string, status: string) {
  const { referenceNumber } = await db.workOrder.findUniqueOrThrow({ where: { id } });
  const { file, count } = await exportWorkbook(
    exportSchema.parse({ search: referenceNumber, status }),
  );
  expect(count).toBe(1);
  return (await parseOrders(file))[0]!.fields;
}
it('excludes a completed order with a vacant worker from the pool and direct claims', async () => {
  const {
    address: { id },
    decision,
  } = await claimedAttempt();
  expect((await changeAssignment(await releaseCommand(id))).ok).toBe(true);
  const search = (await workOrderDetails(id))!.referenceNumber;
  expect((await listAvailableWork({ search })).total).toBe(1);
  expect(
    (
      await finalizeReview({
        ...decision,
        revision: decision.revision + 1,
        content: { ...decision.content, decision: 'APPROVE' },
      })
    ).ok,
  ).toBe(true);
  expect((await listAvailableWork({ search })).total).toBe(0);
  expect((await reportData(id, actor, () => {})).execution).toContainEqual([
    'Submitted by',
    'Alex',
  ]);
  expect(await availableWorkDetails(id)).toBeNull();
  expect((await claimWorkOrder({ id, revision: decision.revision + 2 })).ok).toBe(false);
});

it('rolls back finalization on expiry and denies a deactivated reviewer with a cached session', async () => {
  const { reviewer, address, decision } = await claimedAttempt();
  expect((await saveReviewDraft(decision)).ok).toBe(true);
  const saved = await myReviewDraft(address);
  const input = { ...decision, revision: saved!.revision };
  const deadline = vi.fn().mockReturnValueOnce(reviewer.deadline).mockReturnValue(0);
  vi.mocked(requireReviewer).mockResolvedValueOnce({
    ...reviewer,
    get deadline() {
      return deadline();
    },
  });
  expect((await finalizeReview(input)).ok).toBe(false);
  expect(deadline).toHaveBeenCalledTimes(2);
  expect(await myReviewDraft(address)).toEqual(saved);
  await db.user.update({ where: { id: reviewer.id }, data: { isActive: false } });
  expect(await myReviewDraft(address)).toBeNull();
  expect(await myReviewSubmission(address)).toBeNull();
  expect((await saveReviewDraft(input)).ok).toBe(false);
  expect((await finalizeReview(input)).ok).toBe(false);
  await db.user.update({ where: { id: reviewer.id }, data: { isActive: true } });
  expect((await finalizeReview(input)).ok).toBe(false);
  expect(await db.workOrder.findUnique({ where: { id: address.id } })).toMatchObject({
    revision: input.revision,
    executionStatus: 'UNDER_REVIEW',
  });
  expect(
    await db.workOrderHistory.count({
      where: { submissionId: input.submissionId, event: 'REVISION_REQUESTED' },
    }),
  ).toBe(0);
});

it('serializes a draft against a decision and duplicate resubmissions across connections', async () => {
  const { address, decision, responses } = await claimedAttempt();
  const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
  try {
    await peer.$connect();
    const [draft, final] = await Promise.all([
      saveReviewDraft({ ...decision, content: { ...decision.content, remarks: 'Unfinished' } }),
      connection.run(peer, () => finalizeReview(decision)),
    ]);
    expect([draft, final].filter((r) => r.ok)).toHaveLength(1);
    if (draft.ok) {
      expect((await finalizeReview(decision)).ok).toBe(false);
      expect((await finalizeReview({ ...decision, revision: draft.draft.revision })).ok).toBe(true);
    }
    const where = { id: address.id };
    const returned = await db.workOrder.findUniqueOrThrow({ where });
    expect(returned.executionStatus).toBe('REVISION_REQUESTED');
    const resubmit = { ...where, revision: returned.revision, responses, action: 'resubmit' };
    const results = await Promise.all([
      executeWorkOrder(resubmit),
      connection.run(peer, () => executeWorkOrder(resubmit)),
    ]);
    expect(results.some((r) => r.ok)).toBe(true);
    expect(await executeWorkOrder(resubmit)).toMatchObject({
      ok: true,
      revision: returned.revision + 1,
    });
    expect(await db.workOrder.findUnique({ where })).toMatchObject({
      submissionNumber: 2,
      executionStatus: 'UNDER_REVIEW',
    });
    expect(
      await db.workOrderReview.findUnique({ where: { submissionId: decision.submissionId } }),
    ).toMatchObject({ remarks: 'Check reading', finalizedAt: expect.any(Date) });
    for (const event of ['REVISION_REQUESTED', 'RESUBMITTED_FOR_REVIEW'] as const)
      expect(await db.workOrderHistory.count({ where: { workOrderId: address.id, event } })).toBe(
        1,
      );
  } finally {
    await peer.$disconnect();
  }
});

it.each(['saveDraft', 'submit'] as const)(
  'commits either a racing %s or a worker transfer at the same revision',
  async (action) => {
    const { id, worker } = await assignment();
    await executeWorkOrder({ id, revision: 1, action: 'start' });
    const next = await claimant();
    const transfer = { ...(await releaseCommand(id)), action: 'reassign', replacementId: next.id };
    const responses = { [definition.fields[0]!.id]: 'From original worker' };
    const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
    try {
      await peer.$connect();
      const [update, change] = await Promise.all([
        executeWorkOrder({ id, action, revision: 2, responses }),
        connection.run(peer, () => changeAssignment(transfer)),
      ]);
      expect(update.ok).toBe(!change.ok);
      if (update.ok) expect((await changeAssignment({ ...transfer, revision: 3 })).ok).toBe(true);
      const order = await db.workOrder.findUniqueOrThrow({
        where: { id },
        include: { submissions: true },
      });
      expect(order).toMatchObject({
        assignedToId: next.id,
        startedAt: null,
        responses: update.ok ? responses : null,
      });
      expect(order.submissions).toHaveLength(update.ok && action === 'submit' ? 1 : 0);
      if (order.submissions.length) expect(order.submissions[0]?.submittedBy).toBe(worker.id);
    } finally {
      await peer.$disconnect();
    }
  },
);

it('serializes reviewer transfer against approval and never attributes the old decision to the replacement', async () => {
  const {
    address: { id },
    reviewer,
    decision,
  } = await claimedAttempt();
  const next = await reviewerActor();
  const transfer = {
    ...(await releaseCommand(id, 'REVIEWER')),
    action: 'reassign',
    replacementId: next.id,
  };
  const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
  try {
    await peer.$connect();
    const [change, approval] = await Promise.all([
      changeAssignment(transfer),
      connection.run(peer, () =>
        finalizeReview({ ...decision, content: { ...decision.content, decision: 'APPROVE' } }),
      ),
    ]);
    expect(change.ok).toBe(!approval.ok);
    const order = await db.workOrder.findUniqueOrThrow({ where: { id } });
    expect(order).toMatchObject(
      approval.ok
        ? { reviewerId: reviewer.id, executionStatus: 'COMPLETED' }
        : { reviewerId: next.id, executionStatus: 'UNDER_REVIEW' },
    );
    const review = await db.workOrderReview.findUnique({
      where: { submissionId: decision.submissionId },
    });
    expect(review?.finalizedById ?? null).toBe(approval.ok ? reviewer.id : null);
  } finally {
    await peer.$disconnect();
  }
});

it('prevents a former reviewer from discovering or claiming a vacant worker role', async () => {
  const {
    address: { id },
    reviewer,
  } = await claimedAttempt();
  expect((await changeAssignment(await releaseCommand(id, 'REVIEWER'))).ok).toBe(true);
  expect((await changeAssignment(await releaseCommand(id))).ok).toBe(true);
  await db.user.update({ where: { id: reviewer.id }, data: { role: 'WORKER' } });
  const { sessionVersion } = await db.user.findUniqueOrThrow({ where: { id: reviewer.id } });
  vi.mocked(requireWorker).mockResolvedValue({ ...reviewer, version: sessionVersion });
  const order = (await workOrderDetails(id))!;
  expect((await listAvailableWork({ search: order.referenceNumber })).total).toBe(0);
  const pool = await listAvailableWork({ sort: 'referenceNumber', order: 'desc' });
  expect(pool.rows.map((row) => row.id)).not.toContain(id);
  vi.mocked(requireWorker).mockResolvedValueOnce(await claimant());
  const eligible = await listAvailableWork({ sort: 'referenceNumber', order: 'desc' });
  expect(eligible.rows.map((row) => row.id)).toContain(id);
  expect(eligible.total).toBe(pool.total + 1);
  expect(await availableWorkDetails(id)).toBeNull();
  expect((await claimWorkOrder({ id, revision: order.revision })).ok).toBe(false);
});

it('assigns one reviewer across connections and preserves the worker snapshot on retry', async () => {
  const { request, worker, responses } = await submittedOrder();
  const { id } = request;
  const a = await reviewerActor(),
    b = await reviewerActor();
  const auth = vi.mocked(requireReviewer);
  auth.mockResolvedValue(a);
  expect((await claimReview({ ...request, reviewerId: b.id })).ok).toBe(false);
  expect((await claimReview({ ...request, revision: 2 })).ok).toBe(false);
  for (const invalid of [worker, { ...a, deadline: 0 }, { ...a, version: a.version + 1 }]) {
    auth.mockResolvedValueOnce(invalid);
    expect((await claimReview(request)).ok).toBe(false);
  }
  const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
  try {
    await peer.$connect();
    auth.mockResolvedValueOnce(a).mockResolvedValueOnce(b);
    const results = await Promise.all([
      claimReview(request),
      connection.run(peer, () => claimReview(request)),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const winner = results[0].ok ? a : b;
    auth.mockResolvedValue(winner);
    expect(await claimReview(request)).toMatchObject({ ok: true, alreadyAssigned: true });
    expect(await availableReviewDetails(id)).toBeNull();
    expect(await myReviewDetails(id)).toMatchObject({
      executionStatus: 'UNDER_REVIEW',
      revision: 4,
    });
    expect(await myWorkExecution(id)).toMatchObject({ responses, executionStatus: 'UNDER_REVIEW' });
    expect((await executeWorkOrder({ action: 'saveDraft', id, revision: 4, responses })).ok).toBe(
      false,
    );
    auth.mockResolvedValue(results[0].ok ? b : a);
    expect((await claimReview(request)).ok).toBe(false);
    expect(await myReviewDetails(id)).toBeNull();
    const order = await db.workOrder.findUniqueOrThrow({
      where: { id },
      include: { submissions: true },
    });
    expect(order).toMatchObject({
      assignedToId: worker.id,
      reviewerId: winner.id,
      revision: 4,
      submissionNumber: 1,
      responses,
    });
    expect(
      await db.workOrderHistory.findMany({ where: { workOrderId: id, event: 'REVIEW_CLAIMED' } }),
    ).toMatchObject([
      {
        actorId: winner.id,
        submissionId: order.submissions[0]!.id,
        revision: 4,
        createdAt: order.reviewerClaimedAt,
      },
    ]);
  } finally {
    await peer.$disconnect();
  }
});

it('refreshes stale review warnings and rolls back the claim if threshold logging fails', async () => {
  const reviewer = await reviewerActor();
  vi.mocked(requireReviewer).mockResolvedValue(reviewer);
  vi.stubEnv('REVIEWER_RECOMMENDED_ACTIVE_ORDERS', '1');
  try {
    const first = (await submittedOrder()).request;
    const second = (await submittedOrder()).request;
    const third = (await submittedOrder()).request;
    expect((await claimReview(first)).ok).toBe(true);
    const highReviews = async () => {
      vi.mocked(requireRole).mockResolvedValueOnce({
        id: admin,
        name: 'Admin',
        role: 'ADMIN',
        email: 'admin@example.org',
      });
      return listUsers({ role: 'REVIEWER', search: 'High Workload', limit: 50 });
    };
    expect((await highReviews()).rows.some((row) => row.id === reviewer.id)).toBe(false);
    const acknowledgement = { active: 1, recommended: 1 };
    expect(await claimReview(second)).toEqual({ ok: false, warning: acknowledgement });
    expect(
      await claimReview({ ...second, acknowledgement: { active: 1, recommended: 2 } }),
    ).toEqual({ ok: false, warning: acknowledgement });
    await db.$executeRaw`CREATE TRIGGER fail_review BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='WORKLOAD_THRESHOLD_EXCEEDED' BEGIN SELECT RAISE(ABORT,'failed'); END`;
    try {
      expect((await claimReview({ ...second, acknowledgement })).ok).toBe(false);
      expect(await availableReviewDetails(second.id)).toMatchObject({
        revision: 3,
        reviewerClaimedAt: null,
      });
      expect(
        await db.workOrderHistory.count({
          where: { workOrderId: second.id, event: 'REVIEW_CLAIMED' },
        }),
      ).toBe(0);
    } finally {
      await db.$executeRaw`DROP TRIGGER fail_review`;
    }
    expect((await claimReview({ ...second, acknowledgement })).ok).toBe(true);
    const high = await highReviews();
    expect(high.workload[reviewer.id]).toBe(2);
    expect(high.reviewRecommended).toBe(1);
    expect((await userDetails(reviewer.id))?.workload).toEqual({ active: 2, recommended: 1 });
    expect(await claimReview({ ...third, acknowledgement })).toEqual({
      ok: false,
      warning: { active: 2, recommended: 1 },
    });
    expect(
      (await claimReview({ ...third, acknowledgement: { active: 2, recommended: 1 } })).ok,
    ).toBe(true);
    expect(
      await db.workOrderHistory.findMany({
        where: { actorId: reviewer.id, event: 'WORKLOAD_THRESHOLD_EXCEEDED' },
      }),
    ).toMatchObject([
      {
        workOrderId: second.id,
        activeWorkload: 2,
        recommendedWorkload: 1,
        submissionId: expect.any(String),
      },
    ]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it('counts only the owner who can act throughout the review cycle', async () => {
  const { worker, id } = await assignment();
  const reviewer = await db.user.create({
    data: {
      name: 'Reviewer',
      role: 'REVIEWER',
      email: crypto.randomUUID() + '@example.org',
      passwordHash: 'unused',
    },
  });
  const available = await run(create(base, 'createAndPublish'));
  expect(await db.workOrder.count({ where: { ...activeWork, id: available.id } })).toBe(0);
  const counts = async (work: number, reviews: number) => {
    expect((await userDetails(worker.id))?.workload?.active).toBe(work);
    expect((await userDetails(reviewer.id))?.workload?.active).toBe(reviews);
    vi.mocked(requireRole).mockResolvedValueOnce({
      id: admin,
      name: 'Admin',
      role: 'ADMIN',
      email: 'admin@example.org',
    });
    const directory = await listUsers({ role: 'REVIEWER', search: reviewer.email });
    expect(directory.workload[reviewer.id] ?? 0).toBe(reviews);
    expect(await db.workOrder.count({ where: { ...activeReviews, reviewerId: reviewer.id } })).toBe(
      reviews,
    );
    expect(await db.workOrder.count({ where: { ...activeReviews, reviewerId: worker.id } })).toBe(
      0,
    );
  };
  await counts(1, 0);
  await executeWorkOrder({ action: 'enRoute', id, revision: 1 });
  await counts(1, 0);
  await executeWorkOrder({ action: 'start', id, revision: 2 });
  await counts(1, 0);
  const responses = { [definition.fields[0]!.id]: 'reading' };
  await executeWorkOrder({ action: 'submit', id, revision: 3, responses });
  await counts(0, 0);

  // Exercise the database transitions before the reviewer actions are available.
  const where = { id };
  const revision = { increment: 1 };
  await db.workOrder.update({
    where,
    data: {
      reviewerId: reviewer.id,
      reviewerClaimedAt: new Date(),
      executionStatus: 'UNDER_REVIEW',
      revision,
    },
  });
  await counts(0, 1);
  const first = await db.workOrderSubmission.findFirstOrThrow({
    where: { workOrderId: id, number: 1 },
  });
  await db.workOrderReview.create({
    data: {
      submissionId: first.id,
      reviewerId: reviewer.id,
      decision: 'REQUEST_REVISION',
      remarks: 'Check reading',
      finalizedById: reviewer.id,
      finalizedAt: new Date(),
    },
  });
  await db.workOrder.update({ where, data: { executionStatus: 'REVISION_REQUESTED', revision } });
  await counts(1, 0);
  vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', '1');
  try {
    vi.mocked(requireRole).mockResolvedValueOnce({
      id: admin,
      name: 'Admin',
      role: 'ADMIN',
      email: 'admin@example.org',
    });
    expect(
      (await listUsers({ search: 'Active work orders: 1', limit: 50 })).workload[worker.id],
    ).toBe(1);
    expect(await claimWorkOrder({ id: available.id, revision: 0 })).toEqual({
      ok: false,
      warning: { active: 1, recommended: 1 },
    });
  } finally {
    vi.unstubAllEnvs();
  }
  await db.workOrder.update({
    where,
    data: { executionStatus: 'UNDER_REVIEW', submittedAt: new Date(), revision },
  });
  await counts(0, 1);
  const second = await db.workOrderSubmission.findFirstOrThrow({
    where: { workOrderId: id, number: 2 },
  });
  const completedAt = new Date();
  await db.workOrderReview.create({
    data: {
      submissionId: second.id,
      reviewerId: reviewer.id,
      decision: 'APPROVE',
      finalizedAt: completedAt,
      finalizedById: reviewer.id,
    },
  });
  await db.workOrder.update({
    where,
    data: { executionStatus: 'COMPLETED', completedAt, revision },
  });
  expect(await exportedDefinition(where.id, 'COMPLETED')).not.toHaveProperty('executionStatus');
  expect(await reportData(id, actor, () => {})).toMatchObject({
    number: 2,
    remarks: '',
    files: [],
  });
  await counts(0, 0);
});

it('records one new threshold crossing after submission reduces active workload', async () => {
  vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', '1');
  try {
    const { worker, id } = await assignment();
    const crossings = [];
    for (let round = 0; round < 2; round++) {
      const order = await run(create(base, 'createAndPublish'));
      const request = { id: order.id, revision: 0 };
      const acknowledgement = { active: 1, recommended: 1 };
      expect(await claimWorkOrder(request)).toEqual({ ok: false, warning: acknowledgement });
      expect((await claimWorkOrder({ ...request, acknowledgement })).ok).toBe(true);
      expect(await claimWorkOrder(request)).toMatchObject({ alreadyAssigned: true });
      crossings.push(order.id);
      if (round === 0) {
        expect((await executeWorkOrder({ id, revision: 1, action: 'start' })).ok).toBe(true);
        expect(
          (
            await executeWorkOrder({
              id,
              revision: 2,
              action: 'submit',
              responses: { [definition.fields[0]!.id]: 'final' },
            })
          ).ok,
        ).toBe(true);
      }
    }
    const events = await db.workOrderHistory.findMany({
      where: { actorId: worker.id, event: 'WORKLOAD_THRESHOLD_EXCEEDED' },
    });
    expect(events.map((event) => event.workOrderId).sort()).toEqual(crossings.sort());
  } finally {
    vi.unstubAllEnvs();
  }
});

it('fails closed when the submission snapshot is missing', async () => {
  const { id } = await assignment();
  await executeWorkOrder({ action: 'start', id, revision: 1 });
  const responses = { [definition.fields[0]!.id]: 'final' };
  const sqlite = new DatabaseSync(file);
  const trigger = sqlite
    .prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='snapshot_submission'")
    .get();
  try {
    sqlite.exec('DROP TRIGGER snapshot_submission');
    const submit = { action: 'submit', id, revision: 2, responses };
    expect((await executeWorkOrder(submit)).ok).toBe(false);
    expect(await myWorkExecution(id)).toMatchObject({
      executionStatus: 'IN_PROGRESS',
      revision: 2,
    });
    expect(
      await db.workOrderHistory.count({
        where: { workOrderId: id, event: 'SUBMITTED_FOR_REVIEW' },
      }),
    ).toBe(0);
    // Simulate an inconsistent legacy row with otherwise valid answers.
    await db.workOrder.update({
      where: { id },
      data: { executionStatus: 'AWAITING_REVIEW', responses, submittedAt: new Date(), revision: 3 },
    });
    await expect(myWorkExecution(id)).rejects.toMatchObject({ code: 'P2025' });
    expect((await executeWorkOrder(submit)).ok).toBe(false);
  } finally {
    sqlite.exec(String(trigger!.sql));
    sqlite.close();
  }
});

it('rolls back failed submissions and prevents competing saves from overwriting final answers', async () => {
  const { id } = await assignment();
  await executeWorkOrder({ action: 'start', id, revision: 1 });
  const field = definition.fields[0]!.id;
  const submit = { action: 'submit', id, revision: 2, responses: { [field]: 'final' } };
  await db.$executeRaw`CREATE TRIGGER fail_submit BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='SUBMITTED_FOR_REVIEW' BEGIN SELECT RAISE(ABORT,'failed'); END`;
  try {
    expect((await executeWorkOrder(submit)).ok).toBe(false);
    expect(await db.workOrderSubmission.count({ where: { workOrderId: id } })).toBe(0);
    expect(await myWorkExecution(id)).toMatchObject({
      revision: 2,
      executionStatus: 'IN_PROGRESS',
      submittedAt: null,
      responses: {},
    });
  } finally {
    await db.$executeRaw`DROP TRIGGER fail_submit`;
  }
  const draft = { ...submit, action: 'saveDraft', responses: { [field]: 'draft' } };
  const [a, b] = await Promise.all([executeWorkOrder(submit), executeWorkOrder(draft)]);
  expect(a.ok).toBe(!b.ok);
  expect(await myWorkExecution(id)).toMatchObject({
    revision: 3,
    executionStatus: a.ok ? 'AWAITING_REVIEW' : 'IN_PROGRESS',
    responses: a.ok ? submit.responses : draft.responses,
  });
});

it('denies forged, revoked, expired and non-owner execution requests', async () => {
  const { worker, id } = await assignment();
  const auth = vi.mocked(requireWorker);
  const start = { action: 'start', id, revision: 1 };
  auth.mockRejectedValueOnce(new Error('denied'));
  await expect(executeWorkOrder(null)).rejects.toThrow('denied');
  for (const change of [
    { revision: -1 },
    { id: 'invalid' },
    { action: 'submit' },
    { workerId: worker.id },
    { startedAt: new Date() },
  ]) {
    expect((await executeWorkOrder({ ...start, ...change })).ok).toBe(false);
  }
  for (const user of [
    await claimant(),
    actor,
    { ...worker, deadline: 0 },
    { ...worker, version: 1 },
  ]) {
    auth.mockResolvedValueOnce(user);
    expect((await executeWorkOrder(start)).ok).toBe(false);
  }
  expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
    revision: 1,
    startedAt: null,
  });
});

it('serializes competing response saves and rolls back if the event fails', async () => {
  const { id } = await assignment();
  await executeWorkOrder({ id, action: 'start', revision: 1 });
  const save = (answer: string) =>
    executeWorkOrder({
      id,
      revision: 2,
      action: 'saveDraft',
      responses: { [definition.fields[0]!.id]: answer },
    });
  const sqlite = new DatabaseSync(file);
  try {
    sqlite.exec(
      "CREATE TRIGGER fail_save BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='RESPONSES_SAVED' BEGIN SELECT RAISE(ABORT,'failed'); END",
    );
    expect((await save('failed')).ok).toBe(false);
    expect(await myWorkExecution(id)).toMatchObject({
      revision: 2,
      responses: {},
      draftSavedAt: null,
    });
  } finally {
    sqlite.exec('DROP TRIGGER fail_save');
    sqlite.close();
  }
  const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
  try {
    await peer.$connect();
    const results = await Promise.all([save('first'), connection.run(peer, () => save('second'))]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(await myWorkExecution(id)).toMatchObject({
      revision: 3,
      responses: { [definition.fields[0]!.id]: results[0].ok ? 'first' : 'second' },
    });
    expect(
      await db.workOrderHistory.count({ where: { workOrderId: id, event: 'RESPONSES_SAVED' } }),
    ).toBe(1);
  } finally {
    await peer.$disconnect();
  }
});

it('requires a complete assignment on a published order and blocks unpublication', async () => {
  const worker = await db.user.create({
    data: { name: 'Worker', email: 'worker@example.org', passwordHash: 'unused' },
  });
  const content = await template('Assignment inspection');
  const { id } = await run(create(content));
  const where = { id };
  const assignment = { assignedToId: worker.id, claimedAt: new Date() };
  await expect(db.workOrder.update({ where, data: assignment })).rejects.toThrow();
  await run({ action: 'publish', id, revision: 0, content });
  for (const data of [
    { assignedToId: worker.id },
    { claimedAt: assignment.claimedAt },
    { ...assignment, assignedToId: crypto.randomUUID() },
  ]) {
    await expect(db.workOrder.update({ where, data })).rejects.toThrow();
  }
  const assigned = await db.workOrder.update({ where, data: assignment });
  await reject({ action: 'unpublish', id, revision: assigned.revision });
  await expect(
    db.workOrder.update({
      where,
      data: { status: 'DRAFT', publishedAt: null },
    }),
  ).rejects.toThrow();
  await expect(db.user.delete({ where: { id: worker.id } })).rejects.toThrow();
  expect(await db.workOrder.findUnique({ where })).toEqual(assigned);
  const history = {
    workOrderId: id,
    referenceNumber: assigned.referenceNumber,
    revision: assigned.revision,
    actorId: worker.id,
  };
  await db.workOrderHistory.create({ data: { ...history, event: 'CLAIMED' } });
  const crossing = { ...history, event: 'WORKLOAD_THRESHOLD_EXCEEDED' as const };
  await expect(db.workOrderHistory.create({ data: crossing })).rejects.toThrow();
  await db.workOrderHistory.create({
    data: { ...crossing, activeWorkload: 6, recommendedWorkload: 5 },
  });
});

it('protects every public read and command before parsing', async () => {
  for (const read of [listEligibleTemplates, listWorkOrders, () => workOrderDetails('bad')]) {
    vi.mocked(requireRole).mockRejectedValueOnce(new Error('denied'));
    await expect(read()).rejects.toThrow('denied');
    expect(requireRole).toHaveBeenLastCalledWith(['ADMIN']);
  }
  vi.mocked(requireAdministrator).mockRejectedValueOnce(new Error('denied'));
  await expect(manageWorkOrder({})).rejects.toThrow('denied');
});
it('rejects expired, revoked, inactive, demoted and restricted administrators inside writes', async () => {
  const request = create();
  for (const change of [{ deadline: 0 }, { version: 1 }]) {
    vi.mocked(requireAdministrator).mockResolvedValueOnce({ ...actor, ...change });
    await reject(request);
  }
  for (const change of [
    { role: 'WORKER' as const },
    { role: 'REVIEWER' as const },
    { isActive: false },
    { mustChangePassword: true },
  ]) {
    const user = await db.user.create({
      data: {
        name: 'Other',
        email: crypto.randomUUID() + '@example.org',
        passwordHash: 'unused',
        role: 'ADMIN',
        ...change,
      },
    });
    vi.mocked(requireAdministrator).mockResolvedValueOnce({ ...actor, id: user.id });
    await reject(request);
  }
  expect(
    await db.workOrderHistory.count({ where: { creationRequestId: request.creationRequestId } }),
  ).toBe(0);
});

it('deduplicates concurrent creation, guards deletion and keeps actor and reference after deletion', async () => {
  const request = create();
  const [one, two] = await Promise.all([run(request), run(request)]);
  expect(one).toEqual(two);
  const { id, referenceNumber } = one;
  await reject({ ...request, action: 'createAndPublish' });
  await reject({ ...request, content: { ...base, title: 'Different' } });
  await reject({ id, revision: 0, action: 'unpublish' });
  const edits = await Promise.all(
    ['First', 'Second'].map((title) =>
      manageWorkOrder({ action: 'save', id, revision: 0, content: { ...base, title } }),
    ),
  );
  expect(edits.filter((result) => result.ok)).toHaveLength(1);
  await reject(request);
  await reject({ id, revision: 0, action: 'delete' });
  expect(await manageWorkOrder({ id, revision: 1, action: 'delete' })).toMatchObject({
    ok: true,
    deleted: true,
  });
  await reject(request);
  expect(await workOrderDetails(id)).toBeNull();
  const events = await db.workOrderHistory.findMany({
    where: { referenceNumber },
    orderBy: { revision: 'asc' },
  });
  expect(events.map((e) => e.event)).toEqual(['CREATED', 'UPDATED', 'DELETED']);
  expect(events.every((e) => e.actorId === admin && e.workOrderId === null)).toBe(true);
});

it('pins publications, requires explicit refresh and preserves publication history', async () => {
  const content = await template('Motor');
  const request = create(content, 'createAndPublish');
  const original = await run(request);
  expect(await run(request)).toEqual(original);
  const { id } = original;
  const prior = await workOrderDetails(id);
  expect(prior?.status).toBe('PUBLISHED');
  for (const action of ['save', 'publish']) await reject({ action, id, revision: 0, content });
  await reject({ action: 'delete', id, revision: 0 });
  const next = await db.workOrderTemplateVersion.create({
    data: {
      name: 'Motor',
      templateId: content.templateId,
      version: 2,
      publishedBy: admin,
      definition,
    },
  });
  expect(await workOrderDetails(id)).toMatchObject({
    templateCurrent: false,
    templateVersion: { version: 1 },
    latestVersion: { version: 2, fieldCount: 1, requiredCount: 1 },
  });
  await run({ action: 'unpublish', id, revision: 0 });
  await reject({ action: 'delete', id, revision: 1 });
  await reject({ action: 'unpublish', id, revision: 1 });
  await reject(create(content));
  await reject({ action: 'publish', id, revision: 1, content });
  await run({ action: 'save', id, revision: 1, content: { ...content, title: 'Changed' } });
  const updated = { ...content, templateVersionId: next.id };
  await run({ action: 'save', id, revision: 2, content: updated });
  const publish = { action: 'publish', id, revision: 3, content: updated };
  const results = await Promise.all([manageWorkOrder(publish), manageWorkOrder(publish)]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  const details = await workOrderDetails(id);
  expect(details).toMatchObject({
    revision: 4,
    firstPublishedAt: prior?.firstPublishedAt,
    referenceNumber: original.referenceNumber,
    templateCurrent: true,
  });
  expect(
    details?.history.filter((e) => e.event === 'PUBLISHED').map((e) => e.templateVersion?.version),
  ).toEqual([2, 1]);
  expect(details?.history.find((e) => e.event === 'TEMPLATE_CHANGED')).toMatchObject({
    previousVersion: { version: 1 },
    templateVersion: { version: 2 },
  });
  expect(JSON.stringify(details)).not.toMatch(
    /passwordHash|creationRequestId|definition|sessionVersion/,
  );
});

it('excludes inactive, missing, draft-only and invalid latest versions while retaining historical details', async () => {
  const content = await template('Inactive');
  const { id } = await run(create(content));
  const draft = await db.workOrderTemplate.create({
    data: {
      draftNameKey: 'unfinished',
      draftName: 'Unfinished',
      draftDefinition: definition,
      createdBy: admin,
      updatedBy: admin,
    },
  });
  await db.workOrderTemplate.update({
    where: { id: content.templateId },
    data: { isActive: false },
  });
  const invalid = await template('Invalid');
  const broken = await db.workOrderTemplateVersion.create({
    data: {
      templateId: invalid.templateId,
      name: 'Invalid',
      publishedBy: admin,
      version: 2,
      definition: {},
    },
  });
  for (const selection of [
    content,
    invalid,
    { ...invalid, templateVersionId: broken.id },
    { ...base, templateId: draft.id },
    { ...base, templateId: crypto.randomUUID() },
    { ...base, templateVersionId: crypto.randomUUID() },
  ])
    await reject(create(selection));
  const choices = await listEligibleTemplates();
  expect(
    choices.some((t) => [draft.id, invalid.templateId, content.templateId].includes(t.templateId)),
  ).toBe(false);
  expect(choices.find((t) => t.templateId === base.templateId)).toMatchObject({
    version: 1,
    requiredCount: 1,
  });
  await run({ action: 'save', id, revision: 0, content: { ...content, location: 'Site' } });
  await reject({ action: 'publish', id, revision: 1, content });
  expect(await workOrderDetails(id)).toMatchObject({
    templateActive: false,
    latestVersion: null,
    templateVersion: { version: 1 },
  });
  await run({ action: 'publish', id, revision: 1, content: base });
});

it('searches literal text, filters, orders by business priority and clamps pages', async () => {
  const content = await template('Directory');
  for (const [i, priority] of ['NORMAL', 'URGENT', 'LOW', 'HIGH'].entries()) {
    await run(
      create({
        ...content,
        priority,
        ...{
          location: 'Site ' + i,
          targetAsset: i === 0 ? '50%_gauge' : null,
          dueDate: i === 1 ? '2027-01-02' : null,
        },
      }),
    );
  }
  const list = await listWorkOrders({
    search: 'DIRECTORY',
    sort: 'priority',
    order: 'desc',
    page: 10,
  });
  expect(list.page).toBe(1);
  expect(list.rows.map((r) => r.priority)).toEqual(['URGENT', 'HIGH', 'NORMAL', 'LOW']);
  expect(typeof list.rows[0]?.version).toBe('number');
  expect(typeof list.rows[0]?.revision).toBe('number');
  expect(list.rows[0]?.createdAt).toBeInstanceOf(Date);
  expect((await listWorkOrders({ search: '%_' })).total).toBe(1);
  expect((await listWorkOrders({ search: 'site ', priority: 'LOW', status: 'DRAFT' })).total).toBe(
    1,
  );
  expect((await listWorkOrders({ search: list.rows[0]!.referenceNumber })).total).toBe(1);
  expect(
    (await listWorkOrders({ search: 'Directory', sort: 'dueDate', order: 'asc' })).rows[0]
      ?.priority,
  ).toBe('URGENT');
});

it('rolls back when an event cannot be recorded', async () => {
  const request = create({ ...base, title: 'Rollback' });
  const before = await db.workOrderSequence.findMany();
  const other = new DatabaseSync(file);
  other.exec(
    "CREATE TRIGGER fail_event BEFORE INSERT ON WorkOrderHistory BEGIN SELECT RAISE(ABORT,'failed'); END",
  );
  try {
    await reject(request);
    expect(await db.workOrderSequence.findMany()).toEqual(before);
    expect(await db.workOrder.count({ where: { title: 'Rollback' } })).toBe(0);
  } finally {
    other.exec('DROP TRIGGER fail_event');
    other.close();
  }
});

it('recovers when a competing SQLite writer releases the lock', async () => {
  const other = new DatabaseSync(file);
  other.exec('BEGIN IMMEDIATE');
  const release = setTimeout(() => other.exec('ROLLBACK'), 15);
  try {
    await run(create());
  } finally {
    clearTimeout(release);
    other.close();
  }
});

it('stops retrying persistent contention without consuming a reference', async () => {
  const other = new DatabaseSync(file);
  const request = create();
  const before = await db.workOrderSequence.findMany();
  other.exec('BEGIN IMMEDIATE');
  try {
    await reject(request);
  } finally {
    other.close();
  }
  expect(await db.workOrderSequence.findMany()).toEqual(before);
  expect(
    await db.workOrderHistory.count({ where: { creationRequestId: request.creationRequestId } }),
  ).toBe(0);
  await run(request);
});

it('attributes a draft update to its editor and ignores an unpublished template draft', async () => {
  const content = await template('Retained');
  await db.workOrderTemplate.update({
    where: { id: content.templateId },
    data: { draftNameKey: 'renamed', draftName: 'Renamed', draftDefinition: definition },
  });
  const { id } = await run(create(content));
  const editor = await db.user.create({
    data: { email: 'editor@example.org', role: 'ADMIN', name: 'Editor', passwordHash: 'unused' },
  });
  vi.mocked(requireAdministrator).mockResolvedValueOnce({ ...actor, id: editor.id });
  await run({ action: 'publish', id, revision: 0, content: { ...content, title: 'Correction' } });
  const details = await workOrderDetails(id);
  expect(details).toMatchObject({
    createdBy: admin,
    updatedBy: editor.id,
    templateVersion: { name: 'Retained', version: 1 },
    templateCurrent: true,
  });
  expect(
    details?.history.filter((e) => e.revision === 1).map((e) => [e.event, e.actor.id]),
  ).toEqual([
    ['PUBLISHED', editor.id],
    ['UPDATED', editor.id],
  ]);
});

it('commits exactly one outcome when publication and deletion compete for a draft', async () => {
  const { id, referenceNumber } = await run(create());
  const [publication, deletion] = await Promise.all([
    manageWorkOrder({ action: 'publish', id, revision: 0, content: base }),
    manageWorkOrder({ action: 'delete', id, revision: 0 }),
  ]);
  expect(publication.ok).toBe(!deletion.ok);
  const events = await db.workOrderHistory.findMany({
    where: { referenceNumber },
    orderBy: { revision: 'asc' },
    select: { event: true, revision: true, workOrderId: true },
  });
  const workOrderId = publication.ok ? id : null;
  expect(events).toEqual([
    { event: 'CREATED', revision: 0, workOrderId },
    { event: publication.ok ? 'PUBLISHED' : 'DELETED', revision: 1, workOrderId },
  ]);
  const details = await workOrderDetails(id);
  if (publication.ok) expect(details).toMatchObject({ status: 'PUBLISHED', revision: 1 });
  else expect(details).toBeNull();
});

it('rechecks the latest template after losing a publication race', async () => {
  const content = await template('Race');
  const { id } = await run(create(content));
  const other = new DatabaseSync(file);
  other.exec('BEGIN IMMEDIATE');
  other
    .prepare(
      'INSERT INTO WorkOrderTemplateVersion (id,templateId,version,name,definition,publishedBy) VALUES (?,?,2,?,?,?)',
    )
    .run(crypto.randomUUID(), content.templateId, 'Race', JSON.stringify(definition), admin);
  const release = setTimeout(() => other.exec('COMMIT'), 15);
  try {
    expect(await manageWorkOrder({ action: 'publish', id, revision: 0, content })).toMatchObject({
      ok: false,
      message: expect.stringContaining('latest published'),
    });
    expect(await workOrderDetails(id)).toMatchObject({
      revision: 0,
      status: 'DRAFT',
      templateCurrent: false,
      history: [{ event: 'CREATED' }],
    });
  } finally {
    clearTimeout(release);
    other.close();
  }
});

it('compares normalized points on retry and preserves or clears coordinates explicitly', async () => {
  const content = { ...base, location: 'Floor 2', latitude: -6.1234567, longitude: 106.8 };
  const request = create(content);
  const { id } = await run(request);
  expect(await run({ ...request, content: { ...content, latitude: -6.123457 } })).toMatchObject({
    id,
  });
  await reject({ ...request, content: { ...content, longitude: 0 } });
  const sqlite = new DatabaseSync(file);
  try {
    for (const pair of [
      [0, null],
      [null, 0],
      [91, 0],
      [0, -181],
      ['bad', 0],
    ] as const) {
      expect(() =>
        sqlite.prepare('UPDATE WorkOrder SET latitude=?, longitude=? WHERE id=?').run(...pair, id),
      ).toThrow(/CHECK constraint/);
    }
  } finally {
    sqlite.close();
  }
  await run({ action: 'save', id, revision: 0, content: { ...content, latitude: 0 } });
  await run({ action: 'publish', id, revision: 1, content: { ...base, location: 'Floor 2' } });
  expect(await workOrderDetails(id)).toMatchObject({
    latitude: 0,
    longitude: 106.8,
    location: 'Floor 2',
  });
  await run({ action: 'unpublish', id, revision: 2 });
  await run({
    action: 'save',
    id,
    revision: 3,
    content: { ...content, latitude: null, longitude: null },
  });
  expect(await workOrderDetails(id)).toMatchObject({
    latitude: null,
    longitude: null,
    location: 'Floor 2',
  });
});

it('sorts matching assignment requests before paging and excludes reasons from search', async () => {
  for (let i = 0; i < 11; i++) {
    const { worker, id } = await assignment('Queue % ' + String(i).padStart(2, '0'));
    await createPending(await requestFor(id, worker));
  }
  const { worker, id } = await assignment('Queue % nominated');
  const nominee = await claimant();
  const nominated = await createPending({
    ...(await requestFor(id, worker)),
    type: 'REASSIGNMENT',
    nominatedUserId: nominee.id,
  });
  for (const order of ['asc', 'desc']) {
    const list = await listAssignmentRequests({ search: 'queue %', sort: 'nominee', order });
    expect(list.rows[0]?.id).toBe(nominated);
    expect(list.total).toBe(12);
  }
  const query = { search: 'queue %', sort: 'title', role: 'WORKER', type: 'RELEASE', order: 'asc' };
  expect(await listAssignmentRequests({ ...query, page: 99 })).toMatchObject({
    page: 2,
    total: 11,
    rows: [{ workOrder: { title: 'Queue % 10' } }],
  });
  expect((await listAssignmentRequests({ ...query, order: 'desc' })).rows[0]?.workOrder.title).toBe(
    'Queue % 10',
  );
  expect((await listAssignmentRequests({ ...query, role: 'REVIEWER' })).total).toBe(0);
  expect((await listAssignmentRequests({ search: 'Temporary absence' })).total).toBe(0);
  await expect(listAssignmentRequests({ sort: 'reason' })).rejects.toThrow();
  await expect(listAssignmentRequests({ order: 'invalid' })).rejects.toThrow();
});

const cancelInput = (id: string, revision: number, pendingIds: string[] = []) => ({
  id,
  revision,
  pendingIds,
  confirmed: true,
  reason: ' Retired ',
});

const amend = (id: string, revision: number, changes: object) =>
  amendWorkOrder({ id, revision, changes, reason: '  Correct details  ' });

it('amends untouched scope, normalizes inputs and audits only effective changes', async () => {
  const original = { ...base, instructions: 'Retain' };
  const { id } = await run(create(original, 'createAndPublish'));
  expect((await workOrderDetails(id, true))?.scopeEditable).toBe(true);
  const changes = {
    title: ' Pump B ',
    location: 'Station',
    targetAsset: 'Motor',
    latitude: '-6,1',
    longitude: 106.5,
    dueDate: '2020-01-01',
  };
  expect(await amend(id, 0, changes)).toEqual({ ok: true });
  expect(await amend(id, 0, changes)).toEqual({ ok: true });
  expect((await amend(id, 0, { title: 'Another' })).ok).toBe(false);
  expect((await amend(id, 1, { title: ' Pump B ' })).ok).toBe(false);
  expect(await exportedDefinition(id, 'all')).toMatchObject({
    title: 'Pump B',
    latitude: -6.1,
    longitude: 106.5,
  });
  const details = await workOrderDetails(id);
  expect(details).toMatchObject({
    revision: 1,
    title: 'Pump B',
    instructions: 'Retain',
    latitude: -6.1,
    longitude: 106.5,
    templateVersionId: base.templateVersionId,
  });
  expect(details?.history.filter((h) => h.event === 'AMENDED')).toMatchObject([
    {
      actor: { id: admin },
      administrativeReason: 'Correct details',
      revision: 1,
      changes: [
        { field: 'title', before: 'Pump', after: 'Pump B' },
        { field: 'targetAsset', before: null, after: 'Motor' },
        { field: 'location', before: null, after: 'Station' },
        { field: 'latitude', before: null, after: -6.1 },
        { field: 'longitude', before: null, after: 106.5 },
        { field: 'dueDate', before: null, after: '2020-01-01' },
      ],
    },
  ]);
  expect((await amend(id, 1, { priority: 'HIGH' })).ok).toBe(true);
  expect((await workOrderDetails(id))?.dueDate).toBe('2020-01-01');
  expect((await amend(id, 2, { dueDate: '2030-01-01' })).ok).toBe(true);
  expect((await amend(id, 3, { dueDate: null, latitude: null, longitude: null })).ok).toBe(true);
  expect(await workOrderDetails(id)).toMatchObject({
    dueDate: null,
    latitude: null,
    longitude: null,
  });
});

it('rolls back amendments on history failure and requires a fresh pending decision', async () => {
  const { id, worker } = await assignment();
  const requestId = await createPending(await requestFor(id, worker));
  const sqlite = new DatabaseSync(file);
  try {
    sqlite.exec(
      "CREATE TRIGGER fail_amend BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='AMENDED' BEGIN SELECT RAISE(ABORT,'failed'); END;",
    );
    expect((await amend(id, 1, { priority: 'HIGH' })).ok).toBe(false);
    expect(await workOrderDetails(id)).toMatchObject({ revision: 1, priority: 'NORMAL' });
  } finally {
    sqlite.exec('DROP TRIGGER fail_amend');
    sqlite.close();
  }
  expect((await amend(id, 1, { priority: 'HIGH' })).ok).toBe(true);
  const approval = { requestId, reason: 'Release' };
  expect((await approveAssignmentRequest({ ...approval, revision: 1 })).ok).toBe(false);
  expect((await approveAssignmentRequest({ ...approval, revision: 2 })).ok).toBe(true);
});

it('rejects unauthorized, invalid, draft and terminal amendments', async () => {
  const draft = await run(create(base));
  expect((await amend(draft.id, 0, { priority: 'HIGH' })).ok).toBe(false);
  const { id } = await run(create(base, 'createAndPublish'));
  vi.mocked(requireAdministrator).mockResolvedValueOnce(await claimant());
  expect((await amend(id, 0, { priority: 'HIGH' })).ok).toBe(false);
  for (const reason of ['', '  ', 'x'.repeat(2001)])
    expect(
      (await amendWorkOrder({ id, revision: 0, reason, changes: { priority: 'HIGH' } })).ok,
    ).toBe(false);
  for (const changes of [
    {},
    { priority: 'BAD' },
    { dueDate: '2026-02-29' },
    { latitude: 20 },
    { longitude: 200 },
    { title: ' ' },
    { templateVersionId: crypto.randomUUID() },
    { assignedToId: admin },
    { responses: {} },
    { startedAt: null },
    { executionStatus: 'COMPLETED' },
  ])
    expect((await amend(id, 0, changes)).ok).toBe(false);
  expect((await cancelWorkOrder(cancelInput(id, 0))).ok).toBe(true);
  expect((await amend(id, 1, { priority: 'HIGH' })).ok).toBe(false);
  const { decision } = await claimedAttempt();
  expect(
    (await finalizeReview({ ...decision, content: { ...decision.content, decision: 'APPROVE' } }))
      .ok,
  ).toBe(true);
  expect((await amend(decision.id, decision.revision + 1, { priority: 'HIGH' })).ok).toBe(false);
});

it.each(['assigned', 'enRoute', 'start', 'released', 'waiting', 'review', 'revision'])(
  'preserves execution, submissions and ownership during %s amendments',
  async (state) => {
    let id: string;
    if (state === 'waiting') id = (await submittedOrder()).request.id;
    else if (state === 'review' || state === 'revision') {
      const { decision } = await claimedAttempt();
      id = decision.id;
      expect(
        (await (state === 'review' ? saveReviewDraft(decision) : finalizeReview(decision))).ok,
      ).toBe(true);
    } else {
      const order = await assignment();
      id = order.id;
      if (state === 'released')
        expect((await changeAssignment(await releaseCommand(id))).ok).toBe(true);
      else {
        if (state !== 'assigned')
          expect((await executeWorkOrder({ id, revision: 1, action: state })).ok).toBe(true);
        await createPending(await requestFor(id, order.worker));
      }
    }
    const snapshot = () =>
      db.workOrder.findUniqueOrThrow({
        where: { id },
        include: {
          assignments: true,
          assignmentRequests: true,
          submissions: { include: { review: true } },
          evidence: true,
        },
      });
    const before = await snapshot();
    expect((await workOrderDetails(id, true))?.scopeEditable).toBe(false);
    for (const changes of [
      { title: 'Other' },
      { instructions: 'New' },
      { targetAsset: 'Other' },
      { location: 'Elsewhere' },
      { latitude: 1, longitude: 2 },
    ])
      expect((await amend(id, before.revision, changes)).ok).toBe(false);
    expect(await amend(id, before.revision, { priority: 'URGENT', dueDate: '2030-06-01' })).toEqual(
      { ok: true },
    );
    expect(await snapshot()).toEqual({
      ...before,
      priority: 'URGENT',
      dueDate: '2030-06-01',
      updatedAt: expect.any(Date),
      updatedBy: admin,
      revision: before.revision + 1,
    });
    if (state === 'assigned')
      expect(await myWorkDetails(id)).toMatchObject({ priority: 'URGENT', dueDate: '2030-06-01' });
  },
);

it.each(['claim', 'amend', 'start'])('serializes amendments against another %s', async (race) => {
  const { id } =
    race === 'start' ? await assignment() : await run(create(base, 'createAndPublish'));
  const revision = race === 'start' ? 1 : 0;
  if (race === 'claim') vi.mocked(requireWorker).mockResolvedValue(await claimant());
  const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
  try {
    await peer.$connect();
    const results = await Promise.all([
      amend(id, revision, race === 'claim' ? { title: 'Corrected' } : { priority: 'HIGH' }),
      connection.run(peer, async () =>
        race === 'claim'
          ? claimWorkOrder({ id, revision })
          : race === 'start'
            ? executeWorkOrder({ id, revision, action: 'start' })
            : amend(id, revision, { priority: 'URGENT' }),
      ),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await workOrderDetails(id))?.revision).toBe(revision + 1);
  } finally {
    await peer.$disconnect();
  }
});
it('requires an administrator, confirmation, current revision and reason for published cancellation', async () => {
  const { id } = await run(create(base, 'createAndPublish'));
  const input = cancelInput(id, 0);
  vi.mocked(requireAdministrator).mockResolvedValueOnce(await claimant());
  expect((await cancelWorkOrder(input)).ok).toBe(false);
  for (const patch of [
    { confirmed: false },
    { reason: ' ' },
    { reason: 'a'.repeat(2001) },
    { revision: 1 },
  ])
    expect((await cancelWorkOrder({ ...input, ...patch })).ok).toBe(false);
  expect(await cancelWorkOrder(input)).toEqual({ ok: true });
  expect(await cancelWorkOrder(input)).toEqual({ ok: true });
  expect((await cancelWorkOrder(cancelInput(id, 1))).ok).toBe(false);
  expect(await exportedDefinition(id, 'CANCELLED')).not.toHaveProperty('cancelledAt');
  expect(
    (await workOrderDetails(id))?.history.filter((h) => h.event === 'CANCELLED'),
  ).toMatchObject([{ administrativeReason: 'Retired', actor: { id: admin } }]);
  expect(
    (
      await listWorkOrders({
        status: 'CANCELLED',
        search: (await workOrderDetails(id))!.referenceNumber,
      })
    ).rows,
  ).toMatchObject([{ id }]);
  vi.mocked(requireWorker).mockResolvedValue(await claimant());
  expect(await availableWorkDetails(id)).toBeNull();
  expect((await claimWorkOrder({ id, revision: 1 })).ok).toBe(false);
  await reject({ id, revision: 1, action: 'unpublish' });
});
it.each(['assigned', 'enRoute', 'start', 'waiting', 'revision', 'completed'])(
  'handles cancellation during %s',
  async (state) => {
    let id: string;
    if (state === 'revision' || state === 'completed') {
      const { decision } = await claimedAttempt();
      id = decision.id;
      expect(
        (
          await finalizeReview(
            state === 'completed'
              ? { ...decision, content: { ...decision.content, decision: 'APPROVE' } }
              : decision,
          )
        ).ok,
      ).toBe(true);
    } else if (state === 'waiting') id = (await submittedOrder()).request.id;
    else {
      id = (await assignment()).id;
      if (state !== 'assigned')
        expect((await executeWorkOrder({ action: state, id, revision: 1 })).ok).toBe(true);
    }
    const before = await db.workOrder.findUniqueOrThrow({ where: { id } });
    expect((await cancelWorkOrder(cancelInput(id, before.revision))).ok).toBe(
      state !== 'completed',
    );
    expect(await db.workOrder.count({ where: { id, ...activeWork } })).toBe(0);
    expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
      executionStatus: before.executionStatus,
      startedAt: before.startedAt,
      responses: before.responses,
      assignedToId: before.assignedToId,
    });
  },
);
it('compares both pending requests and terminates review without losing the submission', async () => {
  const { worker, reviewer, decision, address, responses } = await claimedAttempt();
  const { id, revision } = decision;
  const a = await createPending(await requestFor(id, worker));
  const b = await createPending(await requestFor(id, reviewer, 'REVIEWER'));
  expect((await cancelWorkOrder(cancelInput(id, revision, [a]))).ok).toBe(false);
  expect(await cancelWorkOrder(cancelInput(id, revision, [a, b]))).toEqual({ ok: true });
  expect(
    await db.workOrderAssignment.count({
      where: { workOrderId: id, endReason: 'CANCELLED', endedById: admin },
    }),
  ).toBe(2);
  expect(
    await db.workOrderAssignmentRequest.count({
      where: { workOrderId: id, status: 'INVALIDATED', resolutionReason: 'Work order cancelled.' },
    }),
  ).toBe(2);
  expect(await db.workOrder.count({ where: { id, ...activeReviews } })).toBe(0);
  expect(await registered(id)).toMatchObject({
    Cancelled: 'Yes',
    Overdue: 'No',
    Worker: null,
    Reviewer: null,
    'Submitted At': expect.any(Date),
    'Cancelled At': expect.any(Date),
  });
  expect(await myReviewDraft(address)).toBeNull();
  expect(await myReviewDetails(id)).toBeNull();
  expect(await myWorkDetails(id)).toBeNull();
  expect((await finalizeReview({ ...decision, revision: revision + 1 })).ok).toBe(false);
  expect(await db.workOrderSubmission.findFirst({ where: { workOrderId: id } })).toMatchObject({
    responses,
  });
  expect(await historicalSubmission(address)).toBeTruthy();
});

it('rejects drafts and serializes a competing claim and cancellation', async () => {
  const draft = await run(create());
  expect((await cancelWorkOrder(cancelInput(draft.id, 0))).ok).toBe(false);
  const { id } = await run(create(base, 'createAndPublish'));
  vi.mocked(requireWorker).mockResolvedValue(await claimant());
  const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
  try {
    await peer.$connect();
    const [cancel, claim] = await Promise.all([
      cancelWorkOrder(cancelInput(id, 0)),
      connection.run(peer, () => claimWorkOrder({ id, revision: 0 })),
    ]);
    expect([cancel, claim].filter((r) => r.ok)).toHaveLength(1);
    const order = await db.workOrder.findUniqueOrThrow({ where: { id } });
    expect(!!order.cancelledAt).toBe(cancel.ok);
    expect(!!order.assignedToId).toBe(claim.ok);
  } finally {
    await peer.$disconnect();
  }
});
it('rolls back cancellation, closed periods and invalidations if history fails', async () => {
  const { id, worker } = await assignment();
  const requestId = await createPending(await requestFor(id, worker));
  const sqlite = new DatabaseSync(file);
  try {
    sqlite.exec(
      "CREATE TRIGGER fail_cancel BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='CANCELLED' BEGIN SELECT RAISE(ABORT,'failed'); END;",
    );
    expect((await cancelWorkOrder(cancelInput(id, 1, [requestId]))).ok).toBe(false);
    expect(
      await db.workOrder.findUnique({
        where: { id },
        include: { assignments: true, assignmentRequests: true },
      }),
    ).toMatchObject({
      cancelledAt: null,
      revision: 1,
      assignments: [{ endedAt: null }],
      assignmentRequests: [{ status: 'PENDING' }],
    });
  } finally {
    sqlite.exec('DROP TRIGGER fail_cancel');
    sqlite.close();
  }
});

it('commits either a new release request or cancellation of the observed empty queue', async () => {
  const { id, worker } = await assignment();
  const input = await requestFor(id, worker);
  const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
  try {
    await peer.$connect();
    const [requested, cancelled] = await Promise.all([
      createAssignmentRequest(input),
      connection.run(peer, () => cancelWorkOrder(cancelInput(id, 1))),
    ]);
    expect(requested.ok).toBe(!cancelled.ok);
    const order = await db.workOrder.findUniqueOrThrow({ where: { id } });
    expect(!!order.cancelledAt).toBe(cancelled.ok);
    expect(order.revision).toBe(cancelled.ok ? 2 : 1);
    const requests = await db.workOrderAssignmentRequest.findMany({ where: { workOrderId: id } });
    expect(requests).toMatchObject(
      requested.ok ? [{ status: 'PENDING', requestedById: worker.id }] : [],
    );
    const events = await db.workOrderHistory.findMany({
      where: { workOrderId: id, event: { in: ['ASSIGNMENT_REQUESTED', 'CANCELLED'] } },
      select: { event: true },
    });
    expect(events).toEqual([{ event: requested.ok ? 'ASSIGNMENT_REQUESTED' : 'CANCELLED' }]);
  } finally {
    await peer.$disconnect();
  }
});

it.each(['approve', 'saveDraft', 'submit', 'review'])(
  'serializes cancellation against %s on a second connection',
  async (operation) => {
    let command: ReturnType<typeof cancelInput>;
    let competing: () => Promise<{ ok: boolean }>;
    if (operation === 'review') {
      const { decision } = await claimedAttempt();
      command = cancelInput(decision.id, decision.revision);
      competing = () =>
        finalizeReview({ ...decision, content: { ...decision.content, decision: 'APPROVE' } });
    } else {
      const { id, worker } = await assignment();
      if (operation === 'approve') {
        const requestId = await createPending(await requestFor(id, worker));
        command = cancelInput(id, 1, [requestId]);
        competing = () => approveAssignmentRequest({ requestId, revision: 1, reason: 'Release' });
      } else {
        expect((await executeWorkOrder({ action: 'start', id, revision: 1 })).ok).toBe(true);
        command = cancelInput(id, 2);
        competing = () =>
          executeWorkOrder({
            action: operation,
            id,
            revision: 2,
            responses: { [definition.fields[0]!.id]: 'reading' },
          });
      }
    }
    const peer = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: file }) });
    try {
      await peer.$connect();
      const [other, cancel] = await Promise.all([
        competing(),
        connection.run(peer, () => cancelWorkOrder(command)),
      ]);
      expect([other, cancel].filter((r) => r.ok)).toHaveLength(1);
      const order = await db.workOrder.findUniqueOrThrow({ where: { id: command.id } });
      expect(order.revision).toBe(command.revision + 1);
      expect(!!order.cancelledAt).toBe(cancel.ok);
      if (operation === 'review') expect(!!order.completedAt).toBe(other.ok);
      if (operation === 'approve')
        expect(
          (
            await db.workOrderAssignmentRequest.findUniqueOrThrow({
              where: { id: command.pendingIds[0] },
            })
          ).status,
        ).toBe(cancel.ok ? 'INVALIDATED' : 'APPROVED');
    } finally {
      await peer.$disconnect();
    }
  },
);
it('retains inherited worker responses after release and freezes review drafts', async () => {
  const { id } = await assignment();
  await executeWorkOrder({ action: 'start', id, revision: 1 });
  const responses = { [definition.fields[0]!.id]: 'saved' };
  expect((await executeWorkOrder({ action: 'saveDraft', id, revision: 2, responses })).ok).toBe(
    true,
  );
  expect((await changeAssignment(await releaseCommand(id))).ok).toBe(true);
  expect((await cancelWorkOrder(cancelInput(id, 4))).ok).toBe(true);
  expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
    responses,
    assignedToId: null,
  });
  expect(await availableWorkDetails(id)).toBeNull();
  const { decision } = await claimedAttempt();
  expect((await saveReviewDraft(decision)).ok).toBe(true);
  const where = { submissionId: decision.submissionId };
  const draft = await db.workOrderReview.findUniqueOrThrow({ where });
  expect((await cancelWorkOrder(cancelInput(decision.id, decision.revision + 1))).ok).toBe(true);
  expect((await saveReviewDraft({ ...decision, revision: decision.revision + 2 })).ok).toBe(false);
  expect(await db.workOrderReview.findUnique({ where })).toEqual(draft);
});
