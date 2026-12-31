import 'server-only';
import {
  adminDirectory,
  adminScope,
  workerDirectory,
  workerScope,
  workerSummary,
  availableReviews,
  myReviews,
  readReviewDetails,
} from './directory';
import { z } from 'zod';
import { Prisma, type WorkOrderTemplateVersion } from '@/generated/prisma/client';
import {
  requireAdministrator,
  requireReviewer,
  requireRole,
  requireWorker,
} from '@/lib/auth/authorization';
import { db } from '@/lib/db';
import { publishSchema } from '@/lib/templates/validation';

import {
  validatedForm,
  approvedSubmission,
  workerForm,
  submissionAddress,
  reviewerForm,
  snapshotFields,
} from './submissions';
import {
  availableReviewsSchema,
  amendmentDetails,
  availableWorkSchema,
  listSchema,
  exportSchema,
  workbookRowLimit,
  workOrderContent,
  myReviewsSchema,
  myWorkSchema,
} from './validation';
import {
  activeReviews,
  activeWork,
  recommendedReviewWorkload,
  recommendedWorkload,
} from './workload';

const version = {
  id: true,
  templateId: true,
  name: true,
  version: true,
  publishedAt: true,
} as const;
const latest = {
  orderBy: { version: 'desc' },
  take: 1,
  select: { ...version, description: true, definition: true },
} as const;

function summarize(row: Pick<WorkOrderTemplateVersion, keyof typeof latest.select> | undefined) {
  if (!row) return null;
  const { description, definition, ...info } = row;
  const parsed = publishSchema.safeParse({
    name: info.name,
    description: description ?? undefined,
    definition,
  });
  if (!parsed.success) return null;
  const fields = parsed.data.definition.fields;
  return {
    ...info,
    fieldCount: fields.length,
    requiredCount: fields.filter((field) => field.required).length,
  };
}

// Used inside the caller's authorized transaction, including publication.
export async function eligibleVersion(tx: Prisma.TransactionClient, templateId: string) {
  const row = await tx.workOrderTemplateVersion.findFirst({
    where: { templateId, template: { isActive: true } },
    select: latest.select,
    orderBy: latest.orderBy,
  });
  return summarize(row ?? undefined);
}

export async function listEligibleTemplates() {
  await requireRole(['ADMIN']);
  const templates = await db.workOrderTemplate.findMany({
    where: { isActive: true, versions: { some: {} } },
    orderBy: { publishedNameKey: 'asc' },
    select: { versions: latest },
  });
  return templates
    .map((template) => summarize(template.versions[0]))
    .filter((item) => item !== null);
}

export const untouchedScope = {
  assignments: { none: {} },
  assignedToId: null,
  reviewerId: null,
  executionStatus: null,
  claimedAt: null,
  reviewerClaimedAt: null,
  startedAt: null,
  enRouteAt: null,
  draftSavedAt: null,
  submittedAt: null,
  submissionNumber: 0,
  responses: { equals: Prisma.DbNull },
  evidence: { none: {} },
  submissions: { none: {} },
} satisfies Prisma.WorkOrderWhereInput;

