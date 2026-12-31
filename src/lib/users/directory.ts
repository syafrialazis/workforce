import 'server-only';
import { Prisma, type PrismaClient, type User } from '../../generated/prisma/client.ts';
import { asciiNoCase, readSnapshot } from '../directory-read.ts';
import {
  activeWork,
  activeReviews,
  recommendedWorkload,
  recommendedReviewWorkload,
} from '../work-orders/workload.ts';
import { applicationTimeZone } from '../operational-settings.ts';
import { timestampSearch } from '../date.ts';
import { type Filters, roleLabels, workloadLabels } from './validation.ts';
import { reissueRevision, revisionOf } from './issuance.ts';

export type UserRow = Pick<User, 'id' | 'name' | 'email' | 'role' | 'isActive' | 'lastLoginAt'>;
const directorySelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  isActive: true,
  lastLoginAt: true,
  updatedAt: true,
  mustChangePassword: true,
  temporaryPasswordExpiresAt: true,
  activationExpiresAt: true,
} satisfies Prisma.UserSelect;
type RecordWithState = Prisma.UserGetPayload<{ select: typeof directorySelect }>;

export function readUserDirectory(db: PrismaClient, actorId: string, filters: Filters) {
  const { role, status, search, sort, order, page, limit } = filters;
  const where = {
    ...(role !== 'all' && { role }),
    ...(status !== 'all' && { isActive: status === 'active' }),
  } satisfies Prisma.UserWhereInput;
  return readSnapshot(db, async (tx) => {
    const recommended = recommendedWorkload();
    const query = search.toLowerCase();
    const matchesDate = timestampSearch(query, applicationTimeZone());
    const now = Date.now();
    // Search includes visible workloads and setup labels, so page only after matching.
    const count = search ? null : await tx.user.count({ where });
    const pageNumber = Math.min(page, Math.max(1, Math.ceil((count ?? 0) / limit)));
    const skip = (pageNumber - 1) * limit;
    let records: RecordWithState[];
    const postgres = process.env.DATABASE_PROVIDER === 'postgresql';
    if (sort === 'name' || (postgres && (sort === 'email' || sort === 'role'))) {
      // PostgreSQL orders enum values by declaration. Match SQLite's text order.
      const column = {
        name: asciiNoCase(Prisma.sql`name`),
        email: Prisma.sql`email COLLATE "C"`,
        role: Prisma.sql`CAST(role AS TEXT) COLLATE "C"`,
      }[sort];
      const conditions: Prisma.Sql[] = [];
      if (where.role) conditions.push(Prisma.sql`CAST(role AS TEXT) = ${where.role}`);
      if (where.isActive !== undefined) conditions.push(Prisma.sql`"isActive" = ${where.isActive}`);
      const direction = order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
      records = await tx.$queryRaw<RecordWithState[]>`
        SELECT id, name, email, role, "isActive", "lastLoginAt", "updatedAt",
               "mustChangePassword", "temporaryPasswordExpiresAt", "activationExpiresAt"
        FROM "User"
        ${conditions.length ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}` : Prisma.empty}
        ORDER BY ${column} ${direction}, id ASC
        ${search ? Prisma.empty : Prisma.sql`LIMIT ${limit} OFFSET ${skip}`}`;
    } else {
      records = await tx.user.findMany({
        where,
        select: directorySelect,
        orderBy: [
          sort === 'lastLoginAt'
            ? { lastLoginAt: { sort: order, nulls: 'last' } }
            : { [sort]: order },
          { id: 'asc' },
        ],
        ...(!search && { skip, take: limit }),
      });
    }
    const workers = records.filter((user) => user.role === 'WORKER').map((user) => user.id);
    const counts = workers.length
      ? await tx.workOrder.groupBy({
          by: ['assignedToId'],
          where: { ...activeWork, assignedToId: search ? { not: null } : { in: workers } },
          _count: true,
        })
      : [];
    const active = new Map(counts.map((group) => [group.assignedToId, group._count]));
    const reviewers = records.filter((user) => user.role === 'REVIEWER').map((user) => user.id);
    const reviewCounts = reviewers.length
      ? await tx.workOrder.groupBy({
          by: ['reviewerId'],
          where: { ...activeReviews, reviewerId: search ? { not: null } : { in: reviewers } },
          _count: true,
        })
      : [];
    const reviews = new Map(reviewCounts.map((group) => [group.reviewerId, group._count]));
    const reviewRecommended = reviewers.length ? recommendedReviewWorkload() : null;
    function countFor(user: UserRow) {
      return user.role === 'WORKER'
        ? active.get(user.id)
        : user.role === 'REVIEWER'
          ? reviews.get(user.id)
          : undefined;
    }
    function advisory(user: RecordWithState) {
      if (!reissueRevision(user, actorId)) return '';
      if (user.activationExpiresAt)
        return user.activationExpiresAt.getTime() <= now
          ? 'Invitation expired'
          : 'Activation pending';
      return user.temporaryPasswordExpiresAt && user.temporaryPasswordExpiresAt.getTime() <= now
        ? 'Password expired'
        : 'Setup required';
    }
    const matches = !search
      ? records
      : records.filter((user) => {
          const state = user.isActive ? 'active' : 'inactive';
          const exactStatus = query === 'active' || query === 'inactive';
          if (exactStatus ? state === query : state.includes(query)) return true;
          const values = [user.name, user.email, roleLabels[user.role], advisory(user)];
          if (user.role !== 'ADMIN') {
            const n = countFor(user) ?? 0;
            if (!exactStatus) values.push(workloadLabels[user.role] + ': ' + n);
            if (n > (user.role === 'WORKER' ? recommended : reviewRecommended!))
              values.push('High Workload');
          }
          return (
            values.some((value) => value.toLowerCase().includes(query)) ||
            (user.lastLoginAt ? matchesDate(user.lastLoginAt) : 'no login recorded'.includes(query))
          );
        });
    const total = count ?? matches.length;
    const pages = Math.max(1, Math.ceil(total / limit));
    const current = Math.min(pages, page);
    const pageRows = search ? matches.slice((current - 1) * limit, current * limit) : matches;
    const workload: Record<string, number> = {};
    const setup: Record<string, string> = {};
    const eligible: Record<string, string> = {};
    const revisions: Record<string, string> = {};
    const rows = pageRows.map((user) => {
      const n = countFor(user);
      if (n !== undefined) workload[user.id] = n;
      revisions[user.id] = revisionOf(user);
      const revision = reissueRevision(user, actorId);
      if (revision) {
        eligible[user.id] = revision;
        setup[user.id] = advisory(user);
      }
      const { id, name, email, role, isActive, lastLoginAt } = user;
      return { id, name, email, role, isActive, lastLoginAt };
    });
    return {
      rows,
      workload,
      recommended,
      reviewRecommended,
      setup,
      revisions,
      actorId,
      eligible,
      total,
      pages,
      page: current,
    };
  });
}
