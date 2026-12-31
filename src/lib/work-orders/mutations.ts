import 'server-only';
import { reserveWriter } from '@/lib/sqlite-write';
import { isWriteConflict, writeTransaction } from '@/lib/write-transaction';
import { authorizeOrderWrite, lockOrders } from './write-locks';
import { isDeepStrictEqual } from 'node:util';
import type { z } from 'zod';
import { Prisma, type WorkOrder, type WorkOrderEvent } from '@/generated/prisma/client';
import { requireAdministrator, requireReviewer, requireWorker } from '@/lib/auth/authorization';
import { db } from '@/lib/db';
import { eligibleVersion, publishableDrafts } from './queries';
import { readEvidence } from './evidence-storage';
import { checkWorkload } from './workload';
import { allocateWorkOrderReference } from './reference';
import {
  claimCommand,
  executionCommand,
  workOrderCommand,
  publicationSelection,
  type workOrderContent,
} from './validation';
import { validateResponses } from './responses';
import { workerForm } from './submissions';
import { publishSchema } from '@/lib/templates/validation';

type Command = z.infer<typeof workOrderCommand>;
type Content = z.infer<typeof workOrderContent>;
type Actor = Awaited<ReturnType<typeof requireAdministrator>>;
const failure = (message: string): { ok: false; message: string; refreshTemplates?: boolean } => ({
  ok: false,
  message,
});
const conflict = failure(
  'This work order has changed or is unavailable. Review the latest details before continuing.',
);
const denied = failure('Your session or permissions have changed. Sign in again to continue.');
const success = ({ id, referenceNumber, revision, status }: WorkOrder) =>
  ({ ok: true, id, referenceNumber, revision, status }) as const;

function matchesDetails(order: WorkOrder, content: Content) {
  return (
    order.title === content.title &&
    order.instructions === content.instructions &&
    order.location === content.location &&
    order.latitude === (content.latitude ?? null) &&
    order.longitude === (content.longitude ?? null) &&
    order.targetAsset === content.targetAsset &&
    order.priority === content.priority &&
    order.dueDate === content.dueDate
  );
}

function orderData(
  actor: Actor,
  now: Date,
  publishing: boolean,
  current: WorkOrder | null,
  content: Content | null,
) {
  const fields = content && {
    title: content.title,
    instructions: content.instructions,
    targetAsset: content.targetAsset,
    location: content.location,
    latitude: content.latitude ?? null,
    longitude: content.longitude ?? null,
    priority: content.priority,
    dueDate: content.dueDate,
    templateVersionId: content.templateVersionId,
  };

  const publication = publishing
    ? {
        status: 'PUBLISHED' as const,
        firstPublishedAt: current?.firstPublishedAt ?? now,
        publishedAt: now,
      }
    : { status: 'DRAFT' as const, publishedAt: null };

  const history = (order: WorkOrder, event: WorkOrderEvent) => ({
    event,
    workOrderId: order.id,
    referenceNumber: order.referenceNumber,
    revision: order.revision,
    templateVersionId: order.templateVersionId,
    actorId: actor.id,
    createdAt: now,
  });
  return { fields, publication, history };
}
export async function insertOrder(
  tx: Prisma.TransactionClient,
  actor: Actor,
  content: Content,
  creationRequestId: string,
  now: Date,
  publishing = false,
) {
  const { fields, publication, history } = orderData(actor, now, publishing, null, content);
  const referenceNumber = await allocateWorkOrderReference(tx, now);
  if (!referenceNumber)
    return failure(
      'The monthly work order reference limit has been reached. Contact your system administrator.',
    );
  const order = await tx.workOrder.create({
    data: {
      ...fields!,
      ...publication,
      referenceNumber,
      createdAt: now,
      createdBy: actor.id,
      updatedBy: actor.id,
    },
  });
  await tx.workOrderHistory.createMany({
    data: [
      { ...history(order, 'CREATED'), creationRequestId },
      ...(publishing ? [history(order, 'PUBLISHED')] : []),
    ],
  });
  return success(order);
}

