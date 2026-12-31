import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { POST as previewUsers } from '@/app/api/users/import/preview/route';
import { POST as commitUsers } from '@/app/api/users/import/commit/route';
import { POST as importOrders } from '@/app/api/work-orders/import/[operation]/route';
import { testOnProviders } from './test-providers';
import { hashPassword } from './auth/password';
import { completeActivation } from './auth/activation';
import { authenticate } from './auth/credentials';
import { requireWorker, requireReviewer } from './auth/authorization';
import { sendInvitation } from './email/smtp';
import { mime } from './import/upload';
import { compressedArchive, unpack } from './import/archive';
import { manageTemplate } from './templates/mutations';
import { cell } from './work-orders/export';
import { claimWorkOrder, executeWorkOrder, claimReview } from './work-orders/mutations';
import { finalizeReview } from './work-orders/review-drafts';
import { readSheet } from 'read-excel-file/node';
import { calendarDate } from './date';
import { applicationTimeZone } from './operational-settings';
import { historicalPerformance } from './dashboard/history';
import { adminDirectory } from './work-orders/directory';
import { exportRegister } from './work-orders/register';
import { reportData } from './work-orders/report/data';
import { exportSchema, listSchema } from './work-orders/validation';

let db: PrismaClient;
let admin: { id: string; version: number; deadline: number };
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({
  get db() {
    return db;
  },
}));
vi.mock('@/lib/auth/authorization', () => ({
  getCurrentUser: async () => ({ ...admin, role: 'ADMIN' }),
  requireAdministrator: async () => admin,
  evidenceActor: async () => admin,
  requireWorker: vi.fn(),
  requireReviewer: vi.fn(),
}));
vi.mock('@/lib/email/smtp', () => ({
  emailConfig: () => ({ status: 'ready', settings: {} }),
  sendInvitation: vi.fn(async () => 'accepted'),
}));

const origin = 'https://example.org';
const secret = 'b'.repeat(64);
async function workbook(path: string, rows: string[][]) {
  const parts = await unpack(readFileSync(path));
  const sheet = 'xl/worksheets/sheet1.xml';
  const xml = rows
    .map(
      (row, i) =>
        '<row r="' +
        (i + 2) +
        '">' +
        row.map((value, j) => cell(value, 'ABC'[j]! + (i + 2))).join('') +
        '</row>',
    )
    .join('');
  parts.set(
    sheet,
    Buffer.from(
      parts
        .get(sheet)!
        .toString()
        .replace('</sheetData>', xml + '</sheetData>'),
    ),
  );
  return compressedArchive(parts);
}

