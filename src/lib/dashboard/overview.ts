import 'server-only';
import { Prisma, type PrismaClient, type WorkOrder } from '../../generated/prisma/client.ts';
import { readSnapshot } from '../directory-read.ts';

import {
  activeReviews,
  recommendedWorkload,
  recommendedReviewWorkload,
} from '../work-orders/workload.ts';
import { workerExecution, availableSince, operationalScopes } from '../work-orders/operational.ts';

type Preview = Pick<
  WorkOrder,
  'id' | 'title' | 'referenceNumber' | 'priority' | 'executionStatus' | 'assignedToId' | 'dueDate'
>;
type CapacityRow = {
  below: bigint;
  atLimit: bigint;
  above: bigint;
  inactive: bigint;
  id: string | null;
  name: string | null;
  active: bigint | null;
};

// Keep the join equivalent to activeWork and activeReviews. Include zero-load users.
async function capacity(tx: Prisma.TransactionClient, role: 'WORKER' | 'REVIEWER') {
  const recommended = role === 'WORKER' ? recommendedWorkload() : recommendedReviewWorkload();
  const owner =
    role === 'WORKER'
      ? Prisma.sql`w."assignedToId"=u.id AND ${workerExecution}`
      : Prisma.sql`w."reviewerId"=u.id AND CAST(w."executionStatus" AS TEXT)=${activeReviews.executionStatus}`;
  const nameOrder =
    process.env.DATABASE_PROVIDER === 'postgresql'
      ? Prisma.sql`loads.name COLLATE "C"`
      : Prisma.sql`loads.name`;
  const rows = await tx.$queryRaw<CapacityRow[]>`
 WITH loads AS (
 SELECT u.id,u.name,COUNT(w.id) AS active FROM "User" u
 LEFT JOIN "WorkOrder" w ON ${owner} AND w.status='PUBLISHED' AND w."cancelledAt" IS NULL
 WHERE CAST(u.role AS TEXT)=${role} AND u."isActive"=TRUE GROUP BY u.id,u.name
 ), totals AS (
 SELECT COUNT(CASE WHEN active<${recommended} THEN 1 END) AS below,
 COUNT(CASE WHEN active=${recommended} THEN 1 END) AS "atLimit",
 COUNT(CASE WHEN active>${recommended} THEN 1 END) AS above,
 (SELECT COUNT(*) FROM "User" u WHERE CAST(u.role AS TEXT)=${role} AND u."isActive"=FALSE AND EXISTS(
 SELECT 1 FROM "WorkOrderAssignment" a WHERE a."userId"=u.id AND CAST(a.role AS TEXT)=${role} AND a."endedAt" IS NULL)) AS inactive
 FROM loads)
 SELECT totals.*,loads.* FROM totals LEFT JOIN loads ON active>=${recommended}
 ORDER BY active DESC,${nameOrder},loads.id LIMIT 5`;
  const totals = rows[0]!;
  return {
    role,
    recommended,
    below: Number(totals.below),
    atLimit: Number(totals.atLimit),
    above: Number(totals.above),
    inactive: Number(totals.inactive),
    people: rows.flatMap((r) =>
      r.id ? [{ id: r.id, name: r.name, active: Number(r.active) }] : [],
    ),
  };
}

export function readOverview(db: PrismaClient, now: Date) {
  const scopes = operationalScopes(now);
  return readSnapshot(db, async (tx) => {
    const [counts] = await tx.$queryRaw<Record<Exclude<keyof typeof scopes, 'UPCOMING'>, bigint>[]>`
 SELECT COUNT(*) AS "ACTIVE",
 COUNT(CASE WHEN ${scopes.UNCLAIMED} THEN 1 END) AS "UNCLAIMED",
 COUNT(CASE WHEN ${scopes.IN_EXECUTION} THEN 1 END) AS "IN_EXECUTION",
 COUNT(CASE WHEN ${scopes.REVIEW} THEN 1 END) AS "REVIEW",
 COUNT(CASE WHEN ${scopes.OVERDUE} THEN 1 END) AS "OVERDUE"
 FROM "WorkOrder" w WHERE ${scopes.ACTIVE}`;
    const fields = Prisma.sql`w.id,w."referenceNumber",w.title,w.priority,w."executionStatus",w."assignedToId",w."dueDate"`;
    const upcoming = await tx.$queryRaw<
      Preview[]
    >`SELECT ${fields} FROM "WorkOrder" w WHERE ${scopes.UPCOMING} ORDER BY w."dueDate",w.id LIMIT 5`;
    const waiting = await tx.$queryRaw<
      (Preview & { since: Date | string | null })[]
    >`SELECT ${fields},${availableSince(now)} AS since FROM "WorkOrder" w WHERE ${scopes.UNCLAIMED} ORDER BY since ASC NULLS LAST,w.id LIMIT 5`;
    const pending = await tx.workOrderAssignmentRequest.count({ where: { status: 'PENDING' } });
    const requests = await tx.workOrderAssignmentRequest.findMany({
      where: { status: 'PENDING' },
      orderBy: [{ requestedAt: 'asc' }, { id: 'desc' }],
      take: 5,
      select: {
        id: true,
        type: true,
        role: true,
        requestedAt: true,
        requestedBy: { select: { name: true } },
        workOrder: { select: { referenceNumber: true } },
      },
    });
    return {
      now,
      counts: counts!,
      upcoming,
      waiting,
      pending,
      requests,
      workloads: [await capacity(tx, 'WORKER'), await capacity(tx, 'REVIEWER')],
    };
  });
}