async function apply(tx: Prisma.TransactionClient, actor: Actor, data: Command) {
  const publishing = data.action === 'publish' || data.action === 'createAndPublish';
  let current: WorkOrder | null = null;
  if ('creationRequestId' in data) {
    const previous = await tx.workOrderHistory.findUnique({
      where: {
        actorId_creationRequestId: { actorId: actor.id, creationRequestId: data.creationRequestId },
      },
      select: { workOrder: { include: { templateVersion: { select: { templateId: true } } } } },
    });
    if (previous) {
      // Only the untouched original can be compared to the normalized creation request.
      const order = previous.workOrder;
      if (
        order &&
        order.revision === 0 &&
        order.status === (publishing ? 'PUBLISHED' : 'DRAFT') &&
        order.templateVersion.templateId === data.content.templateId &&
        order.templateVersionId === data.content.templateVersionId &&
        matchesDetails(order, data.content)
      )
        return success(order);
      return failure(
        'This creation request has already been processed. Review the work order directory.',
      );
    }
  } else {
    await lockOrders(tx, data.id);
    current = await tx.workOrder.findUnique({
      where: { id: data.id, cancelledAt: null, assignments: { none: {} } },
    });
    if (
      !current ||
      current.revision !== data.revision ||
      current.assignedToId !== null ||
      current.status !== (data.action === 'unpublish' ? 'PUBLISHED' : 'DRAFT')
    )
      return conflict;
    if (data.action === 'delete' && current.firstPublishedAt !== null)
      return failure('Only drafts that have never been published can be deleted.');
  }

  const content = 'content' in data ? data.content : null;
  // Older clients omit both fields. Only an explicit empty pair clears a saved point.
  if (current && content && content.latitude === undefined) {
    content.latitude = current.latitude;
    content.longitude = current.longitude;
  }
  const changedTemplate =
    current && content && current.templateVersionId !== content.templateVersionId;
  if (content) {
    if (!current || publishing || changedTemplate) {
      const version = await eligibleVersion(tx, content.templateId);
      if (!version)
        return {
          ...failure('Select an active template with a valid published version.'),
          refreshTemplates: true,
        };
      if (version.id !== content.templateVersionId)
        return {
          ...failure('Review the latest published template version before continuing.'),
          refreshTemplates: true,
        };
    } else {
      const version = await tx.workOrderTemplateVersion.findUnique({
        where: { id: content.templateVersionId },
        select: { templateId: true },
      });
      if (version?.templateId !== content.templateId) return conflict;
      if (matchesDetails(current, content)) return failure('There are no changes to save.');
    }
  }

  const now = new Date();
  if (now.getTime() >= actor.deadline) return denied;
  if ('creationRequestId' in data && content) {
    return insertOrder(tx, actor, content, data.creationRequestId, now, publishing);
  }
  if (!current) return conflict;
  return updateOrder(tx, actor, current, data.action, content, now, !!changedTemplate);
}

async function updateOrder(
  tx: Prisma.TransactionClient,
  actor: Actor,
  current: WorkOrder,
  action: Command['action'],
  content: Content | null,
  now: Date,
  changedTemplate: boolean,
) {
  const publishing = action === 'publish';
  const { fields, publication, history } = orderData(actor, now, publishing, current, content);
  const { id, status, revision } = current;
  const where = { id, status, revision, assignedToId: null, assignments: { none: {} } };
  if (action === 'delete') {
    await tx.workOrder.delete({ where: { ...where, firstPublishedAt: null } });
    await tx.workOrderHistory.create({
      data: {
        ...history(current, 'DELETED'),
        revision: revision + 1,
        workOrderId: null,
      },
    });
    return { ok: true, id, deleted: true } as const;
  }
  const order = await tx.workOrder.update({
    where,
    data: {
      ...fields,
      ...publication,
      revision: { increment: 1 },
      updatedBy: actor.id,
    },
  });
  const events: Prisma.WorkOrderHistoryCreateManyInput[] = [];
  if (content && !matchesDetails(current, content)) events.push(history(order, 'UPDATED'));
  if (changedTemplate)
    events.push({
      ...history(order, 'TEMPLATE_CHANGED'),
      previousVersionId: current.templateVersionId,
    });
  if (publishing) events.push(history(order, 'PUBLISHED'));
  if (action === 'unpublish') events.push(history(order, 'UNPUBLISHED'));
  await tx.workOrderHistory.createMany({ data: events });
  return success(order);
}