export async function workOrderDetails(input: unknown, forAmendment = false) {
  await requireRole(['ADMIN']);
  const id = z.uuid().toLowerCase().parse(input);
  const person = { select: { id: true, name: true } };
  return db.$transaction(async (tx) => {
    const order = await tx.workOrder.findUnique({
      where: { id },
      omit: {
        responses: true,
        reviewerId: true,
      },
      include: {
        assignments: {
          orderBy: [{ assignedAt: 'desc' }, { id: 'desc' }],
          select: {
            id: true,
            role: true,
            user: person,
            assignedBy: person,
            assignedAt: true,
            endedAt: true,
            endedBy: person,
            endReason: true,
            enRouteAt: true,
            startedAt: true,
            requests: {
              where: { status: 'PENDING' },
              select: { id: true, type: true, reason: true },
            },
          },
        },
        creator: person,
        assignedTo: { select: { name: true } },
        reviewer: { select: { name: true } },
        updater: person,
        templateVersion: { select: { ...latest.select, template: { select: { isActive: true } } } },
        history: {
          orderBy: [{ revision: 'desc' }, { createdAt: 'desc' }, { event: 'asc' }],
          select: {
            id: true,
            revision: true,
            event: true,
            assignmentReason: true,
            administrativeReason: true,
            administrativeDetails: true,
            assignment: { select: { role: true, user: person } },
            activeWorkload: true,
            recommendedWorkload: true,
            createdAt: true,
            actor: person,
            submission: { select: { number: true } },
            templateVersion: { select: version },
            previousVersion: { select: version },
          },
        },
      },
    });
    if (!order) return null;
    const { submissionNumber, ...details } = order;
    const where = approvedSubmission({ ...details, submissionNumber });
    const approval = where
      ? await tx.workOrderSubmission.findFirst({
          where,
          select: { review: { select: { finalizedAt: true } } },
        })
      : null;
    const reportAvailable =
      !!order.completedAt &&
      approval?.review?.finalizedAt?.getTime() === order.completedAt.getTime();
    const { template, definition, description, ...selected } = order.templateVersion;
    const selectedInfo = summarize({ ...selected, definition, description });
    const latestVersion = template.isActive ? await eligibleVersion(tx, selected.templateId) : null;
    return {
      ...details,
      reportAvailable,
      ...(forAmendment && {
        scopeEditable:
          !order.assignments.length &&
          !!(await tx.workOrder.findUnique({
            where: { id, ...untouchedScope },
            select: { id: true },
          })),
      }),
      history: order.history.map(({ administrativeDetails, ...entry }) => {
        if (entry.event !== 'AMENDED') return entry;
        const audit = amendmentDetails.safeParse(administrativeDetails);
        return { ...entry, changes: audit.data?.changes ?? [] };
      }),
      previouslyAssigned: order.assignments.length > 0,
      templateVersion: selectedInfo ?? { ...selected, fieldCount: null, requiredCount: null },
      templateActive: template.isActive,
      latestVersion,
      templateCurrent: latestVersion?.id === selected.id,
    };
  });
}

// Only inspect the visible page or the bounded set submitted for publication.
export async function publishableDrafts(tx: Prisma.TransactionClient, ids: string[]) {
  if (!ids.length) return [];
  const drafts = await tx.workOrder.findMany({
    where: { id: { in: ids }, status: 'DRAFT', cancelledAt: null, ...untouchedScope },
    include: { templateVersion: { select: { templateId: true } } },
  });
  const templates = await tx.workOrderTemplate.findMany({
    where: { id: { in: drafts.map((d) => d.templateVersion.templateId) }, isActive: true },
    select: { versions: latest },
  });
  const eligible = new Set(templates.map((t) => summarize(t.versions[0])?.id));
  return drafts.filter((d) => {
    if (!eligible.has(d.templateVersionId) || d.revision >= 2147483647) return false;
    const {
      title,
      priority,
      instructions,
      targetAsset,
      location,
      dueDate,
      latitude,
      longitude,
      templateVersionId,
    } = d;
    return workOrderContent.safeParse({
      title,
      priority,
      instructions,
      targetAsset,
      location,
      dueDate,
      latitude,
      longitude,
      templateVersionId,
      templateId: d.templateVersion.templateId,
    }).success;
  });
}

export async function exportDefinitions(
  tx: Prisma.TransactionClient,
  filters: z.infer<typeof exportSchema>,
) {
  const { sort, order, search } = filters;
  const where =
    !search && (sort === 'referenceNumber' || sort === 'createdAt' || sort === 'dueDate')
      ? adminScope(filters, new Date()).where
      : undefined;
  const rows = where
    ? await tx.workOrder.findMany({
        where,
        select: { id: true },
        orderBy: [
          sort === 'dueDate' ? { dueDate: { sort: order, nulls: 'last' } } : { [sort]: order },
          { id: 'asc' },
        ],
        take: workbookRowLimit + 1,
      })
    : (await adminDirectory(db, { ...filters, page: 1, limit: 10 }, tx)).rows;
  if (!rows.length || rows.length > workbookRowLimit) return { count: rows.length, orders: [] };
  const definitions = await tx.workOrder.findMany({
    where: { id: { in: rows.map((r) => r.id) } },
    select: {
      id: true,
      referenceNumber: true,
      title: true,
      priority: true,
      targetAsset: true,
      location: true,
      instructions: true,
      dueDate: true,
      latitude: true,
      longitude: true,
      templateVersion: { select: { templateId: true } },
    },
  });
  const templates = await tx.workOrderTemplate.findMany({
    where: { id: { in: definitions.map((d) => d.templateVersion.templateId) } },
    select: { id: true, isActive: true, publishedNameKey: true, versions: latest },
  });
  const names = new Map(
    templates.map((t) => {
      const version = t.versions[0];
      return [
        t.id,
        {
          name: version?.name,
          key: t.publishedNameKey,
          available: t.isActive && !!summarize(version),
        },
      ] as const;
    }),
  );
  const byId = new Map(definitions.map((d) => [d.id, d]));
  const orders = rows.map(({ id }) => {
    const { templateVersion, ...fields } = byId.get(id)!;
    return { ...fields, template: names.get(templateVersion.templateId) };
  });
  return { count: rows.length, orders };
}

