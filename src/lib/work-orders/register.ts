import 'server-only';
import { readSnapshot } from '../directory-read';
import type { z } from 'zod';
import type { Prisma } from '@/generated/prisma/client';
import { db } from '@/lib/db';
import { monthRange } from '@/lib/dashboard/month';
import { applicationTimeZone } from '@/lib/operational-settings';
import { ExportError } from './export';
import { adminDirectory } from './directory';
import { registerRowLimit, type exportSchema } from './validation';
import { registerWorkbook } from './register-workbook';

const person = { select: { id: true, name: true, email: true } };
const details = {
  id: true,
  instructions: true,
  targetAsset: true,
  location: true,
  latitude: true,
  longitude: true,
  publishedAt: true,
  completedAt: true,
  updatedAt: true,
  assignedTo: person,
  reviewer: person,
  assignments: {
    select: {
      role: true,
      userId: true,
      assignedAt: true,
      enRouteAt: true,
      startedAt: true,
      endedAt: true,
      endReason: true,
    },
  },
  submissions: { orderBy: { number: 'desc' }, take: 1, select: { submittedAt: true } },
  _count: {
    select: {
      submissions: {
        where: { review: { decision: 'REQUEST_REVISION', finalizedAt: { not: null } } },
      },
    },
  },
} satisfies Prisma.WorkOrderSelect;
type Details = Prisma.WorkOrderGetPayload<{ select: typeof details }>;
type DirectoryRow = Awaited<ReturnType<typeof adminDirectory>>['rows'][number];
const yes = (value: boolean) => (value ? 'Yes' : 'No');

function registerRow(row: DirectoryRow, order: Details) {
  function responsibility(role: 'WORKER' | 'REVIEWER', owner: Details['assignedTo']) {
    const periods = order.assignments.filter((p) => p.role === role);
    const period = row.cancelledAt
      ? undefined
      : periods.find(
          (p) =>
            p.userId === owner?.id &&
            (order.completedAt
              ? p.endReason === 'COMPLETED' && p.endedAt?.getTime() === order.completedAt.getTime()
              : !p.endedAt),
        );
    return {
      period,
      owner: period ? owner : null,
      changed: yes(new Set(periods.map((p) => p.userId)).size > 1),
    };
  }
  const worker = responsibility('WORKER', order.assignedTo);
  const reviewer = responsibility('REVIEWER', order.reviewer);
  return {
    Reference: row.referenceNumber,
    Title: row.title,
    Instructions: order.instructions,
    Template: row.templateName,
    'Template Version': row.version,
    'Target Asset': order.targetAsset,
    Location: order.location,
    Latitude: order.latitude,
    Longitude: order.longitude,
    Priority: row.priority,
    Deadline: row.dueDate,
    'Publication Status': row.status,
    'Execution Status': row.executionStatus ?? (worker.owner ? 'ASSIGNED' : null),
    Cancelled: yes(!!row.cancelledAt),
    Overdue: yes(!!row.overdue),
    Worker: worker.owner?.name,
    'Worker Email': worker.owner?.email,
    'Worker Changed': worker.changed,
    Reviewer: reviewer.owner?.name,
    'Reviewer Email': reviewer.owner?.email,
    'Reviewer Changed': reviewer.changed,
    'Created At': row.createdAt,
    'First Published At': row.firstPublishedAt,
    'Published At': order.publishedAt,
    'Worker Assigned At': worker.period?.assignedAt,
    'En Route At': worker.period?.enRouteAt,
    'Started At': worker.period?.startedAt,
    'Submitted At': order.submissions[0]?.submittedAt,
    'Reviewer Assigned At': reviewer.period?.assignedAt,
    'Completed At': order.completedAt,
    'Cancelled At': row.cancelledAt,
    'Last Updated At': order.updatedAt,
    'Revision Count': order._count.submissions,
  };
}
export type RegisterRow = ReturnType<typeof registerRow>;

export async function exportRegister(filters: z.infer<typeof exportSchema>, actorId: string) {
  const zone = applicationTimeZone();
  const { rows, actor, now } = await readSnapshot(
    db,
    async (tx) => {
      const now = new Date();
      const { rows: matches } = await adminDirectory(
        db,
        { ...filters, page: 1, limit: 10 },
        tx,
        registerRowLimit,
        now,
      );
      if (!matches.length) throw new ExportError('No matching work orders to export.');
      if (matches.length > registerRowLimit)
        throw new ExportError(
          'Export supports up to 10,000 work orders. Please narrow your search or filters.',
        );
      const actor = await tx.user.findUniqueOrThrow({
        where: { id: actorId },
        select: { name: true, email: true },
      });
      const rows: RegisterRow[] = [];
      // Bound SQLite parameter counts and restore directory order after each bulk fetch.
      for (let i = 0; i < matches.length; i += 500) {
        const batch = matches.slice(i, i + 500);
        const orders = await tx.workOrder.findMany({
          where: { id: { in: batch.map((r) => r.id) } },
          select: details,
        });
        const byId = new Map(orders.map((o) => [o.id, o]));
        for (const row of batch) rows.push(registerRow(row, byId.get(row.id)!));
      }
      return { rows, actor, now };
    },
    { timeout: 30000 },
  );
  const file = registerWorkbook(rows, zone, {
    'Report name': 'Work orders operational register',
    'Exported at': now,
    'Exported by': actor.name + ' <' + actor.email + '>',
    Records: rows.length,
    Search: filters.search || 'None',
    Status: filters.status,
    Priority: filters.priority,
    'Completion month': filters.completedMonth
      ? monthRange(filters.completedMonth, now, zone).month
      : null,
    Sorting: filters.sort + ' ' + filters.order + ', ID ascending for ties',
    'Time zone': zone,
    Scope:
      'Latest operational state across all matching pages. Full assignment and revision histories are excluded.',
    Personnel:
      'Current or final completed assignments only. Vacant and cancelled assignments are blank.',
    'Worker Changed':
      'Yes if more than one distinct worker was assigned, even if the original worker returned.',
    'Reviewer Changed':
      'Yes if more than one distinct reviewer was assigned, including after release.',
    'Revision Count':
      'All finalized revision requests across every assignment. Draft decisions are excluded.',
  });
  return { file, count: rows.length, warnings: 0 };
}
