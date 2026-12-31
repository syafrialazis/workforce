import 'server-only';
import { replacementWhere } from './assignment-directory';
import type { z } from 'zod';
import type { Prisma } from '@/generated/prisma/client';
import { requireAdministrator } from '@/lib/auth/authorization';
import { writeOrder } from './mutations';
import { lockAccount } from '@/lib/write-transaction';
import { lockOrders } from './write-locks';
import { invalidateRequests, resolveRequest } from './assignment-requests';
import { approveRequestCommand, assignmentCommand } from './validation';
import { activeReviews, activeWork, checkWorkload } from './workload';

const conflict = {
  ok: false,
  message: 'The assignment has changed or is unavailable. Refresh the work order.',
} as const;

export async function changeAssignment(input: unknown) {
  const actor = await requireAdministrator();
  const parsed = assignmentCommand.safeParse(input);
  if (!parsed.success)
    return { ok: false, message: 'Check the assignment, replacement and reason.' } as const;
  return writeOrder(
    actor,
    'ADMIN',
    (tx) => applyAssignmentChange(tx, actor.id, parsed.data),
    'Unable to change the assignment. Refresh the work order and try again.',
  );
}

export async function approveAssignmentRequest(input: unknown) {
  const actor = await requireAdministrator();
  const parsed = approveRequestCommand.safeParse(input);
  if (!parsed.success)
    return { ok: false, message: 'Check the request, replacement and decision reason.' } as const;
  const { requestId, revision, replacementId, acknowledgement, reason } = parsed.data;
  return writeOrder(
    actor,
    'ADMIN',
    async (tx) => {
      const request = await tx.workOrderAssignmentRequest.findUnique({ where: { id: requestId } });
      if (
        !request ||
        (request.type === 'RELEASE' && (replacementId || acknowledgement)) ||
        (request.type === 'REASSIGNMENT' && !replacementId)
      )
        return conflict;
      if (
        request.status === 'APPROVED' &&
        request.resolvedById === actor.id &&
        request.resolutionReason === reason &&
        request.replacementId === (replacementId ?? null)
      )
        return { ok: true } as const;
      if (request.status !== 'PENDING') return conflict;
      const base = {
        id: request.workOrderId,
        assignmentId: request.assignmentId,
        revision,
        reason,
      };
      const result = await applyAssignmentChange(
        tx,
        actor.id,
        replacementId
          ? { ...base, action: 'reassign', replacementId, acknowledgement }
          : { ...base, action: 'release' },
        requestId,
      );
      return result.ok ? ({ ok: true } as const) : result;
    },
    'Unable to approve the request. Please refresh the page and try again.',
  );
}

