import 'server-only';
import { publishSchema } from '@/lib/templates/validation';
import { validateResponses } from './responses';
import { z } from 'zod';
import type { Prisma, WorkOrder } from '@/generated/prisma/client';

const templateVersion = {
  select: { name: true, description: true, version: true, definition: true },
} as const;
export const evidenceFields = {
  id: true,
  fieldId: true,
  originalName: true,
  mediaType: true,
  sizeBytes: true,
  uploadedAt: true,
} as const;

export const snapshotFields = {
  revision: true,
  submittedAt: true,
  responses: true,
  templateVersion,
  evidence: { select: { evidence: { select: evidenceFields } } },
} as const;

export function approvedSubmission(
  order: Pick<
    WorkOrder,
    | 'id'
    | 'status'
    | 'cancelledAt'
    | 'executionStatus'
    | 'completedAt'
    | 'submissionNumber'
    | 'templateVersionId'
  >,
) {
  if (
    order.status !== 'PUBLISHED' ||
    order.cancelledAt ||
    order.executionStatus !== 'COMPLETED' ||
    !order.completedAt ||
    order.submissionNumber < 1
  )
    return null;
  return {
    workOrderId: order.id,
    number: order.submissionNumber,
    templateVersionId: order.templateVersionId,
    review: { decision: 'APPROVE', finalizedAt: { not: null }, finalizedById: { not: null } },
  } satisfies Prisma.WorkOrderSubmissionWhereInput;
}

export const submissionAddress = z.strictObject({
  id: z.uuid().toLowerCase(),
  number: z.int().positive().max(2147483647),
});

export function reviewerScope(
  actor: { id: string; version: number },
  { id, number }: z.infer<typeof submissionAddress>,
) {
  return {
    workOrderId: id,
    number,
    submittedBy: { not: actor.id },
    workOrder: {
      cancelledAt: null,
      status: 'PUBLISHED',
      executionStatus: { in: ['UNDER_REVIEW', 'REVISION_REQUESTED'] },
      submissionNumber: number,
      reviewerId: actor.id,
      assignments: { none: { role: 'WORKER', userId: actor.id } },
      reviewer: { role: 'REVIEWER', isActive: true, sessionVersion: actor.version },
    },
  } satisfies Prisma.WorkOrderSubmissionWhereInput;
}

export function reviewerForm(
  tx: Prisma.TransactionClient,
  actor: { id: string; version: number },
  address: z.infer<typeof submissionAddress>,
) {
  return submittedForm(tx, reviewerScope(actor, address));
}

async function submittedForm(
  tx: Prisma.TransactionClient,
  where: Prisma.WorkOrderSubmissionWhereInput,
) {
  const { evidence, ...snapshot } = await tx.workOrderSubmission.findFirstOrThrow({
    where,
    select: snapshotFields,
  });
  return { ...snapshot, evidence: evidence.map((link) => link.evidence) };
}

// Both callers read the worker-owned order and its form in the same transaction.
export async function workerForm(
  tx: Prisma.TransactionClient,
  id: string,
  workerId: string,
  order: Pick<WorkOrder, 'executionStatus' | 'submissionNumber'>,
) {
  const owner = { id, assignedToId: workerId, cancelledAt: null, status: 'PUBLISHED' as const };
  if (order.executionStatus === 'IN_PROGRESS' || order.executionStatus === 'REVISION_REQUESTED') {
    return tx.workOrder.findFirstOrThrow({
      where: {
        ...owner,
        executionStatus: order.executionStatus,
        submissionNumber: order.submissionNumber,
      },
      select: {
        revision: true,
        submittedAt: true,
        responses: true,
        templateVersion,
        evidence: { where: { current: { isNot: null } }, select: evidenceFields },
      },
    });
  }

  return submittedForm(tx, {
    workOrderId: id,
    number: order.submissionNumber,
    workOrder: {
      ...owner,
      submissionNumber: order.submissionNumber,
      executionStatus: { in: ['AWAITING_REVIEW', 'UNDER_REVIEW'] },
    },
  });
}

export function validatedForm(
  {
    templateVersion,
    responses,
    evidence,
  }: Pick<Awaited<ReturnType<typeof workerForm>>, 'templateVersion' | 'responses' | 'evidence'>,
  mode: 'draft' | 'submission',
) {
  const { version, description, name, definition } = templateVersion;
  const template = publishSchema.safeParse({
    name,
    description: description ?? undefined,
    definition,
  });
  if (!template.success) throw new Error('The finalized work order form is invalid.');
  const result = validateResponses(template.data.definition, responses ?? {}, evidence, mode);
  if (!result.success) throw new Error('The saved work order responses are invalid.');
  return { templateVersion: { ...template.data, version }, responses: result.data };
}
