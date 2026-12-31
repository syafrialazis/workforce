import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { testDatabase } from '@/lib/test-database';
import { administratorWrite } from '@/lib/auth/administrator-write';
import { requireRole } from '@/lib/auth/authorization';
import { manageTemplate } from './mutations';
import { templateDetails, templateHistory, publishedVersion, listTemplates } from './queries';
import { newField } from './fields';
import { checkTemplateDirectory } from './test-directory';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({
  get db() {
    return database.db;
  },
}));
vi.mock('@/lib/auth/authorization', () => ({
  requireAdministrator: async () => actor,
  requireRole: vi.fn(),
}));
let database: ReturnType<typeof testDatabase>;
let db: PrismaClient;
let actor: { id: string; version: number; deadline: number };
afterEach(() => database.close());
beforeEach(async () => {
  database = testDatabase();
  db = database.db;
  actor = { id: crypto.randomUUID(), version: 0, deadline: Date.now() + 600000 };
  await db.user.create({
    data: {
      id: actor.id,
      email: 'templates@example.org',
      name: 'Admin',
      role: 'ADMIN',
      passwordHash: 'unused',
    },
  });
});
it('preserves template directory behavior across providers', async () => {
  await checkTemplateDirectory(db);
});

const first = { ...newField(), label: 'ID' };
const second = { ...newField(), label: 'Location' };
function form(name: string, fields = [first, second]) {
  return { name, definition: { schemaVersion: 1, fields } };
}
async function create(name: string) {
  const result = await manageTemplate({ action: 'create', content: form(name) });
  if (!result.ok) throw new Error(result.message);
  return result.id;
}

it('rolls back a completed write when the administrator deadline passes before commit', async () => {
  const id = await create('Expiry');
  const result = await administratorWrite(db, actor, false, async (tx) => {
    await tx.workOrderTemplate.update({ where: { id }, data: { revision: { increment: 1 } } });
    actor.deadline = Date.now();
    return true;
  });
  expect(result).toBe(false);
  expect((await db.workOrderTemplate.findUniqueOrThrow({ where: { id } })).revision).toBe(0);
});

it('publishes independent revisions, retains historical content and gates inactive writes', async () => {
  const id = await create('Inspection');
  const publish = (revision: number, content: unknown) =>
    manageTemplate({ action: 'publish', id, revision, content });
  expect((await publish(0, form('Inspection', []))).ok).toBe(false);
  expect(await publish(0, form('Inspection'))).toMatchObject({ version: 1 });
  const original = await db.workOrderTemplateVersion.findFirstOrThrow({
    where: { templateId: id },
  });
  const changed = form('Revised', [
    second,
    { ...first, label: 'Asset' },
    { ...newField(), label: 'Extra' },
  ]);
  expect((await manageTemplate({ action: 'save', id, revision: 1, content: changed })).ok).toBe(
    true,
  );
  expect(await templateDetails(id)).toMatchObject({
    draft: changed,
    published: { version: 1, name: 'Inspection' },
  });
  expect((await publish(1, changed)).ok).toBe(false);
  expect((await listTemplates({ search: 'Draft changes' })).rows).toMatchObject([{ id }]);
  expect(await publish(2, changed)).toMatchObject({ version: 2 });
  expect(await publish(3, form('Revised', [second]))).toMatchObject({ version: 3 });
  expect(await templateDetails(id)).toMatchObject({ draft: null, published: { version: 3 } });
  expect((await manageTemplate({ action: 'deactivate', id, revision: 4 })).ok).toBe(true);
  expect((await publish(5, changed)).ok).toBe(false);
  expect((await templateHistory(id)).map((row) => row.version)).toEqual([3, 2, 1]);
  expect(await publishedVersion(original.id)).toMatchObject(form('Inspection'));
  expect(await db.workOrderTemplateVersion.findUnique({ where: { id: original.id } })).toEqual(
    original,
  );
  expect((await listTemplates({ status: 'inactive', search: 'REVISED' })).total).toBe(1);
  expect((await listTemplates({ search: 'Published v3' })).rows).toMatchObject([{ id }]);
  expect((await listTemplates({ search: 'Inactive' })).rows).toMatchObject([{ id }]);
  expect((await listTemplates({ search: 'Published v1' })).total).toBe(0);
  expect(requireRole).toHaveBeenCalledWith(['ADMIN']);
  expect((await manageTemplate({ action: 'activate', id, revision: 5 })).ok).toBe(true);
});

