import 'server-only';
import type { z } from 'zod';
import { Prisma, type PrismaClient, type WorkOrder } from '../../generated/prisma/client.ts';
import { asciiNoCase, readSnapshot } from '../directory-read.ts';
import { monthRange } from '../dashboard/month.ts';
import { availableSince, operationalScopes } from './operational.ts';
import { applicationTimeZone } from '../operational-settings.ts';
import { dueDateLabel, timestampSearch } from '../date.ts';
import { distanceLabel, haversine } from '../geo/distance.ts';
import {
  availableReviewsSchema,
  availableWorkSchema,
  myWorkSchema,
  myReviewsSchema,
  operationalLabels,
  exportSchema,
  listSchema,
  workbookRowLimit,
} from './validation.ts';
function sortColumns() {
  return {
    title: asciiNoCase(Prisma.sql`w.title`),
    location: asciiNoCase(Prisma.sql`w.location`),
    executionStatus: Prisma.sql`CASE w."executionStatus" WHEN 'EN_ROUTE' THEN 1 WHEN 'IN_PROGRESS' THEN 2 WHEN 'AWAITING_REVIEW' THEN 3 WHEN 'UNDER_REVIEW' THEN 4 WHEN 'REVISION_REQUESTED' THEN 5 ELSE 0 END`,
    assignee: asciiNoCase(Prisma.sql`a.name`),
    referenceNumber: Prisma.sql`w."referenceNumber"`,
    template: asciiNoCase(Prisma.sql`v.name`),
    priority: Prisma.sql`CASE w.priority WHEN 'LOW' THEN 1 WHEN 'NORMAL' THEN 2 WHEN 'HIGH' THEN 3 WHEN 'URGENT' THEN 4 END`,
    status: Prisma.sql`CASE WHEN w."cancelledAt" IS NOT NULL THEN 'CANCELLED' ELSE CAST(w.status AS TEXT) END`,
    dueDate: Prisma.sql`w."dueDate"`,
    createdAt: Prisma.sql`w."createdAt"`,
    publishedAt: Prisma.sql`w."publishedAt"`,
    claimedAt: Prisma.sql`w."claimedAt"`,
    submittedAt: Prisma.sql`w."submittedAt"`,
  };
}
type Row = Pick<
  WorkOrder,
  | 'id'
  | 'referenceNumber'
  | 'title'
  | 'priority'
  | 'status'
  | 'executionStatus'
  | 'dueDate'
  | 'createdAt'
  | 'revision'
  | 'cancelledAt'
  | 'firstPublishedAt'
  | 'templateVersionId'
> & {
  templateName: string;
  version: number;
  availableSince?: Date | string | null;
  assignedName: string | null;
  previouslyAssigned: bigint | boolean;
  overdue?: bigint | boolean;
};

function isOperational(status: string): status is keyof typeof operationalLabels {
  return Object.hasOwn(operationalLabels, status);
}

// Keep Prisma filters and the SQL needed for computed columns and ordering together.
export function adminScope(
  { status, completedMonth, priority }: z.infer<typeof exportSchema>,
  now: Date,
) {
  const conditions: Prisma.Sql[] = [];
  if (isOperational(status)) {
    conditions.push(operationalScopes(now)[status]);
    return { conditions, where: undefined };
  }
  const where: Prisma.WorkOrderWhereInput = {};
  if (priority !== 'all') where.priority = priority;
  if (status === 'all') return { conditions, where };
  if (status === 'CANCELLED') {
    where.cancelledAt = { not: null };
    conditions.push(Prisma.sql`w."cancelledAt" IS NOT NULL`);
    return { conditions, where };
  }
  where.cancelledAt = null;
  where.status = status === 'DRAFT' ? 'DRAFT' : 'PUBLISHED';
  conditions.push(Prisma.sql`w."cancelledAt" IS NULL AND CAST(w.status AS TEXT)=${where.status}`);
  if (status === 'UNASSIGNED') {
    where.assignedToId = null;
    conditions.push(Prisma.sql`w."assignedToId" IS NULL`);
  } else if (status === 'ASSIGNED') {
    where.assignedToId = { not: null };
    where.executionStatus = null;
    conditions.push(Prisma.sql`w."assignedToId" IS NOT NULL AND w."executionStatus" IS NULL`);
  } else if (status !== 'DRAFT' && status !== 'PUBLISHED') {
    where.executionStatus = status;
    conditions.push(Prisma.sql`CAST(w."executionStatus" AS TEXT)=${status}`);
  }
  if (status === 'COMPLETED' && completedMonth) {
    const { start, end } = monthRange(completedMonth, now, applicationTimeZone());
    where.completedAt = { gte: start, lt: end };
    conditions.push(Prisma.sql`w."completedAt">=${start} AND w."completedAt"<${end}`);
  }
  return { conditions, where };
}