testOnProviders('imports users and a published order through approval', async (client) => {
  db = client;
  vi.clearAllMocks();
  vi.stubEnv('NEXTAUTH_URL', origin);
  vi.stubEnv('NEXTAUTH_SECRET', 'a'.repeat(64));
  vi.stubEnv('LOGIN_THROTTLE_SECRET', secret);
  vi.stubEnv('USER_EMAIL_DOMAIN', '@example.org');
  admin = { id: crypto.randomUUID(), version: 0, deadline: Date.now() + 600000 };
  const password = randomBytes(20).toString('hex') + '!Aa7';
  await db.user.create({
    data: {
      id: admin.id,
      name: 'Import admin',
      email: 'flow-admin@example.org',
      role: 'ADMIN',
      passwordHash: await hashPassword(password),
    },
  });
  const worker = 'flow-worker@example.org',
    reviewer = 'flow-reviewer@example.org';
  const users = await workbook('src/lib/users/import/workforce-user-import.xlsx', [
    ['Field worker', worker, 'WORKER'],
    ['Field reviewer', reviewer, 'REVIEWER'],
  ]);
  const preview = await previewUsers(
    new Request(origin + '/api/users/import/preview', {
      method: 'POST',
      headers: { origin, 'content-type': mime },
      body: new Uint8Array(users),
    }),
  );
  expect(preview.status).toBe(200);
  const body = new FormData();
  body.append('file', new Blob([new Uint8Array(users)]), 'users.xlsx');
  body.append(
    'confirmation',
    JSON.stringify({
      password,
      digest: preview.headers.get('X-Workbook-Digest'),
      selected: [2, 3],
    }),
  );
  const result = await commitUsers(
    new Request(origin + '/api/users/import/commit', { method: 'POST', headers: { origin }, body }),
  );
  expect(result.status).toBe(200);
  expect(sendInvitation).toHaveBeenCalledTimes(2);
  async function activate(email: string) {
    const link = vi
      .mocked(sendInvitation)
      .mock.calls.find(([, recipient]) => recipient.email === email)![2];
    const token = new URL(link).hash.slice(1);
    const password = randomBytes(20).toString('hex') + '!Aa7';
    expect(await completeActivation(db, token, password, password, secret)).toBe('changed');
    expect(await completeActivation(db, token, password, password, secret)).toBe('invalid');
    const session = await authenticate(db, { email, password }, secret);
    expect(session?.purpose).toBe('NORMAL');
    return { id: session!.id, version: session!.sessionVersion, deadline: admin.deadline };
  }
  const assigned = await activate(worker),
    checker = await activate(reviewer);
  vi.mocked(requireWorker).mockResolvedValue(assigned);
  vi.mocked(requireReviewer).mockResolvedValue(checker);

  const field = crypto.randomUUID();
  const content = {
    name: 'Field reading',
    definition: {
      schemaVersion: 1,
      fields: [{ type: 'input', id: field, label: 'Reading', required: true }],
    },
  };
  const draft = await manageTemplate({ action: 'create', content });
  if (!draft.ok) throw Error(draft.message);
  expect(
    await manageTemplate({ action: 'publish', id: draft.id, revision: 0, content }),
  ).toMatchObject({ ok: true });
  const file = await workbook('src/lib/work-orders/import/work-order-import.xlsx', [
    ['Check pump', content.name, 'HIGH'],
  ]);
  async function request(operation: string, token = '') {
    const response = await importOrders(
      new Request(origin + '/api/work-orders/import/' + operation, {
        method: 'POST',
        headers: {
          origin,
          'content-type': mime,
          'X-Import-Token': token,
          'X-Import-Action': 'publish',
        },
        body: operation === 'status' ? undefined : new Uint8Array(file),
      }),
      { params: Promise.resolve({ operation }) },
    );
    expect(response.status).toBe(200);
    return response.json();
  }
  const { publishToken } = await request('preview');
  expect(typeof publishToken).toBe('string');
  const receipt = await request('commit', publishToken);
  expect(receipt.results).toHaveLength(1);
  expect(await request('status', publishToken)).toEqual(receipt);
  expect(await request('commit', publishToken)).toEqual(receipt);
  const id = receipt.results[0].id;
  const where = { id };
  const order = await db.workOrder.findUniqueOrThrow({ where });
  expect(order.status).toBe('PUBLISHED');
  const revision = order.revision;
  expect(await claimWorkOrder({ id, revision })).toMatchObject({ ok: true });
  expect(await executeWorkOrder({ id, revision: revision + 1, action: 'start' })).toMatchObject({
    ok: true,
  });
  const submit = { id, revision: revision + 2, action: 'submit' };
  expect(await executeWorkOrder({ ...submit, responses: {} })).toMatchObject({ ok: false });
  const responses = { [field]: '17' };
  expect(await executeWorkOrder({ ...submit, responses })).toMatchObject({ ok: true });
  expect(await claimReview({ id, revision: revision + 3 })).toMatchObject({ ok: true });
  const submission = await db.workOrderSubmission.findFirstOrThrow({ where: { workOrderId: id } });
  expect(submission.responses).toEqual(responses);
  expect(
    await finalizeReview({
      id,
      revision: revision + 4,
      number: 1,
      submissionId: submission.id,
      content: { decision: 'APPROVE', remarks: 'Verified', fieldComments: {} },
    }),
  ).toMatchObject({ ok: true });
  const completed = await db.workOrder.findUniqueOrThrow({ where });
  expect(completed).toMatchObject({
    executionStatus: 'COMPLETED',
    assignedToId: assigned.id,
    reviewerId: checker.id,
    submissionNumber: 1,
  });

  const month = calendarDate(completed.completedAt!, applicationTimeZone()).slice(0, 7);
  const filters = { status: 'COMPLETED', completedMonth: month };
  const directory = await adminDirectory(db, listSchema.parse(filters));
  expect(directory.total).toBeGreaterThan(0);
  const history = await historicalPerformance(month);
  expect(history?.completed).toBe(directory.total);
  expect(history?.throughput.at(-1)).toMatchObject({ month, completed: directory.total });

  const selected = { ...filters, search: order.referenceNumber };
  expect(await adminDirectory(db, listSchema.parse(selected))).toMatchObject({
    total: 1,
    rows: [{ id, title: 'Check pump' }],
  });
  const register = await exportRegister(exportSchema.parse(selected), admin.id);
  const [headers, ...rows] = await readSheet(register.file, 'Work Orders');
  expect(rows).toHaveLength(1);
  const row = rows[0];
  expect.assert(headers && row);
  expect(Object.fromEntries(headers.map((key, i) => [String(key), row[i]]))).toMatchObject({
    Reference: order.referenceNumber,
    Title: 'Check pump',
    'Execution Status': 'COMPLETED',
    Worker: 'Field worker',
    Reviewer: 'Field reviewer',
  });
  const report = await reportData(id, admin, () => {});
  expect(report).toMatchObject({
    reference: order.referenceNumber,
    title: 'Check pump',
    number: 1,
    remarks: 'Verified',
    responses: [{ label: 'Reading', answer: '17' }],
  });
  expect(report.execution).toContainEqual(['Submitted by', 'Field worker']);
  expect(report.execution).toContainEqual(['Approved by', 'Field reviewer']);
});