export async function listWorkOrders(input: unknown = {}) {
  await requireRole(['ADMIN']);
  const page = await adminDirectory(db, listSchema.parse(input));
  const drafts = await publishableDrafts(
    db,
    page.rows.filter((row) => row.status === 'DRAFT').map((row) => row.id),
  );
  return {
    ...page,
    rows: page.rows.map((row) => ({
      ...row,
      previouslyAssigned: Boolean(row.previouslyAssigned),
      canPublish: drafts.some((d) => d.id === row.id && d.revision === row.revision),
    })),
  };
}

export async function workerWorkload() {
  const worker = await requireWorker();
  const active = await db.workOrder.count({ where: { ...activeWork, assignedToId: worker.id } });
  return { active, recommended: recommendedWorkload() };
}

export async function listAvailableWork(input: unknown = {}) {
  const worker = await requireWorker();
  return workerDirectory(db, availableWorkSchema.parse(input), worker.id, false);
}

export async function listMyWork(input: unknown = {}) {
  const worker = await requireWorker();
  return workerDirectory(db, myWorkSchema.parse(input), worker.id, true);
}

export async function listAvailableReviews(input: unknown = {}) {
  const reviewer = await requireReviewer();
  return availableReviews(db, reviewer.id, availableReviewsSchema.parse(input));
}

export async function listMyReviews(input: unknown = {}) {
  const reviewer = await requireReviewer();
  return myReviews(db, reviewer.id, myReviewsSchema.parse(input));
}

export async function reviewWorkload() {
  const reviewer = await requireReviewer();
  const active = await db.workOrder.count({ where: { ...activeReviews, reviewerId: reviewer.id } });
  return { active, recommended: recommendedReviewWorkload() };
}

async function reviewDetails(input: unknown, mine: boolean) {
  const reviewer = await requireReviewer();
  const id = z.uuid().toLowerCase().parse(input);
  return readReviewDetails(db, reviewer.id, id, mine);
}

export async function availableReviewDetails(input: unknown) {
  return reviewDetails(input, false);
}

export async function myReviewDetails(input: unknown) {
  return reviewDetails(input, true);
}

export async function availableWorkDetails(input: unknown) {
  const worker = await requireWorker();
  return workerDetails(input, worker.id, false);
}

export async function myWorkDetails(input: unknown) {
  const worker = await requireWorker();
  return workerDetails(input, worker.id, true);
}

const workerFields = {
  ...workerSummary,
  latitude: true,
  longitude: true,
  targetAsset: true,
  instructions: true,
} as const;

