import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getServerSession } from 'next-auth';
import { readSession } from '@/lib/auth/session';
import { testDatabase } from '@/lib/test-database';
import {
  availableWorkDetails,
  listAvailableWork,
  listMyWork,
  myWorkDetails,
  myWorkExecution,
  listWorkOrders,
  workerWorkload,
} from './queries';

vi.mock('server-only', () => ({}));
vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('@/lib/auth/config', () => ({ options: {}, serverSession: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));
vi.mock('@/lib/db', () => ({
  get db() {
    return db;
  },
}));

const { db, close } = testDatabase();
afterAll(close);
const worker = crypto.randomUUID();
const other = crypto.randomUUID();
const admin = crypto.randomUUID();
const reviewer = crypto.randomUUID();
// Reverse ID order so ties cannot accidentally pass in insertion order.
const ids = Array.from(
  { length: 15 },
  (_, i) => '10000000-0000-4000-8000-' + String(15 - i).padStart(12, '0'),
);

beforeAll(async () => {
  await db.user.createMany({
    data: [worker, other, admin, reviewer].map((id) => ({
      id,
      name: id === worker ? 'Zelda' : id === other ? 'Alex' : 'Test',
      email: id + '@example.org',
      passwordHash: 'unused',
      role:
        id === admin
          ? ('ADMIN' as const)
          : id === reviewer
            ? ('REVIEWER' as const)
            : ('WORKER' as const),
    })),
  });
  const templateVersionId = crypto.randomUUID();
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
            fields: [{ type: 'input', id: crypto.randomUUID(), label: 'Reading', required: true }],
          },
        },
      },
    },
  });
  for (const [i, id] of ids.entries()) {
    const publishedAt = new Date(Date.UTC(2026, 0, i + 1));
    const assignedToId = i === 1 ? other : i === 2 || i === 3 ? worker : null;
    await db.workOrder.create({
      data: {
        id,
        referenceNumber: 'WO-202601-' + String(i + 1).padStart(6, '0'),
        title: i < 2 ? 'Hidden' : i === 4 ? 'alpha Pump' : i === 5 ? 'Beta Pump' : 'Pump',
        createdBy: admin,
        updatedBy: admin,
        templateVersionId,
        location: 'Depot',
        ...(i <= 5 ? { latitude: 0, longitude: i === 5 ? 0.008994 : 0 } : {}),
        instructions: 'Check valve',
        targetAsset: i === 4 ? 'A%_1' : null,
        priority: i === 4 ? 'URGENT' : 'NORMAL',
        dueDate: i === 3 ? '2026-01-01' : null,
        ...(i ? { status: 'PUBLISHED', publishedAt, firstPublishedAt: publishedAt } : {}),
        assignedToId,
        claimedAt: assignedToId ? publishedAt : null,
      },
    });
  }
});

async function signIn(sub: string) {
  vi.mocked(getServerSession).mockResolvedValue(
    await readSession(db, { sub, started: Date.now(), version: 0 }),
  );
}
beforeEach(() => signIn(worker));

it('separates unclaimed published orders, drafts and newly assigned work before paging', async () => {
  await signIn(admin);
  expect(await listWorkOrders({ status: 'UNASSIGNED', page: 2 })).toMatchObject({
    total: 11,
    page: 2,
  });
  expect((await listWorkOrders({ status: 'ASSIGNED', search: 'Zelda' })).total).toBe(2);
  expect((await listWorkOrders({ status: 'PUBLISHED' })).total).toBe(14);
  expect((await listWorkOrders({ status: 'DRAFT' })).total).toBe(1);
  await expect(listWorkOrders({ status: 'UNKNOWN' })).rejects.toThrow();
});

