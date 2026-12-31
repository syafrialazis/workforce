import 'server-only';
import { z } from 'zod';
import { applicationTimeZone } from '../operational-settings.ts';
import { timestampSearch } from '../date.ts';
import {
  Prisma,
  type PrismaClient,
  type WorkOrderTemplate,
} from '../../generated/prisma/client.ts';
import { readSnapshot } from '../directory-read.ts';
import { templateNameKey } from './validation.ts';

// Keep each Prisma count filter beside its SQL page predicate. A published
// template with draft changes belongs to both active filters.
const directoryFilters = {
  all: { where: {}, sql: Prisma.empty },
  inactive: { where: { isActive: false }, sql: Prisma.sql`WHERE t."isActive"=FALSE` },
  published: {
    where: { isActive: true, publishedNameKey: { not: null } },
    sql: Prisma.sql`WHERE t."isActive"=TRUE AND t."publishedNameKey" IS NOT NULL`,
  },
  draft: {
    where: { isActive: true, draftNameKey: { not: null } },
    sql: Prisma.sql`WHERE t."isActive"=TRUE AND t."draftNameKey" IS NOT NULL`,
  },
} satisfies Record<string, { where: Prisma.WorkOrderTemplateWhereInput; sql: Prisma.Sql }>;

export async function readTemplateDirectory(db: PrismaClient, input: unknown) {
  const { page, search, status, limit, sort, order } = z
    .strictObject({
      sort: z.enum(['name', 'status', 'updatedAt']).default('updatedAt'),
      order: z.enum(['asc', 'desc']).default('desc'),
      page: z.int().min(1).max(1000000).default(1),
      limit: z.literal([10, 25, 50]).default(10),
      search: z.string().trim().max(120).default(''),
      status: z.enum(['all', 'inactive', 'published', 'draft']).default('all'),
    })
    .parse(input);
  const { where, sql } = directoryFilters[status];
  const name = Prisma.sql`coalesce(t."publishedNameKey",t."draftNameKey")`;
  const column = {
    updatedAt: Prisma.sql`t."updatedAt"`,
    name: process.env.DATABASE_PROVIDER === 'postgresql' ? Prisma.sql`${name} COLLATE "C"` : name,
    status: Prisma.sql`CASE WHEN t."isActive"=FALSE THEN 3 WHEN t."publishedNameKey" IS NULL THEN 0
      WHEN t."draftNameKey" IS NOT NULL THEN 1 ELSE 2 END`,
  }[sort];
  const direction = order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  type Entry = Pick<
    WorkOrderTemplate,
    'id' | 'revision' | 'isActive' | 'updatedAt' | 'draftName'
  > & { versionId: string | null; publishedName: string | null; version: number | null };
  // Prisma 7.10.1 on SQLite fetches all versions for a page even with nested take: 1.
  // The indexed lookup also avoids binding one ID per template during search.
  const select = Prisma.sql`
    SELECT t.id,t.revision,t."isActive",t."updatedAt",t."draftName",
           v.id AS "versionId",v.name AS "publishedName",v.version
    FROM "WorkOrderTemplate" t LEFT JOIN "WorkOrderTemplateVersion" v
      ON v.id=(SELECT id FROM "WorkOrderTemplateVersion" WHERE "templateId"=t.id ORDER BY version DESC LIMIT 1)
    ${sql} ORDER BY ${column} ${direction} NULLS LAST, t.id ASC`;
  const offset = (page - 1) * limit;
  function toRow({ versionId, publishedName, version, ...row }: Entry) {
    return {
      ...row,
      versions:
        versionId && publishedName && version !== null
          ? [{ id: versionId, name: publishedName, version }]
          : [],
    };
  }
  if (!search) {
    return readSnapshot(db, async (tx) => {
      const total = await tx.workOrderTemplate.count({ where });
      const rows = await tx.$queryRaw<Entry[]>`${select} LIMIT ${limit} OFFSET ${offset}`;
      return { total, rows: rows.map(toRow) };
    });
  }
  const records = await db.$queryRaw<Entry[]>(select);
  const query = templateNameKey(search);
  const matchesDate = timestampSearch(query, applicationTimeZone());
  const matches = records.filter((row) => {
    const labels = [
      row.draftName,
      row.publishedName,
      !row.isActive && query !== 'active' ? 'Inactive' : null,
      row.version !== null ? 'Published v' + row.version : null,
      row.draftName && (row.versionId ? 'Draft changes' : 'Draft'),
    ];
    return (
      labels.some((value) => value && templateNameKey(value).includes(query)) ||
      matchesDate(row.updatedAt)
    );
  });
  return { total: matches.length, rows: matches.slice(offset, offset + limit).map(toRow) };
}
