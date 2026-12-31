import { readSheet } from 'read-excel-file/node';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { testDatabase } from '@/lib/test-database';
import { evidenceActor } from '@/lib/auth/authorization';
import { POST } from '@/app/api/work-orders/export/route';
import { unpack } from '@/lib/import/archive';
import { orderTemplate, parseOrders } from './import/workbook';
import { preview, confirm } from './import/commit';
import * as workbook from './export';
import * as register from './register';
import { cancelWorkOrder } from './cancellation';
import { listWorkOrders } from './queries';
import { exportSchema } from './validation';
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({
  get db() {
    return db;
  },
}));
vi.mock('@/lib/auth/authorization', () => ({
  evidenceActor: vi.fn(),
  requireRole: vi.fn(),
  requireAdministrator: vi.fn(async () => actor),
}));
const { db, close } = testDatabase();
const actor = { id: crypto.randomUUID(), version: 0, deadline: Date.now() + 600000 };
const origin = 'http://localhost:3000';
const templateVersionId = crypto.randomUUID();
const templateId = crypto.randomUUID();
const definition = {
  schemaVersion: 1,
  fields: [{ type: 'input', id: crypto.randomUUID(), label: 'Reading', required: true }],
};
const source = {
  createdBy: actor.id,
  updatedBy: actor.id,
  templateVersionId,
  title: '=SUM(A1:A5) & <部品>',
  instructions: '@check\n+test\t-$&',
  location: 'Jakarta',
  targetAsset: '001',
  latitude: 0,
  longitude: -10.25,
  dueDate: '2010-01-01',
  referenceNumber: 'WO-201001-000001',
};
beforeAll(async () => {
  vi.stubEnv('NEXTAUTH_URL', origin);
  vi.stubEnv('NEXTAUTH_SECRET', 'a'.repeat(64));
  vi.stubEnv('LOGIN_THROTTLE_SECRET', 'b'.repeat(64));
  await db.user.create({
    data: {
      id: actor.id,
      name: 'Admin',
      email: 'test@example.org',
      role: 'ADMIN',
      passwordHash: 'unused',
    },
  });
  await db.workOrderTemplate.create({
    data: {
      id: templateId,
      publishedNameKey: 'inspection',
      createdBy: actor.id,
      updatedBy: actor.id,
      versions: {
        create: {
          id: templateVersionId,
          version: 1,
          name: 'Inspection',
          publishedBy: actor.id,
          definition,
        },
      },
    },
  });
  await db.workOrder.create({ data: source });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await close();
});
function request(body = '{}', site = origin) {
  return POST(
    new Request(origin + '/api/work-orders/export', {
      method: 'POST',
      headers: { origin: site, 'Content-Type': 'application/json' },
      body,
    }),
  );
}
it('requires same-origin administrator access and rejects pagination, selection and malformed filters', async () => {
  vi.mocked(evidenceActor).mockResolvedValue(null);
  expect((await request()).status).toBe(403);
  expect((await request('{"format":"register"}')).status).toBe(403);
  expect(evidenceActor).toHaveBeenCalledWith('ADMIN');
  vi.mocked(evidenceActor).mockResolvedValue(actor);
  expect((await request('{}', 'https://example.org')).status).toBe(403);
  for (const body of [
    '{',
    '{"format":"unknown"}',
    '{"page":1}',
    '{"ids":[]}',
    '{"status":"unknown"}',
  ])
    expect((await request(body)).status).toBe(400);
  expect((await request(' '.repeat(4097))).status).toBe(413);
  expect((await request('{"search":"none"}')).status).toBe(422);
});
it.each(['import', 'register'])(
  'withholds the %s workbook if the session is revoked during generation',
  async (format) => {
    const admin = await db.user.create({
      data: {
        role: 'ADMIN',
        name: 'Export admin',
        email: format + '@example.org',
        passwordHash: 'unused',
      },
    });
    vi.mocked(evidenceActor).mockResolvedValueOnce({
      ...actor,
      id: admin.id,
      version: admin.sessionVersion,
    });
    const generate = format === 'register' ? register.exportRegister : workbook.exportWorkbook;
    const spy =
      format === 'register'
        ? vi.spyOn(register, 'exportRegister')
        : vi.spyOn(workbook, 'exportWorkbook');
    try {
      spy.mockImplementationOnce(async (filters) => {
        const result = await generate(filters, admin.id);
        await db.user.update({
          where: { id: admin.id },
          data: { sessionVersion: { increment: 1 } },
        });
        return result;
      });
      const response = await request(JSON.stringify({ format, search: source.referenceNumber }));
      expect(spy).toHaveBeenCalledOnce();
      expect(response.status).toBe(403);
      expect(response.headers.get('Content-Disposition')).toBeNull();
      expect(response.headers.get('X-Export-Count')).toBeNull();
      expect(response.headers.get('Cache-Control')).toContain('no-store');
      expect(await response.json()).toMatchObject({ error: expect.any(String) });
    } finally {
      spy.mockRestore();
    }
  },
);