it('keeps assignee search and sorting administrator-only with missing names last', async () => {
  expect((await listMyWork({ search: 'Zelda' })).total).toBe(0);
  await expect(listAvailableWork({ sort: 'assignee' })).rejects.toThrow();
  await signIn(admin);
  expect((await listWorkOrders({ search: 'ELD' })).total).toBe(2);
  for (const order of ['asc', 'desc']) {
    const names = (await listWorkOrders({ sort: 'assignee', order })).rows.map(
      (row) => row.assignedName,
    );
    expect(names.slice(0, 3)).toEqual(
      order === 'asc' ? ['Alex', 'Zelda', 'Zelda'] : ['Zelda', 'Zelda', 'Alex'],
    );
    expect(names[3]).toBeNull();
  }
});

it('applies eligibility, distance and radius before pagination without returning points', async () => {
  const proximity = { latitude: 0, longitude: 0, nearest: true, radius: 0 };
  const list = await listAvailableWork({ proximity });
  expect((await listAvailableWork({ search: '1.0 km', proximity })).rows).toMatchObject([
    { id: ids[5] },
  ]);
  expect((await listAvailableWork({ search: '1.0 km' })).total).toBe(0);
  expect((await listAvailableWork({ search: 'Distance unavailable', proximity })).total).toBe(9);
  expect(list.total).toBe(11);
  expect(list.rows[0]).toMatchObject({ id: ids[4], distance: 0 });
  expect(list.rows[0]).not.toHaveProperty('latitude');
  expect(list.rows[0]).not.toHaveProperty('longitude');
  expect(list.rows[1]?.distance).toBeGreaterThan(1000);
  expect(list.rows[1]?.distance).toBeLessThan(1000.5);
  const last = await listAvailableWork({ proximity, page: 2 });
  expect(last.rows[0]?.distance).toBeNull();
  expect([...list.rows, ...last.rows].slice(2).map((r) => r.id)).toEqual(ids.slice(6).sort());
  expect(
    await listAvailableWork({ proximity: { ...proximity, radius: 1 }, page: 2 }),
  ).toMatchObject({ total: 1, page: 1, rows: [{ id: ids[4] }] });
  expect((await listAvailableWork({ proximity: { ...proximity, radius: 'unknown' } })).total).toBe(
    9,
  );
  expect(
    (await listAvailableWork({ proximity: { ...proximity, nearest: false, radius: 5 } })).rows[0]
      ?.id,
  ).toBe(ids[5]);
  for (const change of [
    { latitude: 91 },
    { longitude: NaN },
    { radius: -1 },
    { nearest: 'yes' },
    { latitude: null },
  ]) {
    await expect(listAvailableWork({ proximity: { ...proximity, ...change } })).rejects.toThrow();
  }
  await expect(listMyWork({ proximity })).rejects.toThrow();
});

it('orders case-insensitive titles and null dates consistently across search and ordinary pages', async () => {
  const expected = [ids[4], ids[5], ...ids.slice(6).reverse()];
  for (const search of ['', 'pUmP']) {
    const filters = { sort: 'title', order: 'asc', search };
    const first = await listAvailableWork(filters);
    const last = await listAvailableWork({ ...filters, page: 2 });
    expect(first.total).toBe(11);
    expect(first.rows.map((row) => row.id)).toEqual(expected.slice(0, 10));
    expect(last.rows.map((row) => row.id)).toEqual(expected.slice(10));
    for (const order of ['asc', 'desc']) {
      const mine = await listMyWork({ sort: 'dueDate', order, search });
      expect(mine.rows.map((row) => row.id)).toEqual([ids[3], ids[2]]);
    }
  }
});

it('orders equal distances by ID and filters by unrounded distance before matching labels', async () => {
  const proximity = { latitude: 0, longitude: 0.004497, nearest: true, radius: 1 };
  const tied = await listAvailableWork({ proximity, search: '500 m' });
  expect(tied.rows.map((row) => row.id)).toEqual([ids[5], ids[4]]);
  expect(
    await listAvailableWork({
      proximity: { ...proximity, longitude: 0 },
      search: '1.0 km',
      page: 2,
    }),
  ).toMatchObject({ total: 0, page: 1, rows: [] });
});

