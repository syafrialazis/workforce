import { readSheet } from 'read-excel-file/node';
import { expect, vi } from 'vitest';
import { Prisma, type PrismaClient } from '@/generated/prisma/client';
import { testOnProviders } from './test-providers';
import { readOverview } from './dashboard/overview';
import { replacementCandidates, replacementWhere } from './work-orders/assignment-directory';
import { adminDirectory } from './work-orders/directory';
import { exportWorkbook } from './work-orders/export';
import { parseOrders } from './work-orders/import/workbook';
import { exportRegister } from './work-orders/register';
import { exportSchema, listSchema } from './work-orders/validation';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/authorization', () => ({}));
vi.mock('@/lib/db', () => ({
  get db() {
    return db;
  },
}));
let db: PrismaClient;

testOnProviders('checks directory reads and both workbook formats', async (client) => {
  db = client;
  await checkReads(client);
});

async function checkReads(client: PrismaClient) {
  // Shared error handling must recognize errors from either generated client.
  await expect(
    client.user.findUniqueOrThrow({ where: { id: crypto.randomUUID() } }),
  ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  const admin = await client.user.create({
    data: {
      name: 'Read sample',
      email: 'admin@reads.invalid',
      passwordHash: 'unused',
      role: 'ADMIN',
    },
  });
  const version = await client.workOrderTemplateVersion.create({
    data: {
      template: {
        create: { publishedNameKey: 'read sample', createdBy: admin.id, updatedBy: admin.id },
      },
      publisher: { connect: { id: admin.id } },
      version: 1,
      name: 'Read sample',
      definition: {
        schemaVersion: 1,
        fields: [{ type: 'input', id: crypto.randomUUID(), label: 'Reading', required: true }],
      },
    },
  });
  const numbers = Array.from({ length: 1000 }, (_, i) => String(i + 1).padStart(4, '0'));
  const users = numbers.map((n) => ({
    name: 'Candidate ' + n,
    email: 'worker' + n + '@reads.invalid',
    passwordHash: 'unused',
    role: 'WORKER' as const,
  }));
  const orders = numbers.map((n, i) => ({
    // Reverse insertion order so tied previews must use the ID tie-breaker.
    id: '56000000-0000-4000-8000-00000000' + numbers[numbers.length - i - 1],
    createdBy: admin.id,
    updatedBy: admin.id,
    templateVersionId: version.id,
    referenceNumber: 'WO-202508-80' + n,
    title: 'Sample ' + n,
    location: i < 100 ? 'Depot%_' : 'Field',
    status: 'PUBLISHED' as const,
    priority: 'URGENT' as const,
    firstPublishedAt: new Date('2025-08-01T00:00:00Z'),
    publishedAt: new Date('2025-08-01T00:00:00Z'),
    dueDate: '2025-08-02',
  }));
  const now = new Date('2025-08-02T00:00:00Z');
  const before = await readOverview(client, now);
  await client.user.createMany({ data: users });
  await client.workOrder.createMany({ data: orders });
  const order = await client.workOrder.findUniqueOrThrow({
    where: { referenceNumber: orders[0]!.referenceNumber },
  });
  const where = replacementWhere(order.id, 'WORKER', admin.id);
  const filters = { sort: 'referenceNumber', order: 'asc', priority: 'URGENT' };
  const page = listSchema.parse({ ...filters, page: 100 });
  const matching = exportSchema.parse({ ...filters, search: 'depot%_' });
  const search = listSchema.parse({ ...matching, page: 10 });
  const times: Record<string, number> = {};
  // One warm-up followed by five measured reads. Timings are diagnostic only.
  async function measure<T>(name: string, read: () => Promise<T>) {
    let result = await read();
    const samples = [];
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      result = await read();
      samples.push(performance.now() - start);
    }
    times[name] = Number(samples.sort((a, b) => a - b)[2]!.toFixed(1));
    return result;
  }
  const candidates = await measure('replacement', () =>
    replacementCandidates(client, where, '@reads.invalid', true),
  );
  expect(candidates.map((r) => r.name)).toEqual(users.slice(0, 10).map((r) => r.name));
  const last = await measure('page', () => adminDirectory(client, page));
  expect(last.total).toBe(1000);
  expect(last.rows.map((r) => r.title)).toEqual(orders.slice(-10).map((r) => r.title));
  const matches = await measure('search', () => adminDirectory(client, search));
  expect(matches.total).toBe(100);
  expect(matches.rows.map((r) => r.title)).toEqual(orders.slice(90, 100).map((r) => r.title));
  const overview = await measure('dashboard', () => readOverview(client, now));
  expect(overview.counts.UNCLAIMED).toBe(before.counts.UNCLAIMED + 1000n);
  expect(overview.workloads[0]!.below).toBe(before.workloads[0]!.below + 1000);
  const firstFive = orders
    .slice(-5)
    .reverse()
    .map((row) => row.id);
  expect(overview.upcoming.map((r) => r.id)).toEqual(firstFive);
  expect(overview.waiting.map((r) => r.id)).toEqual(firstFive);
  console.log(process.env.DATABASE_PROVIDER, 'median ms', times);
  await expect(exportWorkbook(exportSchema.parse(filters))).rejects.toThrow('100 work orders');
  const workbook = await exportWorkbook(matching);
  expect(workbook.count).toBe(100);
  expect(workbook.warnings).toBe(0);
  const parsed = await parseOrders(workbook.file);
  expect(parsed.map((row) => row.fields.title)).toEqual(
    orders.slice(0, 100).map((row) => row.title),
  );
  const filtered = await exportRegister(matching, admin.id);
  const [, ...filteredRows] = await readSheet(filtered.file, 'Work Orders');
  expect(filteredRows.map((row) => row[0])).toEqual(
    orders.slice(0, 100).map((row) => row.referenceNumber),
  );
  const register = await exportRegister(exportSchema.parse(filters), admin.id);
  const [, ...rows] = await readSheet(register.file, 'Work Orders');
  expect(rows.map((row) => row[0])).toEqual(orders.map((row) => row.referenceNumber));
}