it('reserves both names during edits and releases discarded or superseded names', async () => {
  const id = await create('Café');
  const taken = async (name: string) =>
    expect(await manageTemplate({ action: 'create', content: form(name) })).toMatchObject({
      ok: false,
      message: 'Template name is already in use.',
    });
  await taken(' CAFE\u0301 ');
  await manageTemplate({ action: 'publish', id, revision: 0, content: form('Café') });
  await manageTemplate({ action: 'save', id, revision: 1, content: form('Pending') });
  await taken('Café');
  await taken('pending');
  expect((await manageTemplate({ action: 'discard', id, revision: 1 })).ok).toBe(false);
  expect((await manageTemplate({ action: 'discard', id, revision: 2 })).ok).toBe(true);
  expect(await templateDetails(id)).toMatchObject({ draft: null, published: { name: 'Café' } });
  const pending = await create('Pending');
  expect(
    (await manageTemplate({ action: 'publish', id, revision: 3, content: form('Pending') })).ok,
  ).toBe(false);
  expect(await manageTemplate({ action: 'discard', id: pending, revision: 0 })).toMatchObject({
    deleted: true,
  });
  expect(await templateDetails(pending)).toBeNull();
  expect(
    (await manageTemplate({ action: 'publish', id, revision: 3, content: form('Pending') })).ok,
  ).toBe(true);
  await create('Café');
});

it('allows one publication from competing editors and rejects reused IDs with different types', async () => {
  const id = await create('Race');
  const publish = () =>
    manageTemplate({ action: 'publish', id, revision: 0, content: form('Race') });
  const results = await Promise.all([publish(), database.onPeer(publish)]);
  expect(results.filter((result) => result.ok)).toHaveLength(1);
  expect(await templateHistory(id)).toHaveLength(1);
  expect(
    (
      await manageTemplate({
        action: 'save',
        id,
        revision: 1,
        content: form('Race', [{ ...first, type: 'textarea' }]),
      })
    ).ok,
  ).toBe(false);
});

it('reserves a normalized name once across competing draft and publication writes', async () => {
  const draftId = await create('Original draft');
  const publishId = await create('Original publication');
  const [saved, published] = await Promise.all([
    manageTemplate({ action: 'save', id: draftId, revision: 0, content: form('Shared name') }),
    database.onPeer(() =>
      manageTemplate({
        action: 'publish',
        id: publishId,
        revision: 0,
        content: form('SHARED NAME'),
      }),
    ),
  ]);
  expect(saved.ok).toBe(!published.ok);
  expect((await templateDetails(draftId))?.draft?.name).toBe(
    saved.ok ? 'Shared name' : 'Original draft',
  );
  expect(await templateHistory(publishId)).toHaveLength(published.ok ? 1 : 0);
  expect(
    await db.workOrderTemplate.count({
      where: { OR: [{ draftNameKey: 'shared name' }, { publishedNameKey: 'shared name' }] },
    }),
  ).toBe(1);
});

it('leaves the draft intact when SQLite stays busy and allows publication after release', async () => {
  const id = await create('Busy');
  const publish = () =>
    manageTemplate({ action: 'publish', id, revision: 0, content: form('Busy') });
  const writer = new DatabaseSync(database.file);
  try {
    writer.exec('BEGIN IMMEDIATE');
    expect(await publish()).toMatchObject({ ok: false });
  } finally {
    writer.close();
  }
  expect(await templateHistory(id)).toEqual([]);
  expect(await templateDetails(id)).toMatchObject({ revision: 0, draft: { name: 'Busy' } });
  expect(await publish()).toMatchObject({ ok: true, version: 1 });
});

it('protects snapshots from update, deletion and replacement in SQLite', async () => {
  const id = await create('Immutable');
  await manageTemplate({ action: 'publish', id, revision: 0, content: form('Immutable') });
  const row = await db.workOrderTemplateVersion.findFirstOrThrow({ where: { templateId: id } });
  await expect(
    db.workOrderTemplateVersion.update({ where: { id: row.id }, data: { name: 'Changed' } }),
  ).rejects.toThrow();
  await expect(db.workOrderTemplateVersion.delete({ where: { id: row.id } })).rejects.toThrow();
  await expect(
    db.$executeRaw`INSERT OR REPLACE INTO WorkOrderTemplateVersion SELECT * FROM WorkOrderTemplateVersion WHERE id = ${row.id}`,
  ).rejects.toThrow();
  expect(await db.workOrderTemplateVersion.findUnique({ where: { id: row.id } })).toEqual(row);
});

