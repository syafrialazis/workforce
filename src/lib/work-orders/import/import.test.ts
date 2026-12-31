import { applicationTimeZone } from '@/lib/operational-settings';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as popover from '@/components/ui/popover';
import * as controls from '@/components/ui/table-controls';
import { ImportReport } from '@/app/(protected)/work-orders/_components/import-report';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { testDatabase } from '@/lib/test-database';
import { unpack, storedArchive, WorkbookError } from '@/lib/import/archive';
import { preview, confirm } from './commit';
import { parseOrders } from './workbook';
import { POST } from '@/app/api/work-orders/import/[operation]/route';
import { GET } from '@/app/api/work-orders/import/template/route';
import { evidenceActor, requireAdministrator } from '@/lib/auth/authorization';
import { createHmac } from 'node:crypto';
import { mime } from '@/lib/import/upload';
import { manageWorkOrder, publishDrafts } from '../mutations';
import { listWorkOrders } from '../queries';
import { publicationSelection } from '../validation';
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({
  get db() {
    return database.db;
  },
}));
vi.mock('@/lib/auth/authorization', () => ({
  evidenceActor: vi.fn(),
  requireRole: vi.fn(),
  requireAdministrator: vi.fn(async () => actor),
}));
const database = testDatabase();
const { db, close } = database;
const actor = { id: crypto.randomUUID(), version: 0, deadline: Date.now() + 600000 };
const admin = actor.id;
const origin = 'http://localhost:3000';
const template = readFileSync('src/lib/work-orders/import/work-order-import.xlsx');
const sheet = 'xl/worksheets/sheet1.xml';
const definition = {
  schemaVersion: 1,
  fields: [{ type: 'input', id: crypto.randomUUID(), label: 'Reading', required: true }],
};
const templateId = crypto.randomUUID(),
  templateVersionId = crypto.randomUUID();