it('withholds the workbook at the original session deadline', async () => {
  vi.mocked(evidenceActor).mockResolvedValueOnce({ ...actor, deadline: Date.now() });
  expect((await request(JSON.stringify({ search: source.referenceNumber }))).status).toBe(403);
});

it('downloads literal definitions and reimports independent drafts and published orders', async () => {
  vi.mocked(evidenceActor).mockResolvedValue(actor);
  const original = await db.workOrder.findFirstOrThrow();
  const response = await request();
  expect(response.status).toBe(200);
  expect(response.headers.get('content-disposition')).toMatch(/work-orders-export-\d{8}\.xlsx/);
  expect(response.headers.get('cache-control')).toContain('no-store');
  const file = Buffer.from(await response.arrayBuffer());
  const xml = (await unpack(file)).get('xl/worksheets/sheet1.xml')!.toString();
  expect(xml).not.toContain('<f>');
  for (const value of [original.id, source.referenceNumber, actor.id, templateVersionId])
    expect(xml).not.toContain(value);
  expect(await parseOrders(file)).toMatchObject([
    {
      template: 'Inspection',
      fields: {
        title: source.title,
        instructions: source.instructions,
        latitude: 0,
        longitude: -10.25,
        dueDate: source.dueDate,
        targetAsset: '001',
      },
      errors: [],
    },
  ]);
  for (const publish of [false, true]) {
    const p = await preview(actor, file);
    expect((await confirm(actor, publish ? p.publishToken! : p.token!, file)).ok).toBe(true);
  }
  expect(await db.workOrder.findUnique({ where: { id: original.id } })).toEqual(original);
  const copies = await db.workOrder.findMany({ where: { id: { not: original.id } } });
  expect(copies.map((c) => c.status).sort()).toEqual(['DRAFT', 'PUBLISHED']);
  for (const copy of copies)
    expect(copy).toMatchObject({
      assignedToId: null,
      executionStatus: null,
      referenceNumber: expect.not.stringMatching(/^WO-201001-/),
    });
});
it('uses current names, warns on inactive templates and enforces the matching row limit across pages', async () => {
  await db.workOrderTemplate.update({
    where: { id: templateId },
    data: {
      publishedNameKey: 'renamed',
      isActive: false,
      versions: { create: { version: 2, name: 'Renamed', publishedBy: actor.id, definition } },
    },
  });
  await db.workOrder.createMany({
    data: Array.from({ length: 100 }, (_, i) => ({
      ...source,
      title: 'Batch ' + i,
      dueDate: null,
      instructions: 'a'.repeat(5000),
      referenceNumber: 'WO-201101-' + String(i + 1).padStart(6, '0'),
    })),
  });
  await expect(workbook.exportWorkbook(exportSchema.parse({}))).rejects.toThrow('100');
  const result = await workbook.exportWorkbook(
    exportSchema.parse({
      status: 'DRAFT',
      priority: 'NORMAL',
      search: 'Batch',
      sort: 'referenceNumber',
      order: 'asc',
    }),
  );
  expect(result.warnings).toBe(100);
  const rows = await parseOrders(result.file);
  expect(rows).toHaveLength(100);
  expect(rows[99]).toMatchObject({
    template: 'Renamed',
    fields: { title: 'Batch 99', dueDate: '' },
  });
  expect(
    (await workbook.exportWorkbook(exportSchema.parse({ search: 'Jakarta', status: 'PUBLISHED' })))
      .count,
  ).toBe(1);
  expect(
    (
      await workbook.exportWorkbook(
        exportSchema.parse({
          search: source.referenceNumber,
          sort: 'referenceNumber',
          order: 'desc',
        }),
      )
    ).count,
  ).toBe(1);
});