it('enforces cross-column name reservations and revision bounds in SQLite', async () => {
  const id = await create('Reserved');
  await manageTemplate({ action: 'publish', id, revision: 0, content: form('Reserved') });
  const other = await create('Other');
  await expect(
    db.workOrderTemplate.update({
      where: { id: other },
      data: { draftName: 'Reserved', draftNameKey: 'reserved' },
    }),
  ).rejects.toThrow();
  await expect(
    db.workOrderTemplate.update({
      where: { id: other },
      data: { revision: -1 },
    }),
  ).rejects.toThrow();
  expect((await templateDetails(other))?.draft?.name).toBe('Other');
});

it('rolls back the draft and revision when the snapshot insert fails', async () => {
  const id = await create('Rollback');
  const before = await templateDetails(id);
  await db.$executeRaw`CREATE TRIGGER fail_publish BEFORE INSERT ON WorkOrderTemplateVersion WHEN NEW.name = 'Rollback' BEGIN SELECT RAISE(ABORT,'test failure'); END`;
  await expect(
    manageTemplate({ action: 'publish', id, revision: 0, content: form('Rollback') }),
  ).rejects.toThrow();
  expect(await templateDetails(id)).toEqual(before);
});

it('rejects invalid stored definitions and forged metadata', async () => {
  const id = await create('Malformed');
  await db.workOrderTemplate.update({
    where: { id },
    data: { draftDefinition: { schemaVersion: 20 } },
  });
  await expect(templateDetails(id)).rejects.toThrow('Invalid stored template definition');
  expect(
    (await manageTemplate({ action: 'discard', id, revision: 0, updatedBy: actor.id })).ok,
  ).toBe(false);
});

it('counts each template once and returns only the latest version across overlapping filters', async () => {
  const updatedAt = new Date('2026-01-01T00:00:00Z');
  for (const [id, draft, published] of [
    ['d', 'Bravo', null],
    ['c', 'Zulu', 'Alpha'],
    ['b', null, 'Charlie'],
    ['a', 'Echo', 'Delta'],
  ] as const) {
    await db.workOrderTemplate.create({
      data: {
        id,
        updatedAt,
        createdBy: actor.id,
        updatedBy: actor.id,
        isActive: id !== 'a',
        ...(draft && {
          draftName: draft,
          draftNameKey: draft.toLowerCase(),
          draftDefinition: form(draft).definition,
        }),
        ...(published && {
          publishedNameKey: published.toLowerCase(),
          versions: {
            create: ['Old ' + published, published].map((name, i) => ({
              ...form(name),
              version: i + 1,
              publishedBy: actor.id,
            })),
          },
        }),
      },
    });
  }
  for (const [status, expected] of [
    ['all', ['d', 'c', 'b', 'a']],
    ['draft', ['d', 'c']],
    ['published', ['c', 'b']],
    ['inactive', ['a']],
  ] as const) {
    const result = await listTemplates({ status, sort: 'status', order: 'asc' });
    expect(result.total).toBe(expected.length);
    expect(result.rows.map((row) => row.id)).toEqual(expected);
    expect(await listTemplates({ status, page: 2 })).toEqual({ total: expected.length, rows: [] });
  }
  const byName = await listTemplates({ sort: 'name', order: 'asc' });
  expect(byName.rows.map((row) => row.id)).toEqual(['c', 'd', 'b', 'a']);
  expect(byName.rows[0]?.versions).toMatchObject([{ name: 'Alpha', version: 2 }]);
  expect(byName.rows[1]?.versions).toEqual([]);
  expect((await listTemplates()).rows.map((row) => row.id)).toEqual(['a', 'b', 'c', 'd']);
  expect(await listTemplates({ search: 'Old' })).toEqual({ total: 0, rows: [] });
  expect(await listTemplates({ status: 'published', search: 'Draft changes' })).toMatchObject({
    total: 1,
    rows: [{ id: 'c' }],
  });
});