beforeAll(async () => {
  vi.stubEnv('NEXTAUTH_URL', origin);
  vi.stubEnv('NEXTAUTH_SECRET', 'a'.repeat(64));
  vi.stubEnv('LOGIN_THROTTLE_SECRET', 'b'.repeat(64));
  await db.user.create({
    data: {
      id: admin,
      name: 'Admin',
      email: 'test@example.org',
      role: 'ADMIN',
      passwordHash: 'unused',
    },
  });
  for (const name of ['Pump', 'Other'])
    await db.workOrderTemplate.create({
      data: {
        id: name === 'Pump' ? templateId : crypto.randomUUID(),
        publishedNameKey: name.toLowerCase(),
        createdBy: admin,
        updatedBy: admin,
        versions: {
          create: {
            id: name === 'Pump' ? templateVersionId : crypto.randomUUID(),
            version: 1,
            name,
            publishedBy: admin,
            definition,
          },
        },
      },
    });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await close();
});
async function fixture(xml: string, change = (s: string) => s, epoch = false) {
  const parts = await unpack(template);
  parts.set(
    sheet,
    Buffer.from(
      change(
        parts
          .get(sheet)!
          .toString()
          .replace('</sheetData>', xml + '</sheetData>'),
      ),
    ),
  );
  if (epoch)
    parts.set(
      'xl/workbook.xml',
      Buffer.from(
        parts
          .get('xl/workbook.xml')!
          .toString()
          .replace('<bookViews>', '<workbookPr date1904="1"/><bookViews>'),
      ),
    );
  return storedArchive(parts);
}
function row(n: number, extra = '', name = 'Pump', priority = 'high') {
  return (
    '<row r="' +
    n +
    '">' +
    ['Inspect', name, priority]
      .map((v, i) => '<c r="' + 'ABC'[i] + n + '" t="inlineStr"><is><t>' + v + '</t></is></c>')
      .join('') +
    extra +
    '</row>'
  );
}
it('previews a single work order after Excel adds printer settings', async () => {
  const parts = await unpack(await fixture(row(2)));
  parts.set('xl/printerSettings/printerSettings1.bin', Buffer.from([0xff, 0, 0x80]));
  parts.set(
    'xl/worksheets/_rels/sheet1.xml.rels',
    Buffer.from(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/printerSettings" ' +
        'Target="../printerSettings/printerSettings1.bin"/></Relationships>',
    ),
  );
  const result = await preview(actor, storedArchive(parts));
  expect(result.rows).toMatchObject([{ row: 2, template: 'Pump', version: 1, errors: [] }]);
  expect(result.token).toBeTruthy();
});
it('checks the administrator, origin, file type and bounded request body', async () => {
  const post = (type: string, body: Buffer, source = origin) =>
    POST(
      new Request(origin, {
        method: 'POST',
        headers: { origin: source, 'content-type': type },
        body: new Uint8Array(body),
      }),
      { params: Promise.resolve({ operation: 'preview' }) },
    );
  vi.mocked(evidenceActor).mockResolvedValue(null);
  expect((await GET()).status).toBe(403);
  expect((await post(mime, template)).status).toBe(403);
  vi.mocked(evidenceActor).mockResolvedValue(actor);
  expect((await GET()).status).toBe(200);
  expect((await post(mime, template, 'https://example.org')).status).toBe(403);
  expect((await post('text/plain', template)).status).toBe(415);
  expect((await post(mime, Buffer.alloc(1048577))).status).toBe(413);
  expect((await post(mime, Buffer.alloc(1048576))).status).toBe(400);
  expect((await post(mime, await fixture(row(2)))).status).toBe(200);
});
it('rejects invalid structures and excess records', async () => {
  for (const file of [
    template,
    Buffer.from('bad'),
    await fixture(row(2), (s) => s.replace('Title *', 'Priority *')),
    await fixture(row(2), (s) => s.replace('Title *', 'Unknown')),
    await fixture(row(1002)),
    await fixture(Array.from({ length: 101 }, (_, i) => row(i + 2)).join('')),
  ])
    await expect(parseOrders(file)).rejects.toThrow(WorkbookError);
});
it('keeps original row numbers, blocks invalid values and warns about identical rows', async () => {
  const file = await fixture(
    row(2) +
      row(5) +
      row(6, '<c r="D6"><f>1+1</f><v>2</v></c>') +
      row(8, '<c r="H8"><v>91</v></c>', 'Missing', 'wrong') +
      row(9, '<c r="H9"><v>0</v></c>') +
      row(10, '<c r="G10" t="inlineStr"><is><t>01/02/2027</t></is></c>'),
  );
  const p = await preview(actor, file);
  expect(p.token).toBeNull();
  expect(p.rows.map((r) => r.row)).toEqual([2, 5, 6, 8, 9, 10]);
  expect(p.rows[1]?.warnings).toHaveLength(1);
  for (const r of p.rows.slice(2)) expect(r.errors.length).toBeGreaterThan(0);
  expect(await db.workOrder.count()).toBe(0);
});
it('offers the failed badge status as a filter and spans all columns when empty', async () => {
  const { rows } = await preview(actor, await fixture(row(2) + row(3, '', 'Missing')));
  const choice = vi.spyOn(controls, 'Choice');
  try {
    const html = renderToStaticMarkup(
      createElement(ImportReport, { rows, results: [], zone: 'Asia/Jakarta' }),
    );
    expect(choice.mock.calls[0]?.[0].options).toMatchObject({ Failed: 'Failed' });
    expect(html).toMatch(/class="[^"]*bg-red-50[^"]*"[^>]*>Failed</);
    expect(html).toContain('No issue found');
    const empty = renderToStaticMarkup(
      createElement(ImportReport, { rows: [], results: [], zone: 'Asia/Jakarta' }),
    );
    expect(empty).toMatch(/colspan="5"/i);
  } finally {
    choice.mockRestore();
  }
});
it('shows normalized coordinates, escaped text inputs and past-date warnings', async () => {
  const file = await fixture(
    row(
      7,
      '<c r="G7" t="inlineStr"><is><t>2000-01-01</t></is></c><c r="H7"><v>0</v></c><c r="I7" t="inlineStr"><is><t>106,1234567</t></is></c>',
    ).replace('Inspect', '&lt;b&gt;Inspect&lt;/b&gt;'),
  );
  const p = await preview(actor, file);
  expect(p.rows[0]).toMatchObject({
    row: 7,
    version: 1,
    fields: { title: '<b>Inspect</b>', latitude: '0', longitude: '106.123457', priority: 'HIGH' },
    errors: [],
    warnings: ['Due date has passed.'],
  });
  expect(p.token).toBeTruthy();
  const report = createElement(ImportReport, { rows: p.rows, results: [], zone: 'Asia/Jakarta' });
  const html = renderToStaticMarkup(report);
  expect(html).toContain('&lt;b&gt;Inspect&lt;/b&gt;');
  expect(html).toContain('aria-label="Work order import"');
  expect(html).toContain('Due date has passed.');
  expect(html).toContain('1–1 of 1 work order · Asia/Jakarta');
  expect(html).toMatch(/<button[^>]*aria-label="View work order details"[^>]*>/);
  const headings = [...html.matchAll(/<th\b[^>]*>(.*?)<\/th>/gs)];
  const feedback = headings.findIndex(([, label]) => label === 'Details');
  expect(feedback).toBeGreaterThanOrEqual(0);
  const cells = [...html.matchAll(/<td\b[^>]*>(.*?)<\/td>/gs)];
  expect(cells[feedback]?.[1]).toContain('Due date has passed.');

  // Server rendering omits Radix portals. Render just the content inline to check its fields.
  const content = vi
    .spyOn(popover, 'PopoverContent')
    .mockImplementation(({ children }) => createElement('section', null, children));
  try {
    const details = renderToStaticMarkup(report).match(/<section>(.*?)<\/section>/s)?.[1];
    expect(details).toContain('<dt>Template</dt><dd>Pump v1</dd>');
    expect(details).toContain('<dt>Priority</dt><dd>HIGH</dd>');
    expect(details).toContain('<dt>Latitude</dt><dd>0</dd>');
    expect(details).toContain('<dt>Longitude</dt><dd>106.123457</dd>');
  } finally {
    content.mockRestore();
  }
});
it('accepts calendar dates and rejects time fractions and fictitious Excel dates', async () => {
  const date = (n: number, v: number) => row(n, '<c r="G' + n + '" s="3"><v>' + v + '</v></c>');
  const p = await preview(actor, await fixture(date(2, 25569) + date(3, 60) + date(4, 25569.5)));
  expect(p.rows[0]?.fields.dueDate).toBe('1970-01-01');
  expect(p.rows.slice(1).every((r) => r.errors.length)).toBe(true);
  expect(
    (await parseOrders(await fixture(date(2, 24107), (s) => s, true)))[0]?.fields.dueDate,
  ).toBe('1970-01-01');
});
it('binds confirmation to the administrator, workbook, session and latest version', async () => {
  const file = await fixture(row(2, '', 'Other'));
  const token = (await preview(actor, file)).token!;
  await expect(confirm(actor, token + 'x', file)).rejects.toThrow();
  await expect(confirm({ ...actor, id: crypto.randomUUID() }, token, file)).rejects.toThrow();
  await expect(confirm(actor, token, template)).rejects.toThrow();
  expect((await confirm({ ...actor, version: 1 }, token, file)).ok).toBe(false);
  const other = await db.workOrderTemplate.update({
    where: { publishedNameKey: 'other' },
    data: { isActive: false },
  });
  expect((await confirm(actor, token, file)).ok).toBe(false);
  await db.workOrderTemplate.update({
    where: { id: other.id },
    data: {
      isActive: true,
      versions: { create: { version: 2, name: 'Other', publishedBy: admin, definition } },
    },
  });
  expect((await confirm(actor, token, file)).ok).toBe(false);
  expect(await db.workOrder.count()).toBe(0);
});
it('rejects an expired preview before allocating references', async () => {
  const file = await fixture(row(2));
  const token = (await preview({ ...actor, deadline: Date.now() - 1 }, file)).token!;
  expect(await confirm(actor, token, file)).toMatchObject({
    ok: false,
    message: expect.stringContaining('expired'),
  });
});
it('creates one atomic batch on concurrent replay and reconciles after deletion', async () => {
  const file = await fixture(row(2) + row(4, '', 'Other'));
  const token = (await preview(actor, file)).token!;
  const results = await Promise.all([confirm(actor, token, file), confirm(actor, token, file)]);
  expect(results[0]).toEqual(results[1]);
  expect(await confirm(actor, token)).toEqual(results[0]);
  expect(results[0]).toMatchObject({
    ok: true,
    results: [
      { row: 2, version: 1 },
      { row: 4, version: 2 },
    ],
  });
  if (!results[0]?.ok) throw new Error('Expected committed receipts');
  const html = renderToStaticMarkup(
    createElement(ImportReport, { rows: [], results: results[0].results, zone: 'Asia/Jakarta' }),
  );
  expect(html).toMatch(/<th\b[^>]*>Details<\/th>/);
  expect(html.match(/<td[^>]*>Draft created successfully\.<\/td>/g)).toHaveLength(2);
  const orders = await db.workOrder.findMany({ orderBy: { referenceNumber: 'asc' } });
  expect(orders).toHaveLength(2);
  for (const order of orders)
    expect(order).toMatchObject({
      status: 'DRAFT',
      revision: 0,
      createdBy: admin,
      updatedBy: admin,
      executionStatus: null,
      assignedToId: null,
      reviewerId: null,
      publishedAt: null,
    });
  expect(await db.workOrderHistory.count({ where: { actorId: admin, event: 'CREATED' } })).toBe(2);
  await db.workOrder.delete({ where: { id: orders[0]!.id } });
  expect(await confirm(actor, token, file)).toMatchObject({
    ok: true,
    results: [{ id: null, reference: orders[0]!.referenceNumber }, {}],
  });
  expect(await db.workOrder.count()).toBe(1);
});
it('handles 100 records alongside individual creation with unique references', async () => {
  const file = await fixture(Array.from({ length: 100 }, (_, i) => row(i + 2)).join(''));
  const token = (await preview(actor, file)).token!;
  const before = await db.workOrder.count();
  const [batch, single] = await Promise.all([
    confirm(actor, token, file),
    manageWorkOrder({
      action: 'create',
      creationRequestId: crypto.randomUUID(),
      content: { templateId, templateVersionId, title: 'Single', priority: 'NORMAL' },
    }),
  ]);
  expect(batch.ok).toBe(true);
  expect(single.ok).toBe(true);
  expect(await db.workOrder.count()).toBe(before + 101);
});
it('serializes independent confirmations without mixing references', async () => {
  const file = await fixture(row(2) + row(3));
  const previews = await Promise.all([preview(actor, file), preview(actor, file)]);
  const batches = await Promise.all(previews.map((p) => confirm(actor, p.token!, file)));
  const references = batches.flatMap((b) => (b.ok ? b.results.map((r) => r.reference) : []));
  expect(new Set(references).size).toBe(4);
});
it('binds the action to the original preview and publishes exactly once', async () => {
  const file = await fixture(row(2) + row(3));
  const p = await preview(actor, file);
  await expect(confirm(actor, p.token!, file, 'publish')).rejects.toThrow(
    'Please select a valid import action.',
  );
  await expect(confirm(actor, p.publishToken!, file, 'other')).rejects.toThrow(
    'Please select a valid import action.',
  );
  const first = await confirm(actor, p.publishToken!, file, 'publish');
  if (!first.ok) throw new Error(first.message);
  expect(await confirm(actor, p.publishToken!, file)).toEqual(first);
  expect(await confirm(actor, p.token!, file)).toMatchObject({ ok: false });
  expect(await confirm(actor, p.token!)).toEqual(first);
  const html = renderToStaticMarkup(
    createElement(ImportReport, { rows: [], results: first.results, zone: 'Asia/Jakarta' }),
  );
  expect(html).toContain('2 work orders imported and published.');
  for (const item of first.results) {
    expect(item.action).toBe('publish');
    const order = await db.workOrder.findUniqueOrThrow({ where: { id: item.id! } });
    expect(order).toMatchObject({
      revision: 0,
      status: 'PUBLISHED',
      assignedToId: null,
      reviewerId: null,
      executionStatus: null,
      createdBy: admin,
      firstPublishedAt: order.createdAt,
      publishedAt: order.createdAt,
    });
    const events = await db.workOrderHistory.findMany({
      where: { workOrderId: item.id, actorId: admin },
      orderBy: { event: 'asc' },
    });
    expect(events.map((e) => e.event)).toEqual(['CREATED', 'PUBLISHED']);
  }
});
it('allows only one action to commit for competing confirmations', async () => {
  const file = await fixture(row(2));
  const p = await preview(actor, file);
  const count = await db.workOrder.count();
  const outcomes = await Promise.all([
    confirm(actor, p.token!, file),
    database.onPeer(() => confirm(actor, p.publishToken!, file)),
  ]);
  expect(outcomes.filter((r) => r.ok)).toHaveLength(1);
  expect(await db.workOrder.count()).toBe(count + 1);
  const action = outcomes[0].ok ? 'draft' : 'publish';
  const receipt = await confirm(actor, p.token!);
  expect(receipt).toMatchObject({ ok: true, results: [{ action }] });
  expect(await confirm(actor, p.publishToken!)).toEqual(receipt);
  expect(await confirm(actor, outcomes[0].ok ? p.publishToken! : p.token!, file)).toMatchObject({
    ok: false,
  });
  expect(await db.workOrder.count()).toBe(count + 1);
});
it('rejects invalid, duplicate and oversized publication selections', () => {
  const target = { id: crypto.randomUUID(), revision: 0 };
  for (const orders of [
    [],
    [target, target],
    [target, { ...target, revision: 1 }],
    [{ ...target, id: 'bad' }],
    [{ ...target, revision: -1 }],
    [{ ...target, status: 'DRAFT' }],
    Array.from({ length: 51 }, () => ({ ...target, id: crypto.randomUUID() })),
  ])
    expect(publicationSelection.safeParse({ orders }).success).toBe(false);
});
async function importBatch(size: number, publish = false) {
  const file = await fixture(Array.from({ length: size }, (_, i) => row(i + 2)).join(''));
  const p = await preview(actor, file);
  const result = await confirm(actor, publish ? p.publishToken! : p.token!, file);
  if (!result.ok) throw new Error(result.message);
  expect(result.results).toHaveLength(size);
  return result.results.map((r) => ({ id: r.id!, revision: 0 }));
}
it('publishes 50 eligible drafts atomically and protects against stale selection and replay', async () => {
  const orders = await importBatch(50);
  const ids = orders.map((o) => o.id);
  const stale = orders.map((o, i) => (i === 49 ? { ...o, revision: 1 } : o));
  expect(await publishDrafts({ orders: stale })).toMatchObject({
    ok: false,
    issues: [{ id: ids[49] }],
  });
  expect(await db.workOrder.count({ where: { id: { in: ids }, status: 'DRAFT' } })).toBe(50);
  const start = performance.now();
  expect(await publishDrafts({ orders })).toEqual({ ok: true, count: 50 });
  console.info('Publish 50 drafts ms', Math.round(performance.now() - start));
  expect((await publishDrafts({ orders })).ok).toBe(false);
  expect(
    await db.workOrderHistory.count({
      where: { workOrderId: { in: ids }, actorId: admin, event: 'PUBLISHED', revision: 1 },
    }),
  ).toBe(50);
});
it('handles the largest direct import and checks eligibility only for the directory page', async () => {
  const start = performance.now();
  await importBatch(100, true);
  console.info('Preview and publish 100 ms', Math.round(performance.now() - start));
  await importBatch(50);
  for (const limit of [10, 25, 50]) {
    const before = performance.now();
    const page = await listWorkOrders({ status: 'DRAFT', limit });
    console.info('Directory', limit, 'ms', Math.round(performance.now() - before));
    expect(page.rows).toHaveLength(limit);
    expect(page.rows.every((r) => r.canPublish)).toBe(true);
  }
});
it('rejects overlapping batches and preserves the first publication on republication', async () => {
  const orders = await importBatch(3);
  const results = await Promise.all([
    publishDrafts({ orders: orders.slice(0, 2) }),
    publishDrafts({ orders: orders.slice(1) }),
  ]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  const id = orders[1]!.id;
  const original = await db.workOrder.findUniqueOrThrow({ where: { id } });
  expect(original.status).toBe('PUBLISHED');
  expect((await manageWorkOrder({ action: 'unpublish', id, revision: 1 })).ok).toBe(true);
  expect((await publishDrafts({ orders: [{ id, revision: 2 }] })).ok).toBe(true);
  expect(await db.workOrder.findUnique({ where: { id } })).toMatchObject({
    revision: 3,
    firstPublishedAt: original.firstPublishedAt,
  });
});
it('accepts pre-upgrade tickets only as drafts', async () => {
  const file = await fixture(row(2));
  const p = await preview(actor, file);
  const payload = JSON.parse(Buffer.from(p.token!.split('.')[0]!, 'base64url').toString());
  delete payload.action;
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const token =
    encoded +
    '.' +
    createHmac('sha256', 'a'.repeat(64))
      .update('work-order-import:' + admin + ':' + encoded)
      .digest('base64url');
  await expect(confirm(actor, token, file, 'publish')).rejects.toThrow(
    'Please select a valid import action.',
  );
  const created = await manageWorkOrder({
    action: 'create',
    creationRequestId: crypto.randomUUID(),
    content: { title: 'Inspect', templateId, templateVersionId, priority: 'HIGH' },
  });
  if (!created.ok || !('referenceNumber' in created)) throw new Error('Expected draft');
  await db.workOrderHistory.updateMany({
    where: { workOrderId: created.id, event: 'CREATED' },
    data: { creationRequestId: 'xlsx:' + payload.id + ':2' },
  });
  expect(await confirm(actor, token)).toMatchObject({
    ok: true,
    results: [{ row: 2, action: 'draft', id: created.id }],
  });
});
it('rejects expired and revoked grants, then serializes individual and bulk publication', async () => {
  const orders = await importBatch(2);
  for (const grant of [
    { ...actor, version: 1 },
    { ...actor, deadline: 0 },
  ]) {
    vi.mocked(requireAdministrator).mockResolvedValueOnce(grant);
    expect((await publishDrafts({ orders })).ok).toBe(false);
  }
  const [single, batch] = await Promise.all([
    manageWorkOrder({
      action: 'publish',
      ...orders[0],
      content: { title: 'Inspect', templateId, templateVersionId, priority: 'HIGH' },
    }),
    publishDrafts({ orders }),
  ]);
  expect(single.ok).not.toBe(batch.ok);
  expect(
    await db.workOrderHistory.count({ where: { workOrderId: orders[0]!.id, event: 'PUBLISHED' } }),
  ).toBe(1);
  expect((await db.workOrder.findUniqueOrThrow({ where: { id: orders[1]!.id } })).status).toBe(
    batch.ok ? 'PUBLISHED' : 'DRAFT',
  );
});
it('rejects stale template versions, deactivation and mixed eligibility without partial publication', async () => {
  const orders = await importBatch(2);
  const file = await fixture(row(2));
  const p = await preview(actor, file);
  await db.workOrderTemplate.update({ where: { id: templateId }, data: { isActive: false } });
  expect((await publishDrafts({ orders })).ok).toBe(false);
  await db.workOrderTemplate.update({
    where: { id: templateId },
    data: {
      isActive: true,
      versions: { create: { version: 2, name: 'Pump', definition, publishedBy: admin } },
    },
  });
  expect(await confirm(actor, p.publishToken!, file)).toMatchObject({
    ok: false,
    refreshPreview: true,
  });
  const fresh = await importBatch(1);
  expect((await publishDrafts({ orders: [...fresh, ...orders] })).ok).toBe(false);
  expect((await db.workOrder.findUnique({ where: { id: fresh[0]!.id } }))?.status).toBe('DRAFT');
});
it('rolls back the first publication if the second history write fails', async () => {
  const orders = await importBatch(2);
  const ids = orders.map((o) => o.id);
  // Only this disposable test database has the failure trigger.
  await db.$executeRaw`CREATE TEMP TABLE publication_targets AS SELECT id FROM WorkOrder WHERE id IN (${ids[0]},${ids[1]})`;
  await db.$executeRaw`CREATE TEMP TRIGGER fail_second_publication BEFORE INSERT ON WorkOrderHistory
    WHEN NEW.event='PUBLISHED' AND NEW.workOrderId IN (SELECT id FROM publication_targets)
    AND EXISTS(SELECT 1 FROM WorkOrderHistory WHERE event='PUBLISHED' AND workOrderId IN (SELECT id FROM publication_targets))
    BEGIN SELECT RAISE(ABORT, 'Simulated history failure'); END`;
  expect((await publishDrafts({ orders })).ok).toBe(false);
  expect(
    await db.workOrder.count({ where: { id: { in: ids }, status: 'DRAFT', revision: 0 } }),
  ).toBe(2);
  expect(
    await db.workOrderHistory.count({ where: { workOrderId: { in: ids }, event: 'PUBLISHED' } }),
  ).toBe(0);
});
it('rolls back references, orders and history on monthly exhaustion for both actions', async () => {
  const file = await fixture(row(2) + row(3));
  const p = await preview(actor, file);
  const before = await db.workOrder.count();
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: applicationTimeZone(),
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  const monthKey =
    parts.find((p) => p.type === 'year')!.value + parts.find((p) => p.type === 'month')!.value;
  await db.workOrderSequence.upsert({
    where: { monthKey },
    create: { monthKey, lastNumber: 999998 },
    update: { lastNumber: 999998 },
  });
  const count = await db.workOrderHistory.count();
  for (const token of [p.token!, p.publishToken!]) {
    expect(await confirm(actor, token, file)).toMatchObject({
      ok: false,
      message: expect.stringContaining('monthly work order reference limit'),
    });
    expect(await db.workOrderHistory.count()).toBe(count);
    expect((await db.workOrderSequence.findUnique({ where: { monthKey } }))?.lastNumber).toBe(
      999998,
    );
    expect(await db.workOrder.count()).toBe(before);
  }
});