it('matches displayed work order values without disclosing search-only fields', async () => {
  const result = await listAvailableWork({ search: 'Urgent', sort: 'location' });
  expect(result.rows).toMatchObject([{ id: ids[4] }]);
  for (const key of [
    'latitude',
    'longitude',
    'assignedName',
    'targetAsset',
    'searchLocation',
    'distance',
  ])
    expect(result.rows[0]).not.toHaveProperty(key);
  expect((await listMyWork({ search: '1 Jan 2026', sort: 'title' })).rows).toMatchObject([
    { id: ids[3] },
  ]);
  expect((await listMyWork({ search: 'Assigned', sort: 'executionStatus' })).total).toBe(2);
  await expect(listAvailableWork({ sort: 'executionStatus' })).rejects.toThrow();
  await signIn(admin);
  expect((await listWorkOrders({ search: 'v1' })).total).toBe(15);
  expect((await listWorkOrders({ search: 'Published' })).total).toBe(14);
  expect((await listWorkOrders({ search: 'Assigned' })).total).toBe(3);
  expect((await listWorkOrders({ search: 'Unassigned', page: 2 })).rows).toHaveLength(2);
  expect((await listWorkOrders({ search: '2026-01-01' })).total).toBe(1);
});

it('authorizes every read before parsing inputs', async () => {
  for (const read of [
    listAvailableWork,
    listMyWork,
    availableWorkDetails,
    myWorkDetails,
    myWorkExecution,
    workerWorkload,
  ]) {
    vi.mocked(getServerSession).mockResolvedValue(null);
    await expect(read(null)).rejects.toThrow('/login');
    vi.mocked(getServerSession).mockResolvedValue({
      purpose: 'PASSWORD_CHANGE',
      deadline: Date.now() + 1000,
      expires: '',
    });
    await expect(read(null)).rejects.toThrow('/change-password');
    for (const id of [admin, reviewer]) {
      await signIn(id);
      await expect(read(null)).rejects.toThrow('/dashboard');
    }
  }
});

it('counts only the authenticated worker’s assignments independently of filters', async () => {
  vi.stubEnv('WORKER_RECOMMENDED_ACTIVE_ORDERS', '7');
  try {
    expect((await listMyWork({ search: 'missing' })).total).toBe(0);
    expect(await workerWorkload()).toEqual({ active: 2, recommended: 7 });
    await signIn(other);
    expect(await workerWorkload()).toEqual({ active: 1, recommended: 7 });
  } finally {
    vi.unstubAllEnvs();
  }
});

it('scopes counts, search, stable paging and priority ordering before returning rows', async () => {
  await expect(listWorkOrders()).rejects.toThrow('/dashboard');
  const available = await listAvailableWork();
  expect(available.total).toBe(11);
  expect(available.rows.map((row) => row.id)).toEqual(ids.slice(5).reverse());
  expect(available.rows[0]?.publishedAt).toBeInstanceOf(Date);
  expect(await listAvailableWork({ page: 99 })).toMatchObject({ page: 2, rows: [{ id: ids[4] }] });
  expect((await listAvailableWork({ sort: 'priority' })).rows[0]?.id).toBe(ids[4]);
  expect((await listAvailableWork({ search: '%_', priority: 'URGENT' })).total).toBe(1);
  expect((await listAvailableWork({ search: 'inspection' })).total).toBe(11);
  expect((await listAvailableWork({ search: 'Hidden' })).total).toBe(0);
  expect((await listMyWork()).rows.map((row) => row.id)).toEqual([ids[3], ids[2]]);
  await signIn(other);
  expect((await listMyWork()).rows.map((row) => row.id)).toEqual([ids[1]]);
});