export function adminDirectory(
  db: PrismaClient,
  filters: z.infer<typeof listSchema>,
  exportTx?: Prisma.TransactionClient,
  exportLimit = workbookRowLimit,
  now = new Date(),
) {
  const { conditions, where } = adminScope(filters, now);
  return directory<Row>(
    db,
    filters,
    conditions,
    Prisma.sql`w.status,w."cancelledAt",w."executionStatus",w."createdAt",w."firstPublishedAt",w."templateVersionId",
      ${exportTx ? Prisma.sql`(${operationalScopes(now).OVERDUE}) AS overdue,` : Prisma.empty}
      ${filters.status === 'UNCLAIMED' ? Prisma.sql`${availableSince(now)} AS "availableSince",` : Prisma.empty} a.name AS "assignedName", EXISTS(SELECT 1 FROM "WorkOrderAssignment" p WHERE p."workOrderId"=w.id) AS "previouslyAssigned"`,
    exportTx,
    exportLimit,
    where,
  );
}

type WorkerRow = Pick<
  Row,
  | 'id'
  | 'referenceNumber'
  | 'title'
  | 'priority'
  | 'dueDate'
  | 'revision'
  | 'templateName'
  | 'version'
> &
  Pick<WorkOrder, 'location' | 'publishedAt' | 'claimedAt' | 'executionStatus'> & {
    distance?: number | null;
    pendingRequest?: 'RELEASE' | 'REASSIGNMENT' | null;
  };

type WorkerFilters = z.infer<typeof availableWorkSchema> | z.infer<typeof myWorkSchema>;

function pendingRequest(role: 'WORKER' | 'REVIEWER', userId: string) {
  return Prisma.sql`, (SELECT r.type FROM "WorkOrderAssignmentRequest" r
    WHERE r."workOrderId"=w.id AND CAST(r.role AS TEXT)=${role} AND r.status='PENDING'
      AND r."requestedById"=${userId}) AS "pendingRequest"`;
}

export function workerScope(workerId: string, mine: boolean) {
  return {
    status: 'PUBLISHED',
    cancelledAt: null,
    completedAt: null,
    ...(mine
      ? { assignedToId: workerId }
      : { assignedToId: null, assignments: { none: { role: 'REVIEWER', userId: workerId } } }),
  } satisfies Prisma.WorkOrderWhereInput;
}

export const workerSummary = {
  id: true,
  referenceNumber: true,
  revision: true,
  title: true,
  priority: true,
  dueDate: true,
  location: true,
  claimedAt: true,
  executionStatus: true,
} satisfies Prisma.WorkOrderSelect;