it('exports typed literal cells, pinned versions, metadata and sorted matches across pages', async () => {
  vi.mocked(evidenceActor).mockResolvedValue(actor);
  const location = 'Jakarta East';
  const fixtures = Array.from({ length: 51 }, (_, i) => ({
    ...source,
    location,
    referenceNumber: 'WO-201301-' + String(i + 1).padStart(6, '0'),
  }));
  await db.workOrder.createMany({ data: fixtures });
  const publishedAt = new Date();
  await db.workOrder.create({
    data: {
      ...source,
      location,
      referenceNumber: 'WO-201301-000052',
      status: 'PUBLISHED',
      publishedAt,
      firstPublishedAt: publishedAt,
    },
  });
  const unclaimed = await request(
    JSON.stringify({ format: 'register', status: 'UNCLAIMED', search: location }),
  );
  expect(unclaimed.status).toBe(200);
  const [, vacant] = await readSheet(Buffer.from(await unclaimed.arrayBuffer()), 'Work Orders');
  expect(vacant?.slice(11, 17)).toEqual(['PUBLISHED', null, 'No', 'Yes', null, null]);
  const response = await request(
    JSON.stringify({
      format: 'register',
      priority: 'NORMAL',
      status: 'DRAFT',
      sort: 'referenceNumber',
      order: 'desc',
      search: location,
    }),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get('X-Export-Count')).toBe('51');
  const file = Buffer.from(await response.arrayBuffer());
  const parts = await unpack(file);
  const xml = parts.get('xl/worksheets/sheet1.xml')!.toString();
  const template = await unpack(await orderTemplate());
  const original = template.get('xl/worksheets/sheet1.xml')!.toString();
  const styles = parts.get('xl/styles.xml')!.toString();
  const originalStyles = template.get('xl/styles.xml')!.toString();
  for (const pattern of [/<fonts .*?<\/fonts>/s, /<fills .*?<\/fills>/s]) {
    expect(styles).toContain(originalStyles.match(pattern)![0]);
  }
  expect(styles).toContain(
    'fontId="1" fillId="2" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/>',
  );
  for (const sheet of [xml, parts.get('xl/worksheets/sheet2.xml')!.toString()]) {
    expect(sheet).toContain(original.match(/<row r="1"[^>]*>/)![0]);
    expect(sheet).toContain('<c r="A1" s="1"');
  }
  const widths = (sheet: string) =>
    Array.from(sheet.matchAll(/<col [^>]*width="([^"]+)"/g), (m) => m[1]);
  const registerWidths = widths(xml);
  // Import order: title, template, priority, asset, location, instructions, deadline, coordinates.
  expect([1, 3, 9, 5, 6, 2, 10, 7, 8].map((i) => registerWidths[i])).toEqual(widths(original));
  expect(xml).toContain('state="frozen"');
  expect(xml).toContain('autoFilter ref="A1:AG52"');
  expect(xml).not.toContain('<f>');
  const rows = await readSheet(file, 'Work Orders');
  expect(rows[0]).toHaveLength(33);
  expect(rows[1]?.[0]).toBe(fixtures.at(-1)!.referenceNumber);
  expect(rows.at(-1)?.slice(0, 15)).toEqual([
    fixtures[0]!.referenceNumber,
    source.title,
    source.instructions,
    'Inspection',
    1,
    '001',
    location,
    0,
    -10.25,
    'NORMAL',
    new Date('2010-01-01'),
    'DRAFT',
    null,
    'No',
    'No',
  ]);
  const info = Object.fromEntries(await readSheet(file, 'Export Information'));
  expect(info).toMatchObject({
    Records: 51,
    Search: location,
    'Exported by': 'Admin <test@example.org>',
    'Exported at': expect.any(Date),
  });
});