it('keeps worker page membership and public fields consistent across scalar sorts and search', async () => {
  for (const search of ['', 'inspection']) {
    const pool = await listAvailableWork({
      search,
      sort: 'referenceNumber',
      order: 'asc',
      page: 2,
    });
    expect(pool).toMatchObject({ total: 11, page: 2, rows: [{ id: ids[14] }] });
    const urgent = await listAvailableWork({ search, priority: 'URGENT', sort: 'publishedAt' });
    expect(urgent.total).toBe(1);
    expect(urgent.rows).toEqual([
      {
        id: ids[4],
        referenceNumber: 'WO-202601-000005',
        title: 'alpha Pump',
        priority: 'URGENT',
        dueDate: null,
        revision: 0,
        location: 'Depot',
        publishedAt: new Date('2026-01-05T00:00:00Z'),
        claimedAt: null,
        executionStatus: null,
        templateName: 'Inspection',
        version: 1,
      },
    ]);
    const mine = await listMyWork({
      search,
      sort: 'claimedAt',
      order: 'asc',
      executionStatus: 'ASSIGNED',
    });
    expect(mine.rows.map((row) => row.id)).toEqual([ids[2], ids[3]]);
    expect(mine.rows[0]).toMatchObject({
      pendingRequest: null,
      templateName: 'Inspection',
      version: 1,
    });
    expect(mine.rows[0]).not.toHaveProperty('assignmentRequests');
    expect(mine.rows[0]).not.toHaveProperty('templateVersion');
    expect(await listMyWork({ search, priority: 'URGENT', page: 3 })).toEqual({
      total: 0,
      page: 1,
      rows: [],
    });
  }
});

it('isolates direct lookups and limits disclosed fields', async () => {
  for (const id of ids.slice(0, 4)) expect(await availableWorkDetails(id)).toBeNull();
  for (const id of [ids[0], ids[1], ids[4]]) expect(await myWorkDetails(id)).toBeNull();
  const available = await availableWorkDetails(ids[4]);
  const mine = await myWorkDetails(ids[2]);
  expect(available?.templateVersion).toEqual({ name: 'Inspection', version: 1 });
  expect(mine?.instructions).toBe('Check valve');
  for (const details of [available, mine]) {
    expect(details).toMatchObject({ latitude: 0, longitude: 0 });
  }
  for (const list of [await listMyWork(), await listAvailableWork()]) {
    for (const row of list.rows) {
      expect(row).not.toHaveProperty('latitude');
      expect(row).not.toHaveProperty('longitude');
    }
  }
  for (const record of [
    available,
    mine,
    (await listMyWork()).rows[0],
    (await listAvailableWork()).rows[0],
  ]) {
    for (const key of [
      'history',
      'creator',
      'createdBy',
      'updatedBy',
      'assignedToId',
      'templateVersionId',
    ]) {
      expect(record).not.toHaveProperty(key);
    }
  }
});

it('rejects scope overrides, invalid IDs and unsupported filters', async () => {
  for (const list of [listAvailableWork, listMyWork]) {
    for (const input of [
      { assignedToId: other },
      { status: 'DRAFT' },
      { page: 0 },
      { limit: 100 },
      { sort: 'status' },
      { search: 'x'.repeat(121) },
    ]) {
      await expect(list(input)).rejects.toThrow();
    }
  }
  await expect(myWorkDetails('invalid')).rejects.toThrow();
  await expect(myWorkExecution('invalid')).rejects.toThrow();
  await expect(availableWorkDetails({ id: ids[4] })).rejects.toThrow();
});

