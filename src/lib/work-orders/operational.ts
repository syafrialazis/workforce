import 'server-only';
import { Prisma } from '../../generated/prisma/client.ts';
import { calendarDate } from '../date.ts';
import { applicationTimeZone } from '../operational-settings.ts';

import { activeWorkerStates } from './workload.ts';
export const workerExecution = Prisma.sql`(w."executionStatus" IS NULL OR CAST(w."executionStatus" AS TEXT) IN (${Prisma.join(activeWorkerStates)}))`;
const active = Prisma.sql`w.status='PUBLISHED' AND w."cancelledAt" IS NULL AND w."completedAt" IS NULL AND (w."executionStatus" IS NULL OR w."executionStatus"<>'COMPLETED')`;
// SQLite normalizes impossible calendar days when explicitly adding zero days.
const sqliteDate = Prisma.sql`w."dueDate" IS NOT NULL AND length(w."dueDate")=10 AND date(w."dueDate",'+0 days')=w."dueDate"`;
export function operationalScopes(now: Date) {
  // PostgreSQL validates calendar dates with a table constraint.
  const validDate =
    process.env.DATABASE_PROVIDER === 'postgresql'
      ? Prisma.sql`w."dueDate" IS NOT NULL`
      : sqliteDate;
  const today = calendarDate(now, applicationTimeZone());
  return {
    ACTIVE: active,
    UNCLAIMED: Prisma.sql`${active} AND w."assignedToId" IS NULL`,
    IN_EXECUTION: Prisma.sql`${active} AND w."assignedToId" IS NOT NULL AND ${workerExecution}`,
    REVIEW: Prisma.sql`${active} AND w."executionStatus" IN ('AWAITING_REVIEW','UNDER_REVIEW')`,
    OVERDUE: Prisma.sql`${active} AND ${validDate} AND w."dueDate"<${today}`,
    UPCOMING: Prisma.sql`${active} AND ${validDate} AND w."dueDate">=${today}`,
  };
}

// A transfer can share a timestamp with a release. IDs do not encode their order.
export function availableSince(now: Date) {
  return Prisma.sql`(SELECT CASE
 WHEN w."publishedAt" IS NULL OR w."publishedAt">${now} THEN NULL
 WHEN COUNT(*)=0 THEN w."publishedAt"
 WHEN COUNT(p."endedAt")<>COUNT(*) OR MAX(p."endedAt")>${now} THEN NULL
 WHEN MAX(CASE WHEN p."endReason"='RELEASED' THEN p."endedAt" END)=MAX(p."endedAt")
 THEN CASE WHEN MAX(p."endedAt")>w."publishedAt" THEN MAX(p."endedAt") ELSE w."publishedAt" END END
 FROM "WorkOrderAssignment" p WHERE p."workOrderId"=w.id AND p.role='WORKER')`;
}
