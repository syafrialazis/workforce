import 'server-only';
import { z } from 'zod';
import { requireRole } from '@/lib/auth/authorization';
import { readTemplateDirectory } from './directory';
import { db } from '@/lib/db';
import { draftSchema, publishSchema } from './validation';

export function readContent(
  row: { name: string; description: string | null; definition: unknown },
  published: boolean,
) {
  const parsed = (published ? publishSchema : draftSchema).safeParse({
    name: row.name,
    description: row.description ?? undefined,
    definition: row.definition,
  });
  if (!parsed.success) throw new Error('Invalid stored template definition');
  return parsed.data;
}

export async function listTemplates(input: unknown = {}) {
  await requireRole(['ADMIN']);
  return readTemplateDirectory(db, input);
}

export async function templateDetails(id: unknown) {
  await requireRole(['ADMIN']);
  const row = await db.workOrderTemplate.findUnique({
    where: { id: z.uuid().parse(id) },
    include: { versions: { take: 1, orderBy: { version: 'desc' } } },
  });
  if (!row) return null;
  const latest = row.versions[0];
  return {
    id: row.id,
    revision: row.revision,
    isActive: row.isActive,
    draft:
      row.draftName === null
        ? null
        : readContent(
            {
              name: row.draftName,
              description: row.draftDescription,
              definition: row.draftDefinition,
            },
            false,
          ),
    published: latest
      ? { id: latest.id, version: latest.version, ...readContent(latest, true) }
      : null,
  };
}

export async function templateHistory(id: unknown) {
  await requireRole(['ADMIN']);
  return db.workOrderTemplateVersion.findMany({
    where: { templateId: z.uuid().parse(id) },
    orderBy: { version: 'desc' },
    select: {
      id: true,
      name: true,
      version: true,
      publishedAt: true,
      publisher: { select: { id: true, name: true } },
    },
  });
}

export async function publishedVersion(id: unknown) {
  await requireRole(['ADMIN']);
  const row = await db.workOrderTemplateVersion.findUnique({ where: { id: z.uuid().parse(id) } });
  return row ? { ...row, ...readContent(row, true) } : null;
}
