import { cancelWorkOrder } from '@/lib/work-orders/cancellation';
import { mkdtempDisposableSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { testDatabase } from '@/lib/test-database';
import { executeWorkOrder } from '@/lib/work-orders/mutations';
import { changeAssignment } from '@/lib/work-orders/assignments';
import { detachEvidence, discardUnused, storeEvidence } from '@/lib/work-orders/evidence-storage';
import { evidenceActor, requireAdministrator, requireWorker } from '@/lib/auth/authorization';
import { PUT, GET, DELETE } from './route';
import { GET as reviewDownload } from '../../submissions/[number]/evidence/[fieldId]/route';
import { POST as reportDownload } from '../../report/route';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { inflateSync } from 'node:zlib';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/authorization', () => ({
  evidenceActor: vi.fn(),
  requireWorker: vi.fn(),
  requireAdministrator: vi.fn(),
}));
vi.mock('@/lib/db', () => ({
  get db() {
    return database.db;
  },
}));
const database = testDatabase();
const { db, close } = database;
const dir = mkdtempDisposableSync(join(tmpdir(), 'wfm-evidence-'));
const origin = 'http://localhost:3000';
const actor = { id: crypto.randomUUID(), version: 0, deadline: Date.now() + 600000 };
const fieldId = crypto.randomUUID(),
  id = crypto.randomUUID(),
  templateVersionId = crypto.randomUUID();
const context = { params: Promise.resolve({ id, fieldId }) };
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const url = origin + '/api/work-orders/' + id + '/evidence/' + fieldId;
function expectPrivate(response: Response) {
  expect(response.headers.get('cache-control')).toContain('private');
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
}

function expectDenied(response: Response, status: number) {
  expect(response.status).toBe(status);
  expectPrivate(response);
  expect(response.headers.get('content-type')).toContain('application/json');
  expect(response.headers.has('content-disposition')).toBe(false);
  expect(response.headers.has('x-preview-warnings')).toBe(false);
}

it.each([undefined, 'https://example.org'])(
  'rejects PDF requests with origin %s before authorization',
  async (source) => {
    const calls = vi.mocked(evidenceActor).mock.calls.length;
    const response = await reportDownload(
      new Request(origin + '/api/work-orders/' + id + '/report', {
        method: 'POST',
        headers: source ? { origin: source } : {},
      }),
      { params: Promise.resolve({ id }) },
    );
    expectDenied(response, 403);
    expect(evidenceActor).toHaveBeenCalledTimes(calls);
  },
);
const files = () => readdirSync(dir.path).filter((key) => key !== '.wfm-evidence');
beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', 'file:./prisma/test.db');
  vi.stubEnv('NEXTAUTH_URL', origin);
  vi.stubEnv('NEXTAUTH_SECRET', 'a'.repeat(64));
  vi.stubEnv('LOGIN_THROTTLE_SECRET', 'b'.repeat(64));
  vi.stubEnv('EVIDENCE_ROOT', dir.path);
  writeFileSync(join(dir.path, '.wfm-evidence'), '');
  vi.mocked(evidenceActor).mockResolvedValue(actor);
  await db.user.create({
    data: { id: actor.id, name: 'Worker', email: 'worker@example.org', passwordHash: 'unused' },
  });
  const attribution = { createdBy: actor.id, updatedBy: actor.id };
  await db.workOrderTemplate.create({
    data: {
      ...attribution,
      publishedNameKey: 'test',
      versions: {
        create: {
          id: templateVersionId,
          version: 1,
          name: 'Test',
          publishedBy: actor.id,
          definition: {
            schemaVersion: 1,
            fields: [
              {
                id: fieldId,
                label: 'Photo',
                type: 'file',
                allowedTypes: ['png'],
                required: true,
                maxSizeBytes: png.length,
              },
            ],
          },
        },
      },
    },
  });
  const now = new Date();
  await db.workOrder.create({
    data: {
      ...attribution,
      id,
      referenceNumber: 'WO-202612-000001',
      title: 'Test',
      templateVersionId,
      status: 'PUBLISHED',
      publishedAt: now,
      firstPublishedAt: now,
      assignedToId: actor.id,
      claimedAt: now,
    },
  });
  await db.workOrder.update({
    where: { id },
    data: { executionStatus: 'IN_PROGRESS', startedAt: now },
  });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await close();
  dir.remove();
});

