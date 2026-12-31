import { useRef, useState } from 'react';
import type { WorkOrderExecutionStatus } from '@/generated/prisma/enums';
import { useRouter } from 'next/navigation';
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

export type ClaimTarget = {
  executionStatus?: WorkOrderExecutionStatus | null;
  id: string;
  revision: number;
  referenceNumber: string;
  title: string;
  button?: HTMLButtonElement;
};

export function ClaimConfirmation({
  order,
  claim,
  review = false,
  cancel,
  restore,
  complete,
}: {
  order: ClaimTarget;
  claim: typeof import('../../(worker)/actions').claim;
  review?: boolean;
  cancel: () => void;
  restore: () => void;
  complete: () => void;
}) {
  const unit = review ? 'review' : 'work order';
  const destination = review ? 'My Reviews' : 'My Work';
  const router = useRouter();
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const [warning, setWarning] = useState<{ active: number; recommended: number }>();
  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    try {
      const result = await claim({
        id: order.id,
        revision: order.revision,
        acknowledgement: warning,
      });
      if ('warning' in result) {
        setWarning(result.warning);
        inFlight.current = false;
        setPending(false);
        return;
      }
      if (result.ok)
        toast.success(
          result.alreadyAssigned
            ? 'This ' + unit + ' is already assigned to you.'
            : (review ? 'Review for ' : 'Work order ') + result.referenceNumber + ' claimed.',
          {
            action: {
              label: 'View ' + destination,
              onClick: () => router.push(review ? '/my-reviews' : '/my-work'),
            },
          },
        );
      else toast.error(result.message);
    } catch {
      toast.error('Unable to confirm the claim. Check ' + destination + ' before trying again.');
    }
    complete();
  }
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !inFlight.current) cancel();
      }}
    >
      <AlertDialogContent
        aria-busy={pending}
        className="max-h-[90dvh] overflow-y-auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restore();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {warning ? 'Exceed the recommended workload?' : 'Claim ' + unit + '?'}
          </AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            <span className="mb-2 block font-medium text-slate-900">
              {order.referenceNumber} · {order.title}
            </span>
            {warning ? (
              <span role="alert" className="block rounded-lg bg-blue-50 p-3 text-slate-900">
                Claiming this {unit} will increase your active assignments from {warning.active} to{' '}
                {warning.active + 1}. The recommended workload is {warning.recommended}. You can
                still proceed.
              </span>
            ) : !review &&
              (order.executionStatus === 'AWAITING_REVIEW' ||
                order.executionStatus === 'UNDER_REVIEW') ? (
              'This order is currently under review and is excluded from your active workload until a revision is requested.'
            ) : !review && order.executionStatus === 'REVISION_REQUESTED' ? (
              'This order will be assigned to you for revision and will appear in My Work.'
            ) : (
              'This ' + unit + ' will be assigned to you and appear in ' + destination + '.'
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="ghost" disabled={pending}>
              Cancel
            </Button>
          </AlertDialogCancel>
          <Button disabled={pending} onClick={submit}>
            {pending ? 'Claiming…' : warning ? 'Claim anyway' : 'Claim ' + unit}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
