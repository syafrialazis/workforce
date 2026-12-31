import 'server-only';
import type { AssignmentRole, Prisma } from '@/generated/prisma/client';
import { AssignmentRequestStatus, AssignmentRequestType } from '../../generated/prisma/enums.ts';
import { z } from 'zod';
import { applicationTimeZone } from '../operational-settings.ts';
import { timestampSearch } from '../date.ts';
import { listSchema } from './validation.ts';
import type { requestFilters } from './request-directory.ts';
import { activeAccount } from './write-locks.ts';
const person = { select: { name: true } };
export const personalFilters = listSchema.pick({ page: true, limit: true, search: true }).extend({
  status: z.union([z.literal('all'), z.enum(AssignmentRequestStatus)]).default('all'),
  type: z.enum(AssignmentRequestType).optional(),
});

export function replacementWhere(workOrderId: string, role: AssignmentRole, userId: string) {
  return {
    ...activeAccount,
    role,
    id: { not: userId },
    workOrderAssignmentUser: {
      none: { workOrderId, role: role === 'WORKER' ? 'REVIEWER' : 'WORKER' },
    },
  } satisfies Prisma.UserWhereInput;
}

export async function replacementCandidates(
  tx: Prisma.TransactionClient,
  where: Prisma.UserWhereInput,
  search: string,
  includeEmail: boolean,
) {
  // Match SQLite's ASCII case folding. Fetch workload counts only for the ten selected users.
  const fold = (value: string) => value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  const query = fold(search);
  const candidates = await tx.user.findMany({
    where,
    select: { id: true, name: true, email: includeEmail },
  });
  return candidates
    .filter(
      (user) =>
        fold(user.name).includes(query) || (includeEmail && fold(user.email).includes(query)),
    )
    .sort(
      (a, b) =>
        Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)) || a.id.localeCompare(b.id),
    )
    .slice(0, 10)
    .map(({ id, name }) => ({ id, name }));
}

export async function requestPage(
  tx: Prisma.TransactionClient,
  input:
    z.infer<typeof requestFilters> | (z.infer<typeof personalFilters> & { requestedById: string }),
): Promise<{
  paging: Pick<
    Prisma.WorkOrderAssignmentRequestFindManyArgs,
    'where' | 'orderBy' | 'skip' | 'take'
  >;
  ids?: string[];
  total: number;
  page: number;
}> {
  const { status, type, search, page, limit } = input;
  const personal = 'requestedById' in input;
  // References contain only WO, digits and hyphens. Never pass LIKE metacharacters to contains.
  if (personal && /[^wo0-9-]/i.test(search)) {
    return { paging: { where: { id: { in: [] } } }, total: 0, page: 1 };
  }
  const where: Prisma.WorkOrderAssignmentRequestWhereInput = {
    requestedById: personal ? input.requestedById : undefined,
    role: personal || input.role === 'all' ? undefined : input.role,
    type: type === 'all' ? undefined : type,
    status: status === 'all' ? undefined : status,
    workOrder:
      personal && search ? { referenceNumber: { contains: search.toUpperCase() } } : undefined,
  };
  const order = personal ? 'desc' : input.order;
  const sort = personal ? 'requestedAt' : input.sort;

  // Use only directory metadata for literal search and case-insensitive name sorting.
  if (!personal && (search || sort !== 'requestedAt')) {
    const candidates = await tx.workOrderAssignmentRequest.findMany({
      where,
      select: {
        id: true,
        requestedAt: true,
        role: true,
        type: true,
        status: true,
        requestedBy: person,
        nominatedUser: person,
        workOrder: { select: { title: true, referenceNumber: true } },
      },
    });
    const query = search.toLowerCase();
    const matchesDate = timestampSearch(query, applicationTimeZone());
    const matches = candidates.filter(
      (r) =>
        !query ||
        [
          r.workOrder.title,
          r.workOrder.referenceNumber,
          r.requestedBy.name,
          r.nominatedUser?.name,
          r.role,
          r.type,
          r.status,
        ].some((v) => v?.toLowerCase().includes(query)) ||
        matchesDate(r.requestedAt),
    );
    const value = (r: (typeof matches)[number]) => {
      switch (sort) {
        case 'title':
          return r.workOrder.title.toLowerCase();
        case 'requester':
          return r.requestedBy.name.toLowerCase();
        case 'nominee':
          return r.nominatedUser?.name.toLowerCase();
        case 'requestedAt':
          return r.requestedAt.getTime();
        default:
          return r[sort];
      }
    };
    matches.sort((a, b) => {
      const x = value(a),
        y = value(b);
      if (x === y) return b.id.localeCompare(a.id);
      if (x === undefined) return 1;
      if (y === undefined) return -1;
      return (x < y ? -1 : 1) * (order === 'asc' ? 1 : -1);
    });
    const current = Math.min(page, Math.max(1, Math.ceil(matches.length / limit)));
    const ids = matches.slice((current - 1) * limit, current * limit).map((r) => r.id);
    return { paging: { where: { id: { in: ids } } }, ids, total: matches.length, page: current };
  }
  const total = await tx.workOrderAssignmentRequest.count({ where });
  const current = Math.min(page, Math.max(1, Math.ceil(total / limit)));
  const paging = {
    where,
    orderBy: [{ [sort]: order }, { id: 'desc' }],
    skip: (current - 1) * limit,
    take: limit,
  } satisfies Prisma.WorkOrderAssignmentRequestFindManyArgs;
  return { paging, total, page: current };
}
