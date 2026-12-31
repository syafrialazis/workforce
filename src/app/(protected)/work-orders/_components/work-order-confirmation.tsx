import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import { Textarea } from '@/components/ui/textarea';
import { Label, RequiredMark } from '@/components/ui/label';
import { cancelOrder, deleteDraft, unpublishWorkOrder } from '../actions';

export type Decision = {
  button?: HTMLButtonElement;

  order: { id: string; revision: number; referenceNumber: string };
} & (
  { action: 'cancel'; pendingIds: string[]; owners: string[] } | { action: 'unpublish' | 'delete' }
);

export function WorkOrderConfirmation({
  decision,
  restoreFocus,
  close,
  complete,
}: {
  decision: Decision;
  restoreFocus: () => void;
  close: () => void;
  complete: () => void;
}) {
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const { action, order } = decision;
  const deleting = action === 'delete';
  const cancelling = action === 'cancel';
  const [reason, setReason] = useState('');
  const label = cancelling
    ? 'Cancel work order'
    : deleting
      ? 'Delete draft'
      : 'Unpublish work order';
  async function confirm() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    const execute = deleting ? deleteDraft : unpublishWorkOrder;
    try {
      const result = cancelling
        ? await cancelOrder({
            id: order.id,
            revision: order.revision,
            pendingIds: decision.pendingIds,
            reason,
            confirmed: true,
          })
        : await execute({ id: order.id, revision: order.revision });
      if (result.ok)
        toast.success(
          cancelling
            ? 'Work order cancelled.'
            : deleting
              ? 'Draft work order deleted.'
              : 'Work order returned to draft.',
        );
      else {
        toast.error(result.message);
        if (cancelling) return;
      }
      complete();
    } catch {
      toast.error(
        'Unable to confirm the outcome. Check the work order directory before trying again.',
      );
      if (!cancelling) complete();
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !inFlight.current) close();
      }}
    >
      <AlertDialogContent
        className="max-h-[90dvh] overflow-y-auto"
        aria-busy={pending}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (decision.button?.isConnected) decision.button.focus();
          else restoreFocus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{label}?</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            {cancelling
              ? `Cancelling work order ${order.referenceNumber} will terminate all execution and review activities, close outstanding assignments, and invalidate pending assignment requests. All saved work, supporting evidence, and historical records will be retained. This action cannot be undone.`
              : deleting
                ? `Draft work order ${order.referenceNumber} will be permanently deleted. Its reference number will not be reused. This action cannot be undone.`
                : `Work order ${order.referenceNumber} will be reverted to draft status. Its reference number and publication history will be preserved.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {cancelling && (
          <div className="space-y-2 text-sm">
            <div className="rounded-lg bg-blue-50 p-3 text-slate-700">
              {decision.owners.map((owner) => (
                <p key={owner}>{owner}</p>
              ))}
              <p>Pending requests: {decision.pendingIds.length}</p>
            </div>
            <Label htmlFor="cancel-reason">
              Reason
              <RequiredMark />
            </Label>
            <Textarea
              id="cancel-reason"
              maxLength={2000}
              disabled={pending}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="ghost" disabled={pending}>
              {cancelling ? 'Keep work order' : 'Cancel'}
            </Button>
          </AlertDialogCancel>
          <Button
            disabled={pending || (cancelling && !reason.trim())}
            className={cancelling || deleting ? 'bg-red-700 hover:bg-red-800' : ''}
            onClick={confirm}
          >
            {pending && cancelling
              ? 'Cancelling...'
              : pending
                ? deleting
                  ? 'Deleting…'
                  : 'Unpublishing…'
                : label}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