export async function myWorkExecution(input: unknown) {
  const worker = await requireWorker();
  const id = z.uuid().toLowerCase().parse(input);
  // Keep the order revision, answers and related evidence in one read snapshot.
  const order = await db.$transaction(async (tx) => {
    const record = await tx.workOrder.findFirst({
      where: {
        id,
        assignedToId: worker.id,
        cancelledAt: null,
        status: 'PUBLISHED',
        executionStatus: {
          in: ['IN_PROGRESS', 'AWAITING_REVIEW', 'UNDER_REVIEW', 'REVISION_REQUESTED'],
        },
      },
      select: {
        ...workerFields,
        enRouteAt: true,
        startedAt: true,
        draftSavedAt: true,
        assignments: {
          where: { role: 'WORKER', userId: { not: worker.id } },
          select: { id: true },
          take: 1,
        },
        submissionNumber: true,
      },
    });
    if (!record) return null;
    const { submissionNumber, assignments, ...fields } = record;
    const details = { ...fields, inherited: assignments.length > 0 };
    const form = await workerForm(tx, id, worker.id, {
      submissionNumber,
      executionStatus: details.executionStatus,
    });
    if (details.executionStatus !== 'REVISION_REQUESTED')
      return { ...form, ...details, feedback: null };
    const review = await tx.workOrderReview.findFirstOrThrow({
      where: {
        submission: { workOrderId: id, number: submissionNumber },
        decision: 'REQUEST_REVISION',
        finalizedAt: { not: null },
      },
      select: { remarks: true, fieldComments: true, finalizedAt: true },
    });
    if (!review.finalizedAt || !review.remarks?.trim())
      throw new Error('Invalid revision request.');
    return {
      ...form,
      ...details,
      draftSavedAt:
        details.draftSavedAt && details.draftSavedAt >= review.finalizedAt
          ? details.draftSavedAt
          : null,
      feedback: {
        reason: review.remarks,
        comments: z.record(z.uuid(), z.string()).parse(review.fieldComments),
      },
    };
  });
  if (!order) return null;
  return {
    ...order,
    ...validatedForm(
      order,
      order.executionStatus === 'IN_PROGRESS' || order.executionStatus === 'REVISION_REQUESTED'
        ? 'draft'
        : 'submission',
    ),
  };
}

export async function historicalSubmission(input: unknown) {
  const admin = await requireAdministrator();
  const { id, number } = submissionAddress.parse(input);
  const result = await db.$transaction(async (tx) => {
    const current = await tx.user.findFirst({
      where: { id: admin.id, role: 'ADMIN', isActive: true, sessionVersion: admin.version },
      select: { id: true },
    });
    if (!current || Date.now() >= admin.deadline) return null;
    const snapshot = await tx.workOrderSubmission.findUnique({
      where: { workOrderId_number: { workOrderId: id, number } },
      select: { ...snapshotFields, id: true, worker: { select: { name: true } } },
    });
    if (!snapshot) return null;
    // Exclude private drafts in the query, including drafts with a proposed decision.
    const review = await tx.workOrderReview.findFirst({
      where: { submissionId: snapshot.id, finalizedAt: { not: null } },
      select: {
        finalizedBy: { select: { name: true } },
        finalizedAt: true,
        decision: true,
        remarks: true,
        fieldComments: true,
      },
    });
    const evidence = snapshot.evidence.map((link) => link.evidence);
    const form = validatedForm({ ...snapshot, evidence }, 'submission');
    return {
      ...form,
      submittedAt: snapshot.submittedAt,
      worker: snapshot.worker.name,
      id,
      number,
      evidence,
      review:
        review?.finalizedAt && review.decision && review.finalizedBy
          ? {
              reviewer: review.finalizedBy.name,
              finalizedAt: review.finalizedAt,
              decision: review.decision,
              remarks: review.remarks,
              comments: z.record(z.uuid(), z.string()).parse(review.fieldComments),
            }
          : null,
    };
  });
  return Date.now() < admin.deadline ? result : null;
}

export async function myReviewSubmission(input: unknown) {
  const actor = await requireReviewer();
  const address = submissionAddress.parse(input);
  try {
    const snapshot = await db.$transaction((tx) => reviewerForm(tx, actor, address));
    if (Date.now() >= actor.deadline) return null;
    return {
      ...address,
      submittedAt: snapshot.submittedAt,
      evidence: snapshot.evidence,
      ...validatedForm(snapshot, 'submission'),
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')
      return null;
    throw error;
  }
}

function workerDetails(input: unknown, workerId: string, mine: boolean) {
  const id = z.uuid().toLowerCase().parse(input);
  return db.workOrder.findFirst({
    where: { id, ...workerScope(workerId, mine) },
    select: {
      ...workerFields,
      submittedAt: true,
      publishedAt: true,
      templateVersion: { select: { name: true, version: true } },
    },
  });
}
