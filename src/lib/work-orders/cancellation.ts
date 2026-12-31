import 'server-only';
import { requireAdministrator } from '@/lib/auth/authorization';
import { writeOrder } from './mutations';
import { lockOrders } from './write-locks';
import { invalidateRequests } from './assignment-requests';
import { cancellationCommand } from './validation';

export async function cancelWorkOrder(input: unknown) {
  const actor = await requireAdministrator();
  const parsed = cancellationCommand.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      message: 'Confirm cancellation and enter a reason of 1 to 2,000 characters.',
    } as const;
  const { id, revision, reason, pendingIds } = parsed.data;
  const conflict = {
    ok: false,
    message: 'Work order or requests changed. Reopen the details before cancelling.',
  } as const;
  return writeOrder(
    actor,
    'ADMIN',
    async (tx) => {
      await lockOrders(tx, id);
      const order = await tx.workOrder.findUnique({
        where: { id, status: 'PUBLISHED', completedAt: null },
        select: {
          revision: true,
          cancelledAt: true,
          status: true,
          executionStatus: true,
          referenceNumber: true,
          templateVersionId: true,
          assignments: { where: { endedAt: null }, select: { id: true, role: true, userId: true } },
          assignmentRequests: { where: { status: 'PENDING' }, select: { id: true } },
        },
      });
      if (!order) return conflict;
      if (order.cancelledAt) {
        const prior = await tx.workOrderHistory.findFirst({
          where: {
            workOrderId: id,
            event: 'CANCELLED',
            actorId: actor.id,
            revision: revision + 1,
            administrativeReason: reason,
          },
          select: { id: true },
        });
        return prior ? ({ ok: true } as const) : conflict;
      }
      const ids = order.assignmentRequests.map((r) => r.id).sort();
      if (order.revision !== revision || ids.join() !== pendingIds.sort().join()) return conflict;
      const now = new Date();
      const changed = await tx.workOrder.updateMany({
        where: { id, revision, status: 'PUBLISHED', completedAt: null, cancelledAt: null },
        data: { cancelledAt: now, revision: { increment: 1 }, updatedBy: actor.id, updatedAt: now },
      });
      if (changed.count !== 1) return conflict;
      await invalidateRequests(tx, id, actor.id, now, 'CANCELLED');
      await tx.workOrderHistory.create({
        data: {
          workOrderId: id,
          referenceNumber: order.referenceNumber,
          templateVersionId: order.templateVersionId,
          event: 'CANCELLED',
          revision: revision + 1,
          createdAt: now,
          actorId: actor.id,
          administrativeReason: reason,
          administrativeDetails: {
            previousStatus: order.status,
            previousExecutionStatus: order.executionStatus,
            assignments: order.assignments,
            invalidatedRequestIds: ids,
          },
        },
      });
      return { ok: true } as const;
    },
    'Unable to cancel the work order. Please verify its current status before retrying.',
  );
}