function upload(revision = 0, overrides: Record<string, string> = {}, bytes = png) {
  return PUT(
    new Request(url, {
      method: 'PUT',
      headers: {
        origin,
        'x-work-order-revision': String(revision),
        'content-type': 'image/png',
        'x-file-name': 'photo.png',
        ...overrides,
      },
      body: new Uint8Array(bytes),
    }),
    context,
  );
}
function remove(key: string, revision: number) {
  return DELETE(
    new Request(url, {
      method: 'DELETE',
      headers: { origin, 'x-work-order-revision': String(revision), 'x-evidence-id': key },
    }),
    context,
  );
}
const download = (key: string) => GET(new Request(url + '?file=' + key), context);

it('rejects cross-origin, unauthorized, stale, oversized and disguised uploads', async () => {
  expect((await upload(0, { origin: 'https://example.org' })).status).toBe(403);
  vi.mocked(evidenceActor).mockResolvedValueOnce(null);
  expect((await upload()).status).toBe(403);
  vi.mocked(evidenceActor).mockResolvedValueOnce({ ...actor, id: crypto.randomUUID() });
  expect((await upload()).status).toBe(404);
  expect((await upload(1)).status).toBe(409);
  expect((await upload(0, { 'x-file-name': '..%2Ftest.png' })).status).toBe(400);
  expect((await upload(0, {}, Buffer.concat([png, png]))).status).toBe(413);
  expect((await upload(0, {}, png.subarray(0, 32))).status).toBe(415);
  expect((await upload(0, { 'content-type': 'image/jpeg' })).status).toBe(415);
  const bad = Buffer.from(png);
  bad[24] = 0;
  expect((await upload(0, {}, bad)).status).toBe(415);
  const unmarked = mkdtempDisposableSync(join(tmpdir(), 'wfm-unmarked-'));
  try {
    vi.stubEnv('EVIDENCE_ROOT', unmarked.path);
    expect((await upload()).status).toBe(503);
    expect(readdirSync(unmarked.path)).toEqual([]);
    vi.stubEnv('EVIDENCE_ROOT', undefined);
    expect((await upload()).status).toBe(503);
  } finally {
    vi.stubEnv('EVIDENCE_ROOT', dir.path);
    unmarked.remove();
  }
  const interrupted = new Request(url, {
    method: 'PUT',
    headers: {
      origin,
      'x-work-order-revision': '0',
      'x-file-name': 'photo.png',
      'content-type': 'image/png',
    },
    body: new Uint8Array(png),
  });
  await interrupted.body?.cancel();
  expect((await PUT(interrupted, context)).ok).toBe(false);
  expect(files()).toEqual([]);
});