it('pages the template directory using only the supported page sizes', async () => {
  for (let i = 0; i < 11; i++) await create('Pagination ' + i);
  const search = 'Pagination';
  expect(await listTemplates({ status: 'draft', page: 2 })).toMatchObject({
    total: 11,
    rows: [{ versions: [] }],
  });
  expect(await listTemplates({ status: 'published' })).toEqual({ total: 0, rows: [] });
  const first = await listTemplates({ search, limit: 10 });
  const second = await listTemplates({ search, limit: 10, page: 2 });
  expect(first.rows).toHaveLength(10);
  expect(second.rows).toHaveLength(1);
  expect(new Set([...first.rows, ...second.rows].map((row) => row.id)).size).toBe(11);
  for (const limit of [25, 50])
    expect((await listTemplates({ search, limit })).rows).toHaveLength(11);
  await expect(listTemplates({ limit: 100 })).rejects.toThrow();
  await expect(listTemplates({ sort: 'draftDefinition' })).rejects.toThrow();
  const asc = await listTemplates({ search, sort: 'name', order: 'asc', limit: 25 });
  const desc = await listTemplates({ search, sort: 'name', order: 'desc', limit: 25 });
  expect(asc.rows[0]?.draftName).toBe('Pagination 0');
  expect(desc.rows).toEqual([...asc.rows].reverse());
});

it('preserves legacy file settings and field identity when enabling camera capture', async () => {
  const name = 'Photo evidence';
  const id = await create(name);
  const photo = { ...newField('file'), label: 'Site photo' };
  const original = form(name, [photo]);
  expect(
    await manageTemplate({ action: 'publish', id, revision: 0, content: original }),
  ).toMatchObject({ version: 1 });
  const [v1] = await templateHistory(id);
  const updated = { ...photo, allowedTypes: ['jpeg', 'heic'] as const, allowCameraCapture: true };
  const content = { ...original, definition: { schemaVersion: 1, fields: [updated] } };
  expect(await manageTemplate({ action: 'save', id, revision: 1, content })).toMatchObject({
    ok: true,
  });
  expect((await templateDetails(id))?.draft?.definition).toEqual(content.definition);
  expect(await manageTemplate({ action: 'publish', id, revision: 2, content })).toMatchObject({
    version: 2,
  });
  expect((await templateDetails(id))?.published?.definition).toEqual(content.definition);
  expect((await publishedVersion(v1!.id))?.definition).toEqual(original.definition);
});

it('searches across more than 1,000 templates and pages combined status labels', async () => {
  const search = 'Directory volume';
  await db.workOrderTemplate.createMany({
    data: Array.from({ length: 1001 }, (_, index) => ({
      draftName: search + ' ' + index,
      draftNameKey: search.toLowerCase() + ' ' + index,
      draftDefinition: form(search).definition,
      createdBy: actor.id,
      updatedBy: actor.id,
      isActive: index !== 1000,
    })),
  });
  const last = await listTemplates({ search, sort: 'status', order: 'asc', page: 101 });
  expect(last).toMatchObject({
    total: 1001,
    rows: [{ draftName: search + ' 1000', isActive: false, versions: [] }],
  });
  expect((await listTemplates({ search, sort: 'status', order: 'desc' })).rows[0]).toEqual(
    last.rows[0],
  );
});

it('denies expired, revoked, demoted and inactive actors and preserves session revocation', async () => {
  const id = await create('Protected');
  const attempt = () => manageTemplate({ action: 'discard', id, revision: 0 });
  actor.deadline = 0;
  expect((await attempt()).ok).toBe(false);
  actor.deadline = Date.now() + 60000;
  actor.version = 1;
  expect((await attempt()).ok).toBe(false);
  for (const role of ['WORKER', 'REVIEWER', 'ADMIN'] as const) {
    const user = await db.user.update({
      where: { id: actor.id },
      data: { role, isActive: role !== 'ADMIN' },
    });
    const current = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(current.sessionVersion).toBeGreaterThan(0);
    actor.version = current.sessionVersion;
    expect((await attempt()).ok).toBe(false);
  }
  expect(await db.workOrderTemplate.findUnique({ where: { id } })).toMatchObject({ revision: 0 });
  await expect(
    db.$executeRaw`UPDATE User SET role='INVALID' WHERE id=${actor.id}`,
  ).rejects.toThrow();
});
