import assert from 'node:assert/strict';
import type { PrismaClient } from '@/generated/prisma/client';
import { readTemplateDirectory } from './directory.ts';
import { templateNameKey } from './validation.ts';

export async function checkTemplateDirectory(db: PrismaClient) {
  const { id } = await db.user.create({
    data: {
      email: 'templates@directory.invalid',
      name: 'Template admin',
      role: 'ADMIN',
      passwordHash: 'unused',
    },
  });
  const search = 'directory%_';
  const names = ['Zebra', 'Alpha', '\u00c9clair', 'Beta'].map((name) => search + name);
  const definition = { schemaVersion: 1, fields: [] };
  const baseline = await readTemplateDirectory(db, { status: 'published' });
  const ids: string[] = [];
  for (const [index, name] of names.entries()) {
    const published = index === 1 || index === 2;
    const draftName = index === 1 ? search + 'Zulu' : name;
    const template = await db.workOrderTemplate.create({
      data: {
        createdBy: id,
        updatedBy: id,
        isActive: index !== 3,
        ...(index === 2
          ? {}
          : { draftName, draftNameKey: templateNameKey(draftName), draftDefinition: definition }),
        ...(published
          ? {
              publishedNameKey: templateNameKey(name),
              versions: {
                create: [
                  { name: 'Old ' + index, version: 1, definition, publishedBy: id },
                  { name, version: 2, definition, publishedBy: id },
                ],
              },
            }
          : {}),
      },
    });
    ids.push(template.id);
  }
  const page = await readTemplateDirectory(db, { status: 'published' });
  assert.equal(page.total, baseline.total + 2);
  assert.ok(page.rows.every((row) => row.isActive && row.versions.length === 1));
  const list = async (status: string, sort = 'status') => {
    const result = await readTemplateDirectory(db, { search, status, sort, order: 'asc' });
    assert.equal(result.rows.length, result.total);
    return result.rows.map((row) => row.id);
  };
  assert.deepEqual(await list('all'), ids);
  assert.deepEqual(await list('all', 'name'), [ids[1], ids[3], ids[0], ids[2]]);
  assert.deepEqual(await list('published'), ids.slice(1, 3));
  assert.deepEqual(await list('draft'), ids.slice(0, 2));
  assert.deepEqual(await list('inactive'), [ids[3]]);
  const latest = await readTemplateDirectory(db, { search: search + 'E\u0301clair' });
  assert.equal(latest.total, 1);
  assert.equal(latest.rows[0]?.versions[0]?.version, 2);
  assert.equal(latest.rows[0]?.versions[0]?.name, names[2]);
}