it('protects originals on rollback, verifies downloads, cleans replaced files and freezes submission', async () => {
  const first = await upload();
  expect(first.status).toBe(200);
  const { evidence } = await first.json();
  const key = evidence.id;
  expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
    revision: 1,
    executionStatus: 'IN_PROGRESS',
    responses: null,
    draftSavedAt: null,
    submittedAt: null,
  });
  expect(files()).toEqual([key]);
  expect(evidence).not.toHaveProperty('sha256');
  expect((await upload()).status).toBe(409);
  expect((await upload(1)).status).toBe(409);
  vi.mocked(evidenceActor).mockResolvedValueOnce({ ...actor, id: crypto.randomUUID() });
  expect((await download(key)).status).toBe(404);
  const response = await download(key);
  expect(response.headers.get('Content-Disposition')).toContain('attachment');
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
  const previous = { 'x-evidence-id': key };
  await db.$executeRaw`CREATE TRIGGER fail_replace BEFORE INSERT ON WorkOrderHistory WHEN NEW.event='EVIDENCE_REPLACED' BEGIN SELECT RAISE(ABORT,'failed'); END`;
  try {
    expect((await upload(1, previous)).ok).toBe(false);
    expect(files()).toEqual([key]);
    expect((await download(key)).ok).toBe(true);
  } finally {
    await db.$executeRaw`DROP TRIGGER fail_replace`;
  }
  const pair = await Promise.all([upload(1, previous), database.onPeer(() => upload(1, previous))]);
  expect(pair.filter((r) => r.ok)).toHaveLength(1);
  const replacement = (await pair.find((r) => r.ok)!.json()).evidence.id;
  expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
    revision: 2,
    executionStatus: 'IN_PROGRESS',
    responses: null,
    draftSavedAt: null,
  });
  expect(files()).toEqual([replacement]);
  expect(
    await db.workOrderEvidence.findMany({ where: { workOrderId: id }, select: { id: true } }),
  ).toEqual([{ id: replacement }]);
  expect((await download(key)).status).toBe(404);
  expect((await remove(replacement, 2)).ok).toBe(true);
  expect(files()).toEqual([]);
  vi.mocked(requireWorker).mockResolvedValue(actor);
  const submit = { action: 'submit', id, revision: 4, responses: {} };
  expect(await executeWorkOrder({ ...submit, revision: 3 })).toMatchObject({
    ok: false,
    issues: [{ path: [fieldId] }],
  });
  const final = (await (await upload(3)).json()).evidence.id;
  const changed = Buffer.from(png);
  changed[0] = 0;
  writeFileSync(join(dir.path, final), changed);
  expect((await executeWorkOrder(submit)).ok).toBe(false);
  writeFileSync(join(dir.path, final), png);
  expect(await executeWorkOrder(submit)).toMatchObject({
    ok: true,
    revision: 5,
    executionStatus: 'AWAITING_REVIEW',
  });
  expect((await remove(final, 4)).status).toBe(404);
  expect(
    await db.workOrderSubmission.findMany({
      where: { workOrderId: id },
      select: {
        number: true,
        revision: true,
        evidence: { select: { fieldId: true, evidenceId: true } },
      },
    }),
  ).toEqual([{ number: 1, revision: 5, evidence: [{ fieldId, evidenceId: final }] }]);
  expect((await upload(4, { 'x-evidence-id': final })).status).toBe(404);
  expect((await download(final)).status).toBe(200);
  const path = join(dir.path, final);
  const bad = readFileSync(path);
  bad[0] = 0;
  writeFileSync(path, bad);
  expect((await download(final)).status).toBe(503);
  const history = await db.workOrderHistory.findMany({ orderBy: { revision: 'asc' } });
  expect(history.map((h) => h.event)).toEqual([
    'EVIDENCE_ADDED',
    'EVIDENCE_REPLACED',
    'EVIDENCE_REMOVED',
    'EVIDENCE_ADDED',
    'SUBMITTED_FOR_REVIEW',
  ]);
  expect(
    history.every(
      (h) =>
        h.actorId === actor.id &&
        h.fieldId === (h.event === 'SUBMITTED_FOR_REVIEW' ? null : fieldId),
    ),
  ).toBe(true);
});