export async function publishDrafts(input: unknown) {
  const actor = await requireAdministrator();
  const parsed = publicationSelection.safeParse(input);
  if (!parsed.success) return failure('Select 1 to 50 distinct draft work orders.');
  const { orders } = parsed.data;
  return writeOrder(
    actor,
    'ADMIN',
    async (tx) => {
      const ids = orders.map((o) => o.id);
      await lockOrders(tx, ...ids);
      const drafts = await publishableDrafts(tx, ids);
      const issues = orders.flatMap(({ id, revision }) => {
        const draft = drafts.find((d) => d.id === id);
        if (!draft) return [{ id, message: 'Please review the work order before publishing.' }];
        if (draft.revision !== revision)
          return [{ id, message: 'This work order has changed. Please refresh the directory.' }];
        return [];
      });
      if (issues.length)
        return { ok: false as const, message: 'No work orders were published.', issues };
      const now = new Date();
      for (const draft of drafts) await updateOrder(tx, actor, draft, 'publish', null, now, false);
      return { ok: true as const, count: drafts.length };
    },
    'No work orders were published.',
  );
}

export async function manageWorkOrder(input: unknown) {
  const actor = await requireAdministrator();
  const parsed = workOrderCommand.safeParse(input);
  if (!parsed.success)
    return {
      ...failure('Check the highlighted work order details.'),
      issues: parsed.error.issues.map(({ path, message }) => ({ path, message })),
    };
  return writeOrder(actor, 'ADMIN', (tx) => apply(tx, actor, parsed.data));
}

export async function claimWorkOrder(input: unknown) {
  return claimAssignment(input, await requireWorker(), 'WORKER');
}

export async function claimReview(input: unknown) {
  return claimAssignment(input, await requireReviewer(), 'REVIEWER');
}

async function claimAssignment(input: unknown, actor: Actor, role: 'WORKER' | 'REVIEWER') {
  const review = role === 'REVIEWER';
  const parsed = claimCommand.safeParse(input);
  if (!parsed.success) return failure('Invalid work order or revision.');
  const { id, revision, acknowledgement } = parsed.data;
  return writeOrder(actor, role, async (tx) => {
    await lockOrders(tx, id);
    const current = await tx.workOrder.findUnique({
      where: {
        id,
        completedAt: null,
        cancelledAt: null,
        assignments: { none: { userId: actor.id, role: review ? 'WORKER' : 'REVIEWER' } },
      },
      select: {
        status: true,
        assignedToId: true,
        reviewerId: true,
        executionStatus: true,
        submissionNumber: true,
        revision: true,
        referenceNumber: true,
        templateVersionId: true,
      },
    });
    const unavailable = failure(
      review ? 'This review is no longer available.' : 'This work order is no longer available.',
    );
    if (current?.status !== 'PUBLISHED') return unavailable;
    const owner = review ? current.reviewerId : current.assignedToId;
    if (
      review &&
      (current.assignedToId === actor.id ||
        current.executionStatus !== (owner ? 'UNDER_REVIEW' : 'AWAITING_REVIEW'))
    )
      return unavailable;
    if (owner === actor.id)
      return { ok: true, alreadyAssigned: true, referenceNumber: current.referenceNumber } as const;
    if (owner !== null) return unavailable;
    if (current.revision !== revision)
      return failure('This work order has changed. Review the latest details before claiming.');

    const snapshot = review
      ? await tx.workOrderSubmission.findUnique({
          where: {
            workOrderId_number: { workOrderId: id, number: current.submissionNumber },
            templateVersionId: current.templateVersionId,
            submittedBy: { not: actor.id },
          },
          select: { id: true },
        })
      : null;
    if (review && !snapshot) return unavailable;
    const waiting =
      !review &&
      (current.executionStatus === 'AWAITING_REVIEW' || current.executionStatus === 'UNDER_REVIEW');
    const workload = waiting ? null : await checkWorkload(tx, role, actor.id, acknowledgement);
    if (workload && !workload.ok) return workload;

    const now = new Date();
    const result = await tx.workOrder.updateMany({
      where: {
        id,
        revision,
        cancelledAt: null,
        status: 'PUBLISHED',
        ...(review
          ? {
              reviewerId: null,
              assignedToId: current.assignedToId,
              executionStatus: 'AWAITING_REVIEW' as const,
              submissionNumber: current.submissionNumber,
            }
          : { assignedToId: null }),
      },
      data: {
        ...(review
          ? {
              reviewerId: actor.id,
              reviewerClaimedAt: now,
              executionStatus: 'UNDER_REVIEW' as const,
            }
          : { assignedToId: actor.id, claimedAt: now }),
        updatedBy: actor.id,
        revision: { increment: 1 },
      },
    });
    if (result.count !== 1) return unavailable;
    const history = {
      workOrderId: id,
      actorId: actor.id,
      revision: revision + 1,
      referenceNumber: current.referenceNumber,
      templateVersionId: current.templateVersionId,
      createdAt: now,
    };
    await tx.workOrderHistory.create({
      data: {
        ...history,
        submissionId: snapshot?.id,
        event: review ? 'REVIEW_CLAIMED' : 'CLAIMED',
      },
    });
    if (workload && workload.active === workload.recommended) {
      await tx.workOrderHistory.create({
        data: {
          ...history,
          submissionId: snapshot?.id,
          event: 'WORKLOAD_THRESHOLD_EXCEEDED',
          activeWorkload: workload.active + 1,
          recommendedWorkload: workload.recommended,
        },
      });
    }
    return { ok: true, alreadyAssigned: false, referenceNumber: current.referenceNumber } as const;
  });
}

