import 'server-only';
import { requireAdministrator } from '@/lib/auth/authorization';
import { writeOrder } from './mutations';
import { lockOrders } from './write-locks';
import { untouchedScope } from './queries';
import { amendmentChanges, amendmentCommand, amendmentDetails } from './validation';

const conflict = {
  ok: false,
  message: 'The order changed or is unavailable. Review the latest details before amending it.',
} as const;

export async function amendWorkOrder(input: unknown) {
  const actor = await requireAdministrator();
  const parsed = amendmentCommand.safeParse(input);
  if (!parsed.success)
    return {
      ok: false,
      message: 'Please enter a reason up to 2,000 characters.',
    } as const;
  const { id, revision, reason, changes } = parsed.data;
  return writeOrder(
    actor,
    'ADMIN',
    async (tx) => {
      await lockOrders(tx, id);
      const active = { id, status: 'PUBLISHED' as const, cancelledAt: null, completedAt: null };
      const order = await tx.workOrder.findUnique({
        where: active,
        select: {
          revision: true,
          referenceNumber: true,
          templateVersionId: true,
          executionStatus: true,
          title: true,
          instructions: true,
          targetAsset: true,
          location: true,
          latitude: true,
          longitude: true,
          priority: true,
          dueDate: true,
          assignments: { where: { endedAt: null }, select: { id: true, role: true, userId: true } },
        },
      });
      if (!order) return conflict;
      if (order.revision !== revision) {
        if (order.revision !== revision + 1) return conflict;
        const prior = await tx.workOrderHistory.findFirst({
          where: {
            workOrderId: id,
            revision: order.revision,
            actorId: actor.id,
            event: 'AMENDED',
            administrativeReason: reason,
          },
          select: { administrativeDetails: true },
        });
        const audit = amendmentDetails.safeParse(prior?.administrativeDetails);
        return audit.success &&
          audit.data.changes.length === Object.keys(changes).length &&
          audit.data.changes.every(({ field, after }) => changes[field] === after)
          ? ({ ok: true } as const)
          : conflict;
      }
      const diff = amendmentChanges(order, changes);
      if (!diff.length) return { ok: false, message: 'No changes to save.' } as const;
      const next = { ...order, ...changes };
      if ((next.latitude == null) !== (next.longitude == null))
        return { ok: false, message: 'Enter both coordinates or clear both fields.' } as const;
      const scope = diff.some(({ field }) => field !== 'priority' && field !== 'dueDate');
      const now = new Date();
      const updated = await tx.workOrder.updateMany({
        where: { ...active, revision, ...(scope && untouchedScope) },
        data: { ...changes, updatedBy: actor.id, updatedAt: now, revision: { increment: 1 } },
      });
      if (updated.count !== 1)
        return scope
          ? ({
              ok: false,
              message: 'Only priority and due date can change after assignment.',
            } as const)
          : conflict;
      await tx.workOrderHistory.create({
        data: {
          workOrderId: id,
          referenceNumber: order.referenceNumber,
          templateVersionId: order.templateVersionId,
          event: 'AMENDED',
          actorId: actor.id,
          revision: revision + 1,
          createdAt: now,
          administrativeReason: reason,
          administrativeDetails: {
            changes: diff,
            executionStatus: order.executionStatus,
            assignments: order.assignments,
          },
        },
      });
      return { ok: true } as const;
    },
    'Unable to save the amendment. Please check the order history before retrying.',
  );
}