it('keeps scalar sorts, nulls and tied IDs in directory order across both exports without search', async () => {
  vi.mocked(evidenceActor).mockResolvedValue(actor);
  const fixtures = Array.from({ length: 11 }, (_, i) => ({
    ...source,
    id: '50000000-0000-4000-8000-' + String(11 - i).padStart(12, '0'),
    referenceNumber: 'WO-201601-' + String(i + 1).padStart(6, '0'),
    priority: 'URGENT' as const,
    title: 'Valve ' + i,
    createdAt: new Date('2016-01-01T00:00:00Z'),
    dueDate: i % 2 ? null : '2016-01-15',
  }));
  await db.workOrder.createMany({ data: fixtures });
  for (const [sort, indices] of [
    ['referenceNumber', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    ['createdAt', [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]],
    ['dueDate', [10, 8, 6, 4, 2, 0, 9, 7, 5, 3, 1]],
  ] as const) {
    const filters = { status: 'DRAFT', priority: 'URGENT', sort, order: 'asc' };
    const expected = indices.map((i) => fixtures[i]!);
    const first = await listWorkOrders(filters);
    const last = await listWorkOrders({ ...filters, page: 99 });
    expect(first.total).toBe(11);
    expect(last.page).toBe(2);
    expect([...first.rows, ...last.rows].map((r) => r.id)).toEqual(expected.map((r) => r.id));
    const definitions = await request(JSON.stringify({ ...filters, format: 'import' }));
    expect(definitions.status).toBe(200);
    const parsed = await parseOrders(Buffer.from(await definitions.arrayBuffer()));
    expect(parsed.map((r) => r.fields.title)).toEqual(expected.map((r) => r.title));
    const report = await request(JSON.stringify({ ...filters, format: 'register' }));
    expect(report.status).toBe(200);
    const [, ...rows] = await readSheet(Buffer.from(await report.arrayBuffer()), 'Work Orders');
    expect(rows.map((r) => r[0])).toEqual(expected.map((r) => r.referenceNumber));
  }
});

it('preserves filtered directory order across pages in both workbook formats', async () => {
  vi.stubEnv('APP_TIME_ZONE', 'Asia/Jakarta');
  vi.mocked(evidenceActor).mockResolvedValue(actor);
  // Local midnight on 2 February. The last two drafts miss the date or priority filter.
  const fixtures = Array.from({ length: 14 }, (_, i) => ({
    ...source,
    id: '30000000-0000-4000-8000-' + String(14 - i).padStart(12, '0'),
    referenceNumber: 'WO-201402-' + String(i + 1).padStart(6, '0'),
    title: 'Meter ' + i,
    priority: i === 13 ? ('LOW' as const) : ('HIGH' as const),
    createdAt: new Date(i === 12 ? '2014-02-01T16:59:59Z' : '2014-02-01T17:00:00Z'),
    dueDate: i % 2 ? null : '2014-02-18',
  }));
  await db.workOrder.createMany({ data: fixtures });
  const filters = {
    status: 'DRAFT',
    priority: 'HIGH',
    search: '2 fEb 2014',
    sort: 'dueDate',
    order: 'desc',
  };
  // Non-null dates first, then missing dates, with ascending IDs within each group.
  const expected = [10, 8, 6, 4, 2, 0, 11, 9, 7, 5, 3, 1].map((i) => fixtures[i]!);
  for (const limit of [10, 25, 50]) {
    const first = await listWorkOrders({ ...filters, limit });
    expect(first.total).toBe(12);
    expect(first.rows.map((row) => row.id)).toEqual(expected.slice(0, limit).map((row) => row.id));
  }
  const last = await listWorkOrders({ ...filters, page: 99 });
  expect(last.page).toBe(2);
  expect(last.rows.map((row) => row.id)).toEqual(expected.slice(10).map((row) => row.id));
  for (const format of ['import', 'register']) {
    const response = await request(JSON.stringify({ ...filters, format }));
    expect(response.status).toBe(200);
    expect(response.headers.get('X-Export-Count')).toBe('12');
    const file = Buffer.from(await response.arrayBuffer());
    if (format === 'import') {
      const rows = await parseOrders(file);
      expect(rows.map((row) => row.fields.title)).toEqual(expected.map((row) => row.title));
    } else {
      const [, ...rows] = await readSheet(file, 'Work Orders');
      expect(rows.map((row) => row[0])).toEqual(expected.map((row) => row.referenceNumber));
    }
  }
});

it('matches the displayed cancellation status in the directory and both exports', async () => {
  vi.mocked(evidenceActor).mockResolvedValue(actor);
  const publishedAt = new Date();
  const data = {
    ...source,
    priority: 'URGENT' as const,
    status: 'PUBLISHED' as const,
    publishedAt,
    firstPublishedAt: publishedAt,
  };
  const cancelled = await db.workOrder.create({
    data: { ...data, title: 'Retired pump', referenceNumber: 'WO-201501-000001' },
  });
  const active = await db.workOrder.create({
    data: { ...data, title: 'Active pump', referenceNumber: 'WO-201501-000002' },
  });
  expect(
    await cancelWorkOrder({
      id: cancelled.id,
      revision: 0,
      pendingIds: [],
      confirmed: true,
      reason: 'Site closed',
    }),
  ).toEqual({ ok: true });
  for (const [status, expected] of [
    ['CANCELLED', cancelled],
    ['PUBLISHED', active],
  ] as const) {
    const scope = { priority: 'URGENT', status, sort: 'createdAt' };
    expect(await listWorkOrders(scope)).toMatchObject({ total: 1, rows: [{ id: expected.id }] });
    const file = await request(JSON.stringify({ ...scope, format: 'import' }));
    expect(file.status).toBe(200);
    expect(await parseOrders(Buffer.from(await file.arrayBuffer()))).toMatchObject([
      { fields: { title: expected.title } },
    ]);
  }
  const filters = { priority: 'URGENT', search: 'CaNcElLeD' };
  expect(await listWorkOrders(filters)).toMatchObject({ total: 1, rows: [{ id: cancelled.id }] });
  expect(await listWorkOrders({ ...filters, search: 'Published' })).toMatchObject({
    total: 1,
    rows: [{ id: active.id }],
  });
  expect((await listWorkOrders({ ...filters, status: 'PUBLISHED' })).total).toBe(0);
  const definitions = await request(JSON.stringify({ ...filters, format: 'import' }));
  expect(definitions.status).toBe(200);
  expect(await parseOrders(Buffer.from(await definitions.arrayBuffer()))).toMatchObject([
    { fields: { title: cancelled.title } },
  ]);
  const report = await request(JSON.stringify({ ...filters, format: 'register' }));
  expect(report.status).toBe(200);
  const [, ...rows] = await readSheet(Buffer.from(await report.arrayBuffer()), 'Work Orders');
  expect(rows.map((row) => row[0])).toEqual([cancelled.referenceNumber]);
});

it('allows 10,000 matches and rejects the next record without truncation', async () => {
  vi.mocked(evidenceActor).mockResolvedValue(actor);
  const title = 'Register capacity';
  const body = JSON.stringify({ format: 'register', search: title });
  for (let offset = 0; offset < 10000; offset += 250) {
    await db.workOrder.createMany({
      data: Array.from({ length: 250 }, (_, i) => ({
        ...source,
        title,
        instructions: 'Inspect equipment and report defects. '.repeat(10),
        referenceNumber: 'WO-201201-' + String(offset + i + 1).padStart(6, '0'),
      })),
    });
  }
  const response = await request(body);
  expect(response.status).toBe(200);
  expect(response.headers.get('X-Export-Count')).toBe('10000');
  await db.workOrder.create({ data: { ...source, title, referenceNumber: 'WO-201201-010001' } });
  const over = await request(body);
  expect(over.status).toBe(422);
  expect(await over.json()).toMatchObject({ error: expect.stringContaining('narrow') });
}, 60000);
