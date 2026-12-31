import 'server-only';
import { z } from 'zod';
import { Prisma } from '@/generated/prisma/client';
import { requireAdministrator } from '@/lib/auth/authorization';
import { db } from '@/lib/db';
import { isWriteConflict } from '@/lib/write-transaction';
import { administratorWrite } from '@/lib/auth/administrator-write';
import { readContent } from './queries';
import { draftSchema, publishSchema, templateNameKey } from './validation';

const reference = { id: z.uuid(), revision: z.int().nonnegative() };
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create'), content: draftSchema }),
  z.strictObject({ ...reference, action: z.literal('save'), content: draftSchema }),
  z.strictObject({ ...reference, action: z.literal('publish'), content: publishSchema }),
  z.strictObject({ ...reference, action: z.enum(['discard', 'activate', 'deactivate']) }),
]);

const conflict = {
  ok: false,
  message: 'Template changed or unavailable. Review the latest details.',
} as const;
const duplicate = { ok: false, message: 'Template name is already in use.' } as const;

export async function manageTemplate(input: unknown) {
  const actor = await requireAdministrator();
  const parsed = command.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      message: 'Check the template details.',
      issues: parsed.error.issues.map(({ path, message }) => ({ path, message })),
    } as const;
  const data = parsed.data;
  const content = 'content' in data ? data.content : null;
  const key = content ? templateNameKey(content.name) : null;
  const draft = {
    draftNameKey: key,
    draftName: content?.name ?? null,
    draftDescription: content?.description ?? null,
    draftDefinition: content?.definition ?? Prisma.DbNull,
  };
  const select = { id: true, revision: true };
  try {
    return await administratorWrite(db, actor, conflict, async (tx) => {
      if (
        key &&
        (await tx.workOrderTemplate.findFirst({
          where: {
            id: data.action === 'create' ? undefined : { not: data.id },
            OR: [{ draftNameKey: key }, { publishedNameKey: key }],
          },
          select: { id: true },
        }))
      )
        return duplicate;
      if (data.action === 'create') {
        if (Date.now() >= actor.deadline) return conflict;
        const row = await tx.workOrderTemplate.create({
          data: { ...draft, createdBy: actor.id, updatedBy: actor.id },
          select,
        });
        return { ok: true, ...row } as const;
      }
      const { id, revision, action } = data;
      const where = { id, revision, isActive: action !== 'activate' };
      const current = await tx.workOrderTemplate.findFirst({
        where,
        include: { versions: { take: 1, orderBy: { version: 'desc' } } },
      });
      if (!current || Date.now() >= actor.deadline) return conflict;
      const latest = current.versions[0];
      if (action === 'discard') {
        if (current.draftName === null) return conflict;
        if (!latest) {
          const deleted = await tx.workOrderTemplate.deleteMany({
            where: { ...where, versions: { none: {} } },
          });
          return deleted.count === 1 ? ({ ok: true, id, deleted: true } as const) : conflict;
        }
      }
      if (content) {
        const prior = [];
        if (latest) prior.push(...readContent(latest, true).definition.fields);
        if (current.draftName !== null) {
          const saved = readContent(
            {
              name: current.draftName,
              description: current.draftDescription,
              definition: current.draftDefinition,
            },
            false,
          );
          prior.push(...saved.definition.fields);
        }
        const types = new Map(prior.map((field) => [field.id, field.type]));
        if (
          content.definition.fields.some(
            (field) => types.has(field.id) && types.get(field.id) !== field.type,
          )
        )
          return { ok: false, message: 'A changed field type requires a new field ID.' } as const;
      }
      if (Date.now() >= actor.deadline) return conflict;
      const changes =
        action === 'publish'
          ? {
              publishedNameKey: key,
              draftName: null,
              draftNameKey: null,
              draftDefinition: Prisma.DbNull,
              draftDescription: null,
            }
          : action === 'save' || action === 'discard'
            ? draft
            : { isActive: action === 'activate' };
      const changed = await tx.workOrderTemplate.updateMany({
        where,
        data: { ...changes, revision: { increment: 1 }, updatedBy: actor.id },
      });
      if (changed.count !== 1) return conflict;
      if (data.action === 'publish') {
        const version = (latest?.version ?? 0) + 1;
        await tx.workOrderTemplateVersion.create({
          data: { ...data.content, templateId: id, version, publishedBy: actor.id },
        });
        return { ok: true, id, revision: revision + 1, version } as const;
      }
      return { ok: true, id, revision: revision + 1 } as const;
    });
  } catch (error) {
    if (
      isWriteConflict(error) ||
      (error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2002', 'P1008', 'P2028'].includes(error.code))
    )
      return conflict;
    throw error;
  }
}