it('retains submitted bytes while restricting worker downloads to the current attachment', async ({
  onTestFinished,
}) => {
  const storage = mkdtempDisposableSync(join(tmpdir(), 'wfm-retention-'));
  onTestFinished(() => {
    vi.stubEnv('EVIDENCE_ROOT', dir.path);
    storage.remove();
  });
  writeFileSync(join(storage.path, '.wfm-evidence'), '');
  vi.stubEnv('EVIDENCE_ROOT', storage.path);
  const reviewer = await db.user.create({
    data: {
      role: 'REVIEWER',
      name: 'Reviewer',
      email: 'reviewer@example.org',
      passwordHash: 'unused',
    },
  });
  const now = new Date();
  const order = await db.workOrder.create({
    data: {
      referenceNumber: 'WO-202612-000002',
      title: 'Retain evidence',
      templateVersionId,
      createdBy: actor.id,
      updatedBy: actor.id,
      status: 'PUBLISHED',
      publishedAt: now,
      firstPublishedAt: now,
      assignedToId: actor.id,
      claimedAt: now,
    },
  });
  const where = { id: order.id };
  const metadata = {
    workOrderId: order.id,
    fieldId,
    uploadedBy: actor.id,
    originalName: 'photo.png',
    mediaType: 'image/png',
  };
  const getFile = (key: string) =>
    GET(new Request(url.replace(id, order.id) + '?file=' + key), {
      params: Promise.resolve({ id: order.id, fieldId }),
    });
  await db.workOrder.update({ where, data: { executionStatus: 'IN_PROGRESS', startedAt: now } });
  const original = await storeEvidence(png);
  const assigned = { ...actor, id: reviewer.id, version: reviewer.sessionVersion };
  const admin = await db.user.create({
    data: {
      name: 'Admin',
      role: 'ADMIN',
      email: 'admin-history@example.org',
      passwordHash: 'unused',
    },
  });
  const adminActor = { ...actor, id: admin.id, version: admin.sessionVersion };
  function report(user: typeof adminActor | null = adminActor, target = order.id) {
    vi.mocked(evidenceActor).mockResolvedValueOnce(user);
    return reportDownload(
      new Request(origin + '/api/work-orders/' + target + '/report', {
        method: 'POST',
        headers: { origin },
      }),
      { params: Promise.resolve({ id: target }) },
    );
  }
  expect((await report(null)).status).toBe(403);
  expect((await report(actor)).status).toBe(403);
  expect((await report(assigned)).status).toBe(403);
  expect((await report(adminActor, '../private')).status).toBe(400);
  expect((await report(adminActor, crypto.randomUUID())).status).toBe(404);
  expect((await report()).status).toBe(409);
  async function historicalFile(key: string, number = '1', field = fieldId, workOrder = order.id) {
    vi.mocked(evidenceActor).mockResolvedValueOnce(null).mockResolvedValueOnce(adminActor);
    const result = await reviewDownload(new Request(url + '?file=' + key), {
      params: Promise.resolve({ id: workOrder, number, fieldId: field }),
    });
    expect(evidenceActor).toHaveBeenLastCalledWith('ADMIN');
    return result;
  }
  function submittedFile(key: string, number = '1', identity = assigned, field = fieldId) {
    vi.mocked(evidenceActor).mockResolvedValueOnce(identity);
    return reviewDownload(new Request(url + '?file=' + key), {
      params: Promise.resolve({ id: order.id, number, fieldId: field }),
    });
  }
  await db.workOrderEvidence.create({ data: { ...metadata, ...original } });
  await db.workOrder.update({
    where,
    data: { executionStatus: 'AWAITING_REVIEW', submittedAt: now, responses: {}, revision: 1 },
  });
  const submission = await db.workOrderSubmission.findFirstOrThrow({
    where: { workOrderId: order.id },
  });
  expect((await submittedFile(original.id)).status).toBe(404);
  expect((await historicalFile(original.id)).status).toBe(200);
  expect((await historicalFile(original.id, '1', crypto.randomUUID())).status).toBe(404);
  expect((await historicalFile(original.id, '1', fieldId, id)).status).toBe(404);
  vi.mocked(evidenceActor).mockResolvedValueOnce(null).mockResolvedValueOnce(null);
  expect(
    (
      await reviewDownload(new Request(url + '?file=' + original.id), {
        params: Promise.resolve({ id: order.id, number: '1', fieldId }),
      })
    ).status,
  ).toBe(403);
  await db.workOrder.update({
    where,
    data: {
      executionStatus: 'UNDER_REVIEW',
      reviewerId: reviewer.id,
      reviewerClaimedAt: now,
      revision: 2,
    },
  });
  const download = await submittedFile(original.id);
  expect(vi.mocked(evidenceActor)).toHaveBeenLastCalledWith('REVIEWER');
  expect(download.status).toBe(200);
  expect(download.headers.get('Cache-Control')).toContain('no-store');
  expect(download.headers.get('Content-Disposition')).toContain('attachment');
  expect(Buffer.from(await download.arrayBuffer())).toEqual(png);
  for (const invalid of [
    { ...assigned, id: crypto.randomUUID() },
    { ...assigned, version: 100 },
    { ...assigned, deadline: 0 },
  ]) {
    expect((await submittedFile(original.id, '1', invalid)).status).toBe(404);
  }
  expect((await submittedFile(original.id, '1', assigned, crypto.randomUUID())).status).toBe(404);
  expect((await submittedFile(original.id, '0')).status).toBe(404);
  await db.workOrderReview.create({
    data: {
      submissionId: submission.id,
      reviewerId: reviewer.id,
      decision: 'REQUEST_REVISION',
      remarks: 'Retake the photograph.',
      finalizedAt: now,
      finalizedById: reviewer.id,
    },
  });
  await db.workOrder.update({
    where,
    data: { executionStatus: 'REVISION_REQUESTED', revision: 3 },
  });
  const replacement = await storeEvidence(png);
  await expect(
    db.$transaction((tx) => detachEvidence(tx, order.id, fieldId, replacement.id)),
  ).rejects.toMatchObject({ code: 'P2025' });
  expect((await getFile(original.id)).status).toBe(200);
  await db.$transaction(async (tx) => {
    await detachEvidence(tx, order.id, fieldId, original.id);
    await tx.workOrderEvidence.create({ data: { ...metadata, ...replacement } });
  });
  await discardUnused(original.id);
  expect((await getFile(original.id)).status).toBe(404);
  expect((await getFile(replacement.id)).status).toBe(200);
  expect((await submittedFile(original.id)).status).toBe(200);
  expect((await submittedFile(replacement.id)).status).toBe(404);
  expect((await historicalFile(replacement.id)).status).toBe(404);
  await db.workOrder.update({
    where,
    data: { executionStatus: 'UNDER_REVIEW', submittedAt: new Date(), revision: 4 },
  });
  expect((await submittedFile(original.id)).status).toBe(404);
  expect((await submittedFile(replacement.id, '2')).status).toBe(200);
  const target = { params: Promise.resolve({ id: order.id, fieldId }) };
  const endpoint = url.replace(id, order.id);
  const replace = (revision: number) =>
    PUT(
      new Request(endpoint, {
        method: 'PUT',
        headers: {
          origin,
          'x-work-order-revision': String(revision),
          'x-evidence-id': replacement.id,
          'content-type': 'image/png',
          'x-file-name': 'revision.png',
        },
        body: new Uint8Array(png),
      }),
      target,
    );
  expect((await replace(4)).status).toBe(404);
  const second = await db.workOrderSubmission.findFirstOrThrow({
    where: { workOrderId: order.id, number: 2 },
  });
  await db.workOrderReview.create({
    data: {
      submissionId: second.id,
      reviewerId: reviewer.id,
      decision: 'REQUEST_REVISION',
      remarks: 'Adjust lighting',
      finalizedAt: new Date(),
      finalizedById: reviewer.id,
    },
  });
  await db.workOrder.update({
    where,
    data: { executionStatus: 'REVISION_REQUESTED', revision: 5 },
  });
  expect((await replace(4)).status).toBe(409);
  const response = await replace(5);
  expect(response.status).toBe(200);
  const { evidence } = await response.json();
  expect((await getFile(evidence.id)).status).toBe(200);
  expect((await getFile(replacement.id)).status).toBe(404);
  expect((await submittedFile(evidence.id, '2')).status).toBe(404);
  expect(
    (
      await DELETE(
        new Request(endpoint, {
          method: 'DELETE',
          headers: { origin, 'x-work-order-revision': '6', 'x-evidence-id': evidence.id },
        }),
        target,
      )
    ).status,
  ).toBe(200);
  expect((await submittedFile(replacement.id, '2')).status).toBe(200);
  expect(
    await db.workOrderHistory.findMany({
      where: { workOrderId: order.id },
      orderBy: { revision: 'asc' },
    }),
  ).toMatchObject([
    { event: 'EVIDENCE_REPLACED', actorId: actor.id, revision: 6 },
    { event: 'EVIDENCE_REMOVED', actorId: actor.id, revision: 7 },
  ]);
  writeFileSync(join(storage.path, replacement.id), Buffer.alloc(png.length));
  expect((await submittedFile(replacement.id, '2')).status).toBe(503);
  vi.mocked(requireWorker).mockResolvedValue(actor);
  const resubmit = { action: 'resubmit', id: order.id, revision: 7, responses: {} };
  expect((await executeWorkOrder(resubmit)).ok).toBe(false);
  const restored = await PUT(
    new Request(endpoint, {
      method: 'PUT',
      headers: {
        origin,
        'x-work-order-revision': '7',
        'content-type': 'image/png',
        'x-file-name': 'corrected.png',
      },
      body: new Uint8Array(png),
    }),
    target,
  );
  expect(restored.status).toBe(200);
  const corrected = (await restored.json()).evidence.id;
  const correctedPath = join(storage.path, corrected);
  writeFileSync(correctedPath, Buffer.alloc(png.length));
  expect((await executeWorkOrder({ ...resubmit, revision: 8 })).ok).toBe(false);
  writeFileSync(correctedPath, png);
  expect(await executeWorkOrder({ ...resubmit, revision: 8 })).toMatchObject({
    ok: true,
    executionStatus: 'UNDER_REVIEW',
    revision: 9,
  });
  expect((await submittedFile(corrected, '3')).status).toBe(200);
  const third = await db.workOrderSubmission.findFirstOrThrow({
    where: { workOrderId: order.id, number: 3 },
  });
  const completedAt = new Date();
  await db.workOrderReview.create({
    data: {
      submissionId: third.id,
      reviewerId: reviewer.id,
      decision: 'APPROVE',
      finalizedAt: completedAt,
      finalizedById: reviewer.id,
    },
  });
  await db.workOrder.update({
    where,
    data: { executionStatus: 'COMPLETED', completedAt, revision: 10 },
  });
  expectDenied(await submittedFile(corrected, '3'), 404);
  const snapshot = () =>
    db.workOrder.findUnique({
      where,
      include: {
        history: true,
        assignments: true,
        submissions: { include: { review: true, evidence: true } },
        evidence: true,
      },
    });
  const before = await snapshot();
  // Use the same completed order for the denied and successful downloads.
  for (const identity of [null, actor, assigned, { ...adminActor, deadline: 0 }]) {
    expectDenied(await report(identity), 403);
  }
  vi.mocked(evidenceActor)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...adminActor, deadline: 0 });
  expectDenied(
    await reviewDownload(new Request(url + '?file=' + original.id), {
      params: Promise.resolve({ id: order.id, number: '1', fieldId }),
    }),
    404,
  );
  const pdf = await report();
  expect(evidenceActor).toHaveBeenLastCalledWith('ADMIN');
  expect(pdf.status).toBe(200);
  expectPrivate(pdf);
  expect(pdf.headers.get('content-type')).toBe('application/pdf');
  expect(pdf.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
  expect(pdf.headers.get('cache-control')).toContain('no-store');
  expect(pdf.headers.get('content-disposition')).toContain(order.referenceNumber + '.pdf');
  const parsed = await PDFDocument.load(await pdf.arrayBuffer());
  const attached = parsed.context
    .enumerateIndirectObjects()
    .map(([, obj]) => obj)
    .filter(
      (obj): obj is PDFRawStream =>
        obj instanceof PDFRawStream &&
        obj.dict.get(PDFName.of('Type')) === PDFName.of('EmbeddedFile'),
    );
  expect(attached).toHaveLength(1);
  expect(inflateSync(attached[0]!.contents)).toEqual(png);
  writeFileSync(correctedPath, Buffer.alloc(png.length));
  expect((await report()).status).toBe(503);
  writeFileSync(correctedPath, png);
  expect(await snapshot()).toEqual(before);
  const retained = await historicalFile(original.id);
  expectPrivate(retained);
  expect(retained.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
  expect(retained.status).toBe(200);
  expect(retained.headers.get('cache-control')).toContain('no-store');
  expect(retained.headers.get('content-disposition')).toContain('attachment');
  expect(Buffer.from(await retained.arrayBuffer())).toEqual(png);
  expect((await historicalFile(original.id, '3')).status).toBe(404);
  expect((await historicalFile(corrected, '1')).status).toBe(404);
  expect((await historicalFile(corrected, '3')).status).toBe(200);
  // Simulate missing historical bytes using the other isolated storage root.
  vi.stubEnv('EVIDENCE_ROOT', dir.path);
  try {
    expect((await historicalFile(original.id)).status).toBe(503);
    expect((await report()).status).toBe(503);
  } finally {
    vi.stubEnv('EVIDENCE_ROOT', storage.path);
  }
  expect((await historicalFile(original.id)).status).toBe(200);
  expect((await historicalFile(replacement.id, '2')).status).toBe(503);
  await db.user.update({ where: { id: admin.id }, data: { sessionVersion: { increment: 1 } } });
  expectDenied(await report(), 403);
  expectDenied(await historicalFile(original.id), 404);
  expect(await snapshot()).toEqual(before);
  expect(
    await db.workOrderSubmissionEvidence.findMany({ where: { submissionId: second.id } }),
  ).toEqual([{ submissionId: second.id, fieldId, evidenceId: replacement.id }]);
  expect(readFileSync(join(storage.path, original.id))).toEqual(png);
  expect(
    await db.workOrderSubmissionEvidence.findMany({ where: { submissionId: submission.id } }),
  ).toEqual([{ submissionId: submission.id, fieldId, evidenceId: original.id }]);
});