async function applyAssignmentChange(
  tx: Prisma.TransactionClient,
  actorId: string,
  command: z.infer<typeof assignmentCommand>,
  requestId?: string,
) {
  const { id, revision, assignmentId, reason } = command;
  await lockOrders(tx, id);
  const period = await tx.workOrderAssignment.findUnique({
    where: { id: assignmentId, workOrderId: id },
    select: {
      role: true,
      userId: true,
      endedAt: true,
      requests: { where: { status: 'PENDING' }, select: { id: true } },
      workOrder: {
        select: {
          revision: true,
          status: true,
          executionStatus: true,
          assignedToId: true,
          reviewerId: true,
          referenceNumber: true,
          templateVersionId: true,
          submissionNumber: true,
        },
      },
    },
  });
  if (!period) return conflict;
  const { role, userId, workOrder: order } = period;
  const review = role === 'REVIEWER';
  const owner = review ? order.reviewerId : order.assignedToId;
  const replacement = command.action === 'reassign' ? command.replacementId : null;
  const event = replacement ? 'ASSIGNMENT_REASSIGNED' : 'ASSIGNMENT_RELEASED';
  const success = {
    ok: true,
    revision: revision + 1,
    referenceNumber: order.referenceNumber,
  } as const;
  if (period.endedAt) {
    if (requestId) return conflict;
    // Only acknowledge the identical immediately preceding change.
    if (
      order.revision === revision + 1 &&
      owner === replacement &&
      (await tx.workOrderHistory.findFirst({
        where: {
          workOrderId: id,
          assignmentId,
          assignmentRequestId: null,
          actorId,
          event,
          revision: revision + 1,
          assignmentReason: reason,
        },
        select: { id: true },
      }))
    )
      return success;
    return conflict;
  }
  const state = order.executionStatus;
  if (
    command.expectedPendingId !== undefined &&
    command.expectedPendingId !== (period.requests[0]?.id ?? null)
  )
    return conflict;
  if (
    order.status !== 'PUBLISHED' ||
    state === 'COMPLETED' ||
    order.revision !== revision ||
    owner !== userId ||
    (review && state !== 'UNDER_REVIEW' && state !== 'REVISION_REQUESTED')
  )
    return conflict;

  const submission = order.submissionNumber
    ? await tx.workOrderSubmission.findUnique({
        where: {
          workOrderId_number: { workOrderId: id, number: order.submissionNumber },
          templateVersionId: order.templateVersionId,
        },
        select: { id: true },
      })
    : null;
  if (
    (state === 'AWAITING_REVIEW' || state === 'UNDER_REVIEW' || state === 'REVISION_REQUESTED') &&
    !submission
  )
    return conflict;

  let threshold;
  if (command.action === 'reassign') {
    const candidate = command.replacementId;
    await lockAccount(tx, candidate);
    const eligible =
      candidate !== owner &&
      candidate !== (review ? order.assignedToId : order.reviewerId) &&
      (await tx.user.findFirst({
        where: {
          AND: [replacementWhere(id, role, userId), { id: candidate }],
        },
        select: { id: true },
      }));
    if (!eligible)
      return { ok: false, message: 'Select an eligible replacement for this assignment.' } as const;

    // A transfer preserves whether the role is active, including an execution restart.
    const active = await tx.workOrder.findUnique({
      where: { id, ...(review ? activeReviews : activeWork) },
      select: { id: true },
    });
    if (active) {
      const workload = await checkWorkload(tx, role, candidate, command.acknowledgement);
      if (!workload.ok) return workload;
      if (workload.active === workload.recommended) {
        threshold = {
          activeWorkload: workload.active + 1,
          recommendedWorkload: workload.recommended,
        };
      }
    }
  }

  const now = new Date();
  // Approve while the period is open. A failed order update rolls it back.
  if (requestId) await resolveRequest(tx, requestId, 'APPROVED', actorId, reason, now, replacement);
  await tx.workOrder.update({
    select: { id: true },
    where: {
      id,
      revision,
      cancelledAt: null,
      status: 'PUBLISHED',
      executionStatus: state,
      assignments: { some: { id: assignmentId, endedAt: null } },
      ...(review ? { reviewerId: userId } : { assignedToId: userId }),
    },
    data: {
      updatedBy: actorId,
      updatedAt: now,
      revision: { increment: 1 },
      ...(review
        ? {
            reviewerId: replacement,
            reviewerClaimedAt: replacement ? now : null,
            executionStatus: !replacement && state === 'UNDER_REVIEW' ? 'AWAITING_REVIEW' : state,
          }
        : {
            assignedToId: replacement,
            claimedAt: replacement ? now : null,
            startedAt: null,
            enRouteAt: null,
            executionStatus: state === 'EN_ROUTE' || state === 'IN_PROGRESS' ? null : state,
          }),
    },
  });
  const history = {
    workOrderId: id,
    actorId,
    revision: revision + 1,
    createdAt: now,
    referenceNumber: order.referenceNumber,
    templateVersionId: order.templateVersionId,
    submissionId: submission?.id,
  };
  if (!requestId) await invalidateRequests(tx, id, actorId, now, { assignmentId });
  await tx.workOrderHistory.create({
    data: {
      ...history,
      assignmentId,
      assignmentRequestId: requestId,
      event,
      assignmentReason: reason,
    },
  });
  if (threshold) {
    const incoming = await tx.workOrderAssignment.findFirstOrThrow({
      where: { workOrderId: id, role, endedAt: null },
      select: { id: true },
    });
    await tx.workOrderHistory.create({
      data: {
        ...history,
        ...threshold,
        assignmentId: incoming.id,
        event: 'WORKLOAD_THRESHOLD_EXCEEDED',
      },
    });
  }
  return success;
}