it('restores only the owner’s execution using the immutable version after replacement and deactivation', async () => {
  const id = ids[2]!;
  const where = { id };
  for (const key of [ids[0], id, ids[4]]) expect(await myWorkExecution(key)).toBeNull();
  const { templateVersion } = await db.workOrder.findUniqueOrThrow({
    where,
    select: { templateVersion: true },
  });
  const { templateId } = templateVersion;
  const fieldId = crypto.randomUUID();
  const fileId = crypto.randomUUID();
  const data = {
    templateId,
    name: 'Replacement',
    publishedBy: admin,
    definition: {
      schemaVersion: 1,
      fields: [
        { id: fieldId, type: 'input', label: 'Value', required: true },
        {
          id: fileId,
          type: 'file',
          label: 'Photo',
          required: true,
          maxSizeBytes: 100,
          allowedTypes: ['jpeg'],
        },
      ],
    },
  };
  const version = await db.workOrderTemplateVersion.create({ data: { ...data, version: 2 } });
  const second = await db.workOrder.create({
    data: {
      referenceNumber: 'WO-202603-000001',
      title: 'Test',
      status: 'PUBLISHED',
      createdBy: admin,
      updatedBy: admin,
      templateVersionId: version.id,
      assignedToId: worker,
      claimedAt: new Date(),
      publishedAt: new Date(),
      firstPublishedAt: new Date(),
    },
  });
  const target = { id: second.id };
  const now = new Date();
  await db.workOrder.update({
    where: target,
    data: { executionStatus: 'EN_ROUTE', enRouteAt: now },
  });
  expect(await myWorkExecution(second.id)).toBeNull();
  await db.workOrder.update({
    where: target,
    data: { executionStatus: 'IN_PROGRESS', startedAt: now },
  });
  expect((await myWorkExecution(second.id))?.responses).toEqual({});
  await db.workOrder.update({
    where: target,
    data: { draftSavedAt: now, responses: { unexpected: true } },
  });
  await expect(myWorkExecution(second.id)).rejects.toThrow('saved work order responses');
  const responses = { [fieldId]: 'Meter reading' };
  await db.workOrder.update({ where: target, data: { responses } });
  const attachment = await db.workOrderEvidence.create({
    data: {
      workOrderId: second.id,
      fieldId: fileId,
      originalName: 'photo.jpg',
      mediaType: 'image/jpeg',
      sizeBytes: 100,
      uploadedBy: worker,
      sha256: 'a'.repeat(64),
    },
  });
  await db.workOrderTemplateVersion.create({ data: { ...data, name: 'New edition', version: 3 } });
  await db.workOrderTemplate.update({ where: { id: templateId }, data: { isActive: false } });
  const restored = await myWorkExecution(second.id);
  expect(restored).toMatchObject({
    responses,
    templateVersion: { name: 'Replacement', version: 2, definition: data.definition },
    evidence: [{ fieldId: fileId, originalName: 'photo.jpg' }],
  });
  expect(restored?.evidence[0]).not.toHaveProperty('sha256');
  expect(restored?.evidence[0]).not.toHaveProperty('uploadedBy');
  expect(restored).not.toHaveProperty('history');
  expect(await myWorkDetails(second.id)).not.toHaveProperty('responses');
  await signIn(other);
  expect(await myWorkExecution(second.id)).toBeNull();
  await signIn(worker);
  await db.workOrder.update({
    where: target,
    data: { executionStatus: 'AWAITING_REVIEW', submittedAt: now },
  });
  const submitted = await myWorkExecution(second.id);
  expect(submitted).toMatchObject({
    responses,
    executionStatus: 'AWAITING_REVIEW',
    submittedAt: now,
    templateVersion: restored?.templateVersion,
    evidence: [{ id: attachment.id, fieldId: fileId, originalName: 'photo.jpg' }],
  });
  expect(submitted?.evidence).toEqual(restored?.evidence);
  expect(submitted).not.toHaveProperty('submissionNumber');
  await signIn(other);
  expect(await myWorkExecution(second.id)).toBeNull();
});

it('rejects an invalid recorded definition instead of substituting another version', async () => {
  const template = await db.workOrderTemplate.create({
    data: {
      createdBy: admin,
      updatedBy: admin,
      publishedNameKey: 'invalid fixture',
      versions: {
        create: {
          name: 'Invalid fixture',
          publishedBy: admin,
          version: 1,
          definition: { schemaVersion: 1, fields: [] },
        },
      },
    },
    include: { versions: true },
  });
  const now = new Date();
  const order = await db.workOrder.create({
    data: {
      referenceNumber: 'WO-202603-000002',
      title: 'Invalid fixture',
      status: 'PUBLISHED',
      createdBy: admin,
      updatedBy: admin,
      templateVersionId: template.versions[0]!.id,
      assignedToId: worker,
      claimedAt: now,
      publishedAt: now,
      firstPublishedAt: now,
    },
  });
  await db.workOrder.update({
    where: { id: order.id },
    data: { executionStatus: 'IN_PROGRESS', startedAt: now },
  });
  await expect(myWorkExecution(order.id)).rejects.toThrow('finalized work order form is invalid');
});