export function workerDirectory(
  db: PrismaClient,
  filters: WorkerFilters,
  workerId: string,
  mine: boolean,
) {
  const { sort, order, priority, search, page, limit } = filters;
  // Bound relation loading to a page. Search, proximity, NOCASE and custom ranks
  // use the shared SQL directory below, with the same eligibility as workerScope.
  if (
    !search &&
    !('proximity' in filters && filters.proximity) &&
    (sort === 'referenceNumber' ||
      sort === 'dueDate' ||
      sort === 'publishedAt' ||
      sort === 'claimedAt')
  ) {
    const where: Prisma.WorkOrderWhereInput = workerScope(workerId, mine);
    if (priority !== 'all') where.priority = priority;
    if ('executionStatus' in filters && filters.executionStatus !== 'all')
      where.executionStatus =
        filters.executionStatus === 'ASSIGNED' ? null : filters.executionStatus;
    return readSnapshot(db, async (tx) => {
      const total = await tx.workOrder.count({ where });
      const current = Math.min(page, Math.max(1, Math.ceil(total / limit)));
      const records = await tx.workOrder.findMany({
        where,
        orderBy: [
          sort === 'referenceNumber'
            ? { referenceNumber: order }
            : { [sort]: { sort: order, nulls: 'last' } },
          { id: 'asc' },
        ],
        skip: (current - 1) * limit,
        take: limit,
        select: {
          ...workerSummary,
          publishedAt: true,
          templateVersion: { select: { name: true, version: true } },
          assignmentRequests: mine && {
            where: { role: 'WORKER', status: 'PENDING', requestedById: workerId },
            select: { type: true },
          },
        },
      });
      const rows: WorkerRow[] = records.map(({ templateVersion, assignmentRequests, ...row }) => ({
        ...row,
        templateName: templateVersion.name,
        version: templateVersion.version,
        ...(mine && { pendingRequest: assignmentRequests[0]?.type ?? null }),
      }));
      return { total, page: current, rows };
    });
  }
  return directory<WorkerRow>(
    db,
    filters,
    [
      Prisma.sql`w.status='PUBLISHED' AND w."cancelledAt" IS NULL AND w."completedAt" IS NULL`,
      mine
        ? Prisma.sql`w."assignedToId"=${workerId}`
        : Prisma.sql`w."assignedToId" IS NULL AND NOT EXISTS (SELECT 1 FROM "WorkOrderAssignment" p
            WHERE p."workOrderId"=w.id AND p.role='REVIEWER' AND p."userId"=${workerId})`,
    ],
    Prisma.sql`w.location,w."publishedAt",w."claimedAt",w."executionStatus"${mine ? pendingRequest('WORKER', workerId) : Prisma.empty}`,
  );
}

type ReviewRow = Omit<WorkerRow, 'publishedAt' | 'claimedAt' | 'distance' | 'executionStatus'> & {
  assignedName: string;
  submittedAt: Date;
  submissionNumber: number;
  executionStatus: 'AWAITING_REVIEW' | 'UNDER_REVIEW' | 'REVISION_REQUESTED';
};