const executionFields = {
  revision: true,
  executionStatus: true,
  enRouteAt: true,
  startedAt: true,
  draftSavedAt: true,
  submittedAt: true,
} as const;

export async function executeWorkOrder(input: unknown) {
  const actor = await requireWorker();
  const parsed = executionCommand.safeParse(input);
  if (!parsed.success) return failure('Invalid work order action or revision.');
  const command = parsed.data;
  const { id, revision } = command;
  const where = { id, assignedToId: actor.id, cancelledAt: null, status: 'PUBLISHED' as const };
  // Verify bytes outside the SQLite transaction. Evidence rows are immutable.
  const verified = new Set<string>();
  const resubmitting = command.action === 'resubmit';
  const submitting = command.action === 'submit' || resubmitting;
  if (submitting) {
    try {
      const files = await db.workOrderEvidence.findMany({
        where: {
          current: { isNot: null },
          workOrderId: id,
          workOrder: {
            ...where,
            revision,
            executionStatus: resubmitting ? 'REVISION_REQUESTED' : 'IN_PROGRESS',
          },
        },
        select: { id: true, sizeBytes: true, sha256: true },
      });
      for (const file of files) {
        await readEvidence(file);
        verified.add(file.id);
      }
    } catch {
      return failure(
        'Unable to verify the supporting evidence. Check the saved files and try again.',
      );
    }
  }
  return writeOrder(
    actor,
    'WORKER',
    async (tx) => {
      await lockOrders(tx, id);
      const record = await tx.workOrder.findFirst({
        where,
        select: { ...executionFields, submissionNumber: true, reviewerId: true },
      });
      if (!record) return conflict;
      const { submissionNumber, reviewerId, ...order } = record;
      const targetStatus = resubmitting && reviewerId ? 'UNDER_REVIEW' : 'AWAITING_REVIEW';
      const submitted =
        order.executionStatus === 'AWAITING_REVIEW' || order.executionStatus === 'UNDER_REVIEW';
      if (!submitted && (revision > order.revision || revision < order.revision - 1))
        return conflict;
      if (submitted && (!submitting || resubmitting !== submissionNumber > 1)) return conflict;
      const now = new Date();
      let event: WorkOrderEvent;
      let data: Pick<
        Prisma.WorkOrderUncheckedUpdateInput,
        | 'executionStatus'
        | 'responses'
        | 'draftSavedAt'
        | 'draftSavedById'
        | 'submittedAt'
        | 'enRouteAt'
        | 'startedAt'
      >;
      if (command.action === 'saveDraft' || submitting) {
        const correcting = order.executionStatus === 'REVISION_REQUESTED';
        if (!submitted && !correcting && order.executionStatus !== 'IN_PROGRESS') return conflict;
        if (!submitted && submitting && resubmitting !== correcting) return conflict;
        const saved = await workerForm(tx, id, actor.id, record);
        // A later claim or review draft can advance the order beyond the submitted revision.
        if (submitted && revision !== saved.revision - 1 && revision !== saved.revision)
          return conflict;
        // A new owner may view the snapshot but cannot replay the previous worker's submission.
        if (
          submitted &&
          (await tx.workOrderHistory.findFirst({
            where: {
              workOrderId: id,
              revision: { gt: saved.revision },
              assignment: { role: 'WORKER' },
              event: { in: ['ASSIGNMENT_RELEASED', 'ASSIGNMENT_REASSIGNED'] },
            },
            select: { id: true },
          }))
        )
          return conflict;
        const { name, description, definition } = saved.templateVersion;
        const template = publishSchema.safeParse({
          name,
          description: description ?? undefined,
          definition,
        });
        if (!template.success) return failure('The finalized work order form is invalid.');
        const answers = validateResponses(
          template.data.definition,
          command.responses,
          saved.evidence,
          submitting ? 'submission' : 'draft',
        );
        if (!answers.success)
          return {
            ...failure('Check the highlighted responses.'),
            issues: answers.error.issues.map(({ path, message }) => ({ path, message })),
          };
        const unchanged = isDeepStrictEqual(saved.responses, answers.data);
        if (submitted) {
          return unchanged
            ? ({
                ok: true,
                ...order,
                revision: saved.revision,
                submittedAt: saved.submittedAt,
                executionStatus: targetStatus,
              } as const)
            : conflict;
        }
        if (submitting) {
          if (
            saved.evidence.length !== verified.size ||
            saved.evidence.some((file) => !verified.has(file.id))
          )
            return conflict;
          event = resubmitting ? 'RESUBMITTED_FOR_REVIEW' : 'SUBMITTED_FOR_REVIEW';
          data = { responses: answers.data, executionStatus: targetStatus, submittedAt: now };
        } else {
          if (unchanged) return { ok: true, ...order } as const;
          event = 'RESPONSES_SAVED';
          data = { responses: answers.data, draftSavedAt: now, draftSavedById: actor.id };
        }
      } else if (command.action === 'enRoute') {
        if (order.executionStatus === 'EN_ROUTE') return { ok: true, ...order } as const;
        if (order.executionStatus !== null) return conflict;
        event = 'EN_ROUTE';
        data = { executionStatus: 'EN_ROUTE', enRouteAt: now };
      } else {
        if (order.executionStatus === 'IN_PROGRESS') return { ok: true, ...order } as const;
        if (order.executionStatus !== null && order.executionStatus !== 'EN_ROUTE') return conflict;
        event = 'WORK_STARTED';
        data = { executionStatus: 'IN_PROGRESS', startedAt: now };
      }
      if (order.revision !== revision) return conflict;
      const updated = await tx.workOrder.update({
        where: { ...where, revision, executionStatus: order.executionStatus },
        data: { ...data, updatedBy: actor.id, revision: { increment: 1 } },
        select: { ...executionFields, referenceNumber: true, templateVersionId: true },
      });
      const { referenceNumber, templateVersionId, ...state } = updated;
      // Re-read after SQLite's AFTER trigger. A missing snapshot must roll back the submit.
      const snapshot = submitting
        ? await tx.workOrderSubmission.findUniqueOrThrow({
            where: {
              workOrderId_number: { workOrderId: id, number: submissionNumber + 1 },
              revision: state.revision,
              submittedBy: actor.id,
              templateVersionId,
            },
            select: { id: true },
          })
        : null;
      await tx.workOrderHistory.create({
        data: {
          workOrderId: id,
          submissionId: snapshot?.id,
          referenceNumber,
          templateVersionId,
          actorId: actor.id,
          event,
          revision: state.revision,
          createdAt: now,
        },
      });
      return { ok: true, ...state } as const;
    },
    'Unable to update this work order. Check My Work before trying again.',
  );
}

export async function writeOrder<T>(
  actor: Actor,
  role: 'ADMIN' | 'WORKER' | 'REVIEWER',
  write: (tx: Prisma.TransactionClient) => Promise<T>,
  errorMessage?: string,
) {
  try {
    return await writeTransaction(db, async (tx) => {
      if (!(await authorizeOrderWrite(tx, actor, role)) || Date.now() >= actor.deadline)
        return denied;
      await reserveWriter(tx);
      const result = await write(tx);
      if (Date.now() >= actor.deadline) throw denied;
      return result;
    });
  } catch (error) {
    if (error === denied) return denied;
    if (isWriteConflict(error)) return conflict;
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (['P2002', 'P2025', 'P2003'].includes(error.code)) return conflict;
    }
    if (errorMessage) return failure(errorMessage);
    if (role === 'REVIEWER') return failure('Unable to claim the review. Refresh and try again.');
    return role === 'WORKER'
      ? failure('Unable to claim the work order. Refresh and try again.')
      : failure('Unable to save the work order. Refresh the directory before trying again.');
  }
}
