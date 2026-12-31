import 'server-only';
import { replacementWhere } from './assignment-directory';
import type { Prisma } from '@/generated/prisma/client';
import { requireAdministrator, requireAssignee } from '@/lib/auth/authorization';
import { lockAccount } from '@/lib/write-transaction';
import { writeOrder } from './mutations';
import { lockOrders } from './write-locks';
import { createRequestCommand, rejectRequestCommand, withdrawRequestCommand } from './validation';

const unavailable = {
  ok: false,
  message:
    'This request or assignment is no longer available. Please refresh the page and try again.',
} as const;
const invalid = {
  ok: false,
  message: 'Please verify the assignment request details and provide a valid reason.',
} as const;
const failed = 'Unable to save the assignment request. Please try again.';

const orderFields = { referenceNumber: true, templateVersionId: true, revision: true } as const;

export async function createAssignmentRequest(input: unknown) {
  const actor = await requireAssignee();
  const parsed = createRequestCommand.safeParse(input);
  if (!parsed.success) return invalid;
  const { assignmentId, creationRequestId, type, reason } = parsed.data;
  const nominatedUserId = type === 'REASSIGNMENT' ? (parsed.data.nominatedUserId ?? null) : null;
  const requestedById = actor.id;
  return writeOrder(
    actor,
    actor.role,
    async (tx) => {
      const prior = await tx.workOrderAssignmentRequest.findUnique({
        where: { requestedById_creationRequestId: { requestedById, creationRequestId } },
      });
      if (prior)
        return prior.assignmentId === assignmentId &&
          prior.type === type &&
          prior.reason === reason &&
          prior.nominatedUserId === nominatedUserId
          ? ({ ok: true, requestId: prior.id } as const)
          : unavailable;

      const period = await tx.workOrderAssignment.findFirst({
        where: {
          id: assignmentId,
          userId: actor.id,
          role: actor.role,
          endedAt: null,
          workOrder: {
            cancelledAt: null,
            status: 'PUBLISHED',
            completedAt: null,
            ...(actor.role === 'WORKER' ? { assignedToId: actor.id } : { reviewerId: actor.id }),
          },
          requests: { none: { status: 'PENDING' } },
        },
        select: { workOrderId: true, workOrder: { select: orderFields } },
      });
      if (!period) return unavailable;
      const { workOrderId, workOrder } = period;
      await lockOrders(tx, workOrderId);
      if (nominatedUserId) await lockAccount(tx, nominatedUserId);
      if (
        nominatedUserId &&
        !(await tx.user.findFirst({
          where: {
            AND: [replacementWhere(workOrderId, actor.role, actor.id), { id: nominatedUserId }],
          },
          select: { id: true },
        }))
      )
        return {
          ok: false,
          message: 'Select an eligible nominee or proceed without a nomination.',
        } as const;
      const requestedAt = new Date();
      const { id } = await tx.workOrderAssignmentRequest.create({
        data: {
          assignmentId,
          workOrderId,
          requestedById,
          role: actor.role,
          creationRequestId,
          requestedAt,
          type,
          reason,
          nominatedUserId,
        },
        select: { id: true },
      });
      await tx.workOrderHistory.create({
        data: {
          ...workOrder,
          workOrderId,
          assignmentId,
          assignmentRequestId: id,
          actorId: actor.id,
          createdAt: requestedAt,
          event: 'ASSIGNMENT_REQUESTED',
        },
      });
      return { ok: true, requestId: id } as const;
    },
    failed,
  );
}

// Called only inside an authorized order transaction. A missed conditional update must abort it.
export async function resolveRequest(
  tx: Prisma.TransactionClient,
  requestId: string,
  status: 'WITHDRAWN' | 'REJECTED' | 'APPROVED' | 'INVALIDATED',
  actorId: string,
  reason: string,
  now: Date,
  replacementId: string | null = null,
) {
  const request = await tx.workOrderAssignmentRequest.update({
    where: { id: requestId, status: 'PENDING' },
    data: {
      status,
      resolvedById: actorId,
      resolvedAt: now,
      resolutionReason: reason,
      replacementId,
    },
    select: { assignmentId: true, workOrderId: true, workOrder: { select: orderFields } },
  });
  await tx.workOrderHistory.create({
    data: {
      ...request.workOrder,
      revision: request.workOrder.revision + (status === 'APPROVED' ? 1 : 0),
      assignmentId: request.assignmentId,
      workOrderId: request.workOrderId,
      assignmentRequestId: requestId,
      actorId,
      createdAt: now,
      event: `ASSIGNMENT_REQUEST_${status}`,
    },
  });
}

export async function invalidateRequests(
  tx: Prisma.TransactionClient,
  workOrderId: string,
  actorId: string,
  now: Date,
  cause: 'CANCELLED' | 'COMPLETED' | { assignmentId: string },
) {
  const assignmentId = typeof cause === 'object' ? cause.assignmentId : undefined;
  const pending = await tx.workOrderAssignmentRequest.findMany({
    where: { workOrderId, assignmentId, status: 'PENDING' },
    select: { id: true },
  });
  for (const request of pending)
    await resolveRequest(
      tx,
      request.id,
      'INVALIDATED',
      actorId,
      assignmentId
        ? 'Superseded by a direct administrator assignment change.'
        : cause === 'CANCELLED'
          ? 'Work order cancelled.'
          : 'Work order completed.',
      now,
    );
}

export async function withdrawAssignmentRequest(input: unknown) {
  const actor = await requireAssignee();
  const parsed = withdrawRequestCommand.safeParse(input);
  if (!parsed.success) return invalid;
  const { requestId, reason = 'Withdrawn by requester.' } = parsed.data;
  return writeOrder(
    actor,
    actor.role,
    async (tx) => {
      const request = await tx.workOrderAssignmentRequest.findFirst({
        where: { id: requestId, requestedById: actor.id, role: actor.role },
      });
      if (!request) return unavailable;
      if (request.status === 'WITHDRAWN' && request.resolutionReason === reason)
        return { ok: true } as const;
      if (request.status !== 'PENDING') return unavailable;
      await lockOrders(tx, request.workOrderId);
      await resolveRequest(tx, requestId, 'WITHDRAWN', actor.id, reason, new Date());
      return { ok: true } as const;
    },
    failed,
  );
}

export async function rejectAssignmentRequest(input: unknown) {
  const actor = await requireAdministrator();
  const parsed = rejectRequestCommand.safeParse(input);
  if (!parsed.success) return invalid;
  const { requestId, reason } = parsed.data;
  return writeOrder(
    actor,
    'ADMIN',
    async (tx) => {
      const request = await tx.workOrderAssignmentRequest.findUnique({ where: { id: requestId } });
      if (!request) return unavailable;
      if (
        request.status === 'REJECTED' &&
        request.resolvedById === actor.id &&
        request.resolutionReason === reason
      )
        return { ok: true } as const;
      if (request.status !== 'PENDING') return unavailable;
      await lockOrders(tx, request.workOrderId);
      await resolveRequest(tx, requestId, 'REJECTED', actor.id, reason, new Date());
      return { ok: true } as const;
    },
    failed,
  );
}