it.each(['transfer', 'cancellation'])(
  'discards an in-flight upload after %s and preserves original evidence',
  async (operation) => {
    const admin = await db.user.create({
      data: {
        name: 'Admin',
        role: 'ADMIN',
        email: operation + '-admin@example.org',
        passwordHash: 'unused',
      },
    });
    const next = await db.user.create({
      data: { name: 'Next', email: operation + '-next@example.org', passwordHash: 'unused' },
    });
    vi.mocked(requireAdministrator).mockResolvedValue({ ...actor, id: admin.id });
    const now = new Date();
    const order = await db.workOrder.create({
      data: {
        referenceNumber: operation === 'transfer' ? 'WO-202612-000003' : 'WO-202612-000004',
        title: 'Transfer',
        templateVersionId,
        createdBy: admin.id,
        updatedBy: admin.id,
        status: 'PUBLISHED',
        publishedAt: now,
        firstPublishedAt: now,
        assignedToId: actor.id,
        claimedAt: now,
      },
    });
    const where = { id: order.id };
    await db.workOrder.update({ where, data: { executionStatus: 'IN_PROGRESS', startedAt: now } });
    const original = await storeEvidence(png);
    await db.workOrderEvidence.create({
      data: {
        ...original,
        workOrderId: order.id,
        fieldId,
        uploadedBy: actor.id,
        originalName: 'original.png',
        mediaType: 'image/png',
      },
    });
    const before = files();
    const period = await db.workOrderAssignment.findFirstOrThrow({
      where: { workOrderId: order.id },
    });
    const path = url.replace(id, order.id);
    const params = { params: Promise.resolve({ ...where, fieldId }) };
    const read = () => GET(new Request(path + '?file=' + original.id), params);
    const replacement = { ...actor, id: next.id };
    vi.mocked(evidenceActor).mockResolvedValueOnce(replacement);
    expect((await read()).status).toBe(404);
    const stream = new ReadableStream(
      {
        async pull(controller) {
          const result =
            operation === 'cancellation'
              ? await cancelWorkOrder({
                  ...where,
                  revision: 0,
                  pendingIds: [],
                  confirmed: true,
                  reason: 'Retired',
                })
              : await changeAssignment({
                  ...where,
                  assignmentId: period.id,
                  action: 'reassign',
                  revision: 0,
                  replacementId: next.id,
                  reason: 'Shift change',
                });
          expect(result.ok).toBe(true);
          controller.enqueue(new Uint8Array(png));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const request = new Request(path, {
      method: 'PUT',
      duplex: 'half',
      body: stream,
      headers: {
        origin,
        'x-work-order-revision': '0',
        'content-type': 'image/png',
        'x-file-name': 'replacement.png',
        'x-evidence-id': original.id,
      },
    } as RequestInit);
    expect((await PUT(request, params)).status).toBe(409);
    expect(files()).toEqual(before);
    expect((await read()).status).toBe(404);
    if (operation === 'cancellation') {
      expect(await db.workOrder.findUnique({ where })).toMatchObject({
        cancelledAt: expect.any(Date),
      });
      expect(await db.workOrderEvidence.findUnique({ where: { id: original.id } })).toMatchObject({
        uploadedBy: actor.id,
      });
      return;
    }
    vi.mocked(evidenceActor).mockResolvedValueOnce(replacement);
    expect((await read()).status).toBe(404);
    vi.mocked(requireWorker).mockResolvedValueOnce(replacement);
    expect((await executeWorkOrder({ ...where, action: 'start', revision: 1 })).ok).toBe(true);
    vi.mocked(evidenceActor).mockResolvedValueOnce(replacement);
    expect(Buffer.from(await (await read()).arrayBuffer())).toEqual(png);
    expect((await read()).status).toBe(404);
    expect(await db.workOrderEvidence.findMany({ where: { workOrderId: order.id } })).toMatchObject(
      [{ id: original.id, uploadedBy: actor.id }],
    );
  },
);