async function directory<T extends Row | WorkerRow | ReviewRow>(
  db: PrismaClient,
  filters: z.infer<typeof listSchema> | WorkerFilters | z.infer<typeof myReviewsSchema>,
  conditions: Prisma.Sql[],
  fields: Prisma.Sql,
  exportTx?: Prisma.TransactionClient,
  exportLimit = workbookRowLimit,
  countWhere?: Prisma.WorkOrderWhereInput,
) {
  const { search, priority, page, limit, sort, order } = filters;
  const admin = 'status' in filters;
  const reviews = 'reviewStatus' in filters;
  if (priority !== 'all') conditions.push(Prisma.sql`CAST(w.priority AS TEXT)=${priority}`);
  if ('executionStatus' in filters && filters.executionStatus !== 'all')
    conditions.push(
      filters.executionStatus === 'ASSIGNED'
        ? Prisma.sql`w."executionStatus" IS NULL`
        : Prisma.sql`CAST(w."executionStatus" AS TEXT)=${filters.executionStatus}`,
    );
  const from = Prisma.sql`FROM "WorkOrder" w JOIN "WorkOrderTemplateVersion" v ON w."templateVersionId"=v.id
    ${admin || reviews ? Prisma.sql`LEFT JOIN "User" a ON a.id=w."assignedToId"` : Prisma.empty}
    ${conditions.length ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}` : Prisma.empty}`;
  const direction = order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const select = Prisma.sql`SELECT w.id,w."referenceNumber",w.title,w.priority,w."dueDate",w.revision,
        ${fields},v.name AS "templateName",v.version`;
  const columns = sortColumns();
  const waiting = reviews && sort === 'priority' ? Prisma.sql`w."submittedAt" ASC,` : Prisma.empty;
  const ordering = Prisma.sql`ORDER BY ${sort === 'availableSince' ? (admin && filters.status === 'UNCLAIMED' ? Prisma.sql`"availableSince"` : columns.createdAt) : columns[sort]} ${direction} NULLS LAST,${waiting}w.id ASC`;
  const proximity = 'proximity' in filters ? filters.proximity : undefined;
  if (proximity || search) {
    // Keep search-only fields and coordinates on the server. Apply displayed date and
    // distance matches alongside ordinary text matches before counting and paging.
    const query = search.toLowerCase();
    const matchesDate = timestampSearch(query, applicationTimeZone());
    const extra = Prisma.sql`w."targetAsset",w.location AS "searchLocation"`;
    const coords = proximity
      ? Prisma.sql`w.latitude,w.longitude`
      : Prisma.sql`NULL AS latitude,NULL AS longitude`;
    type Candidate = T &
      Pick<WorkOrder, 'latitude' | 'longitude' | 'targetAsset'> & { searchLocation: string | null };
    const candidates = Prisma.sql`${select},${extra},${coords} ${from} ${proximity?.nearest ? Prisma.sql`ORDER BY w.id ASC` : ordering}`;
    const match = (candidate: Candidate) => {
      const { targetAsset, searchLocation, latitude, longitude, ...row } = candidate;
      const distance =
        !proximity || latitude === null || longitude === null
          ? null
          : haversine(proximity, { latitude, longitude });
      const radius = proximity?.radius;
      if (
        radius &&
        (radius === 'unknown' ? distance !== null : distance === null || distance > radius * 1000)
      )
        return [];
      if (query) {
        const values = [
          row.referenceNumber,
          row.title,
          row.priority,
          targetAsset,
          searchLocation,
          row.templateName,
          row.dueDate,
          dueDateLabel(row.dueDate),
        ];
        if (proximity) values.push(distanceLabel(distance));
        if ('status' in candidate) {
          values.push(candidate.cancelledAt ? 'CANCELLED' : candidate.status, 'v' + row.version);
          if (candidate.executionStatus)
            values.push(candidate.executionStatus.replaceAll('_', ' '));
          if (candidate.assignedName) values.push('Assigned to ' + candidate.assignedName);
          else if (query !== 'assigned') values.push('Unassigned');
        } else if ('submissionNumber' in candidate) {
          values.push(
            candidate.assignedName,
            'v' + row.version,
            'Submission #' + candidate.submissionNumber,
          );
          if (candidate.executionStatus === 'REVISION_REQUESTED')
            values.push('Awaiting Worker Revision');
          else if (candidate.executionStatus === 'UNDER_REVIEW' && candidate.submissionNumber > 1)
            values.push('Resubmitted');
          else values.push(candidate.executionStatus.replaceAll('_', ' '));
        } else if ('executionStatus' in filters) {
          values.push((candidate.executionStatus ?? 'ASSIGNED').replaceAll('_', ' '));
        }
        const timestamp =
          'createdAt' in candidate
            ? candidate.createdAt
            : 'submittedAt' in candidate
              ? candidate.submittedAt
              : candidate.claimedAt;
        if (
          !values.some((value) => value?.toLowerCase().includes(query)) &&
          !(timestamp && matchesDate(timestamp))
        )
          return [];
      }
      return [{ ...row, ...(proximity ? { distance } : {}) }];
    };
    if (exportTx) {
      // Search includes formatted dates and labels. Limit matches, not SQL candidates.
      const rows: ReturnType<typeof match> = [];
      const batchSize = Math.min(exportLimit, 1000);
      for (let offset = 0; rows.length <= exportLimit; offset += batchSize) {
        const batch = await exportTx.$queryRaw<
          Candidate[]
        >`${candidates} LIMIT ${batchSize} OFFSET ${offset}`;
        rows.push(...batch.flatMap(match));
        if (batch.length < batchSize) break;
      }
      return { rows, total: rows.length, page: 1 };
    }
    const matches = (await db.$queryRaw<Candidate[]>(candidates)).flatMap(match);
    if (proximity?.nearest)
      matches.sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
    const total = matches.length;
    const current = Math.min(page, Math.max(1, Math.ceil(total / limit)));
    return { total, page: current, rows: matches.slice((current - 1) * limit, current * limit) };
  }
  if (exportTx) {
    const rows = await exportTx.$queryRaw<
      T[]
    >`${select} ${from} ${ordering} LIMIT ${exportLimit + 1}`;
    return { rows, total: rows.length, page: 1 };
  }
  return readSnapshot(db, async (tx) => {
    const total = countWhere
      ? await tx.workOrder.count({ where: countWhere })
      : Number(
          (await tx.$queryRaw<{ total: bigint }[]>`SELECT COUNT(*) AS total ${from}`)[0]!.total,
        );
    const current = Math.min(page, Math.max(1, Math.ceil(total / limit)));
    const rows = await tx.$queryRaw<T[]>`
      ${select} ${from} ${ordering}
      LIMIT ${limit} OFFSET ${(current - 1) * limit}`;
    return { total, page: current, rows };
  });
}

// Require the current snapshot, but never select its answers or file links for discovery.
function reviewScope(reviewerId: string, mine: boolean) {
  return Prisma.sql`w.status='PUBLISHED' AND w."cancelledAt" IS NULL AND NOT EXISTS (SELECT 1 FROM "WorkOrderAssignment" p
      WHERE p."workOrderId"=w.id AND p.role='WORKER' AND p."userId"=${reviewerId})
    AND ${
      mine
        ? Prisma.sql`w."reviewerId"=${reviewerId} AND w."executionStatus" IN ('UNDER_REVIEW','REVISION_REQUESTED')`
        : Prisma.sql`w."reviewerId" IS NULL AND w."executionStatus"='AWAITING_REVIEW'`
    }
    AND EXISTS (SELECT 1 FROM "WorkOrderSubmission" s WHERE s."workOrderId"=w.id
      AND s.number=w."submissionNumber" AND s."submittedBy"<>${reviewerId} AND s."templateVersionId"=w."templateVersionId")`;
}

const reviewFields = Prisma.sql`w.location,w."submittedAt",w."submissionNumber",w."executionStatus",coalesce(a.name,'Unassigned') AS "assignedName"`;

export function availableReviews(
  db: PrismaClient,
  reviewerId: string,
  filters: z.infer<typeof availableReviewsSchema>,
) {
  return directory<ReviewRow>(
    db,
    { ...filters, reviewStatus: 'all' },
    [reviewScope(reviewerId, false)],
    reviewFields,
  );
}

export function myReviews(
  db: PrismaClient,
  reviewerId: string,
  filters: z.infer<typeof myReviewsSchema>,
) {
  const conditions = [reviewScope(reviewerId, true)];
  if (filters.reviewStatus === 'REVISION_REQUESTED')
    conditions.push(Prisma.sql`w."executionStatus"='REVISION_REQUESTED'`);
  if (filters.reviewStatus === 'UNDER_REVIEW')
    conditions.push(Prisma.sql`w."executionStatus"='UNDER_REVIEW' AND w."submissionNumber"=1`);
  if (filters.reviewStatus === 'RESUBMITTED')
    conditions.push(Prisma.sql`w."executionStatus"='UNDER_REVIEW' AND w."submissionNumber">1`);
  return directory<ReviewRow>(
    db,
    filters,
    conditions,
    Prisma.sql`${reviewFields}${pendingRequest('REVIEWER', reviewerId)}`,
  );
}

export async function readReviewDetails(
  db: PrismaClient,
  reviewerId: string,
  id: string,
  mine: boolean,
) {
  type Details = ReviewRow &
    Pick<
      WorkOrder,
      'instructions' | 'targetAsset' | 'startedAt' | 'reviewerClaimedAt' | 'latitude' | 'longitude'
    >;
  const [order] = await db.$queryRaw<Details[]>`
    SELECT w.id,w."referenceNumber",w.title,w.priority,w."dueDate",w.revision,
      ${reviewFields},w.latitude,w.longitude,v.name AS "templateName",v.version,w.instructions,w."targetAsset",w."startedAt",w."reviewerClaimedAt"
    FROM "WorkOrder" w JOIN "WorkOrderTemplateVersion" v ON w."templateVersionId"=v.id
    LEFT JOIN "User" a ON a.id=w."assignedToId" WHERE w.id=${id} AND ${reviewScope(reviewerId, mine)}`;
  return order ?? null;
}
