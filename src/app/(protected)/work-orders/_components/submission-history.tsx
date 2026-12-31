import { useEffect, useState } from 'react';
import { ReviewerComment, TemplateForm } from '@/components/templates/template-form';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { formatDate } from '@/lib/date';
import { fetchHistoricalSubmission } from '../actions';

type Snapshot = NonNullable<Awaited<ReturnType<typeof fetchHistoricalSubmission>>>;

export function SubmissionHistory({
  id,
  number,
  reference,
  zone,
}: {
  id: string;
  number: number;
  reference: string;
  zone: string;
}) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <button
          type="button"
          className="mt-1 font-medium text-primary underline underline-offset-2"
        >
          View Submission #{number}
        </button>
      </SheetTrigger>
      <SheetContent className="w-full gap-0 sm:max-w-2xl">
        <SheetHeader className="border-b p-6">
          <SheetTitle className="text-xl">Submission #{number}</SheetTitle>
          <SheetDescription>{reference}</SheetDescription>
        </SheetHeader>
        <SubmissionContent id={id} number={number} zone={zone} />
        <SheetFooter className="flex-row justify-end border-t p-5">
          <SheetClose asChild>
            <Button variant="ghost">Close</Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function SubmissionContent({ id, number, zone }: { id: string; number: number; zone: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>();
  useEffect(() => {
    let current = true;
    fetchHistoricalSubmission({ id, number }).then(
      (value) => {
        if (current) setSnapshot(value);
      },
      () => {
        if (current) setSnapshot(null);
      },
    );
    return () => {
      current = false;
    };
  }, [id, number]);
  if (!snapshot)
    return (
      <p role="status" className="flex-1 px-6 py-5">
        {snapshot === undefined
          ? 'Loading submission…'
          : 'Submission unavailable. Close and reopen to try again.'}
      </p>
    );
  return <SubmissionBody snapshot={snapshot} zone={zone} />;
}

export function SubmissionBody({ snapshot, zone }: { snapshot: Snapshot; zone: string }) {
  const { templateVersion, review } = snapshot;
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm wrap-anywhere">
      <section className="space-y-1 rounded-xl bg-blue-50 p-4">
        <h3 className="font-semibold text-primary">
          {templateVersion.name} · Version {templateVersion.version}
        </h3>
        <p>
          Submitted by {snapshot.worker} on {formatDate(snapshot.submittedAt, zone)}
        </p>
        {review ? (
          <>
            <p className="pt-2 font-semibold">
              {review.decision === 'APPROVE' ? 'Approved' : 'Revision requested'} by{' '}
              {review.reviewer} on {formatDate(review.finalizedAt, zone)}
            </p>
            {review.remarks && (
              <div className="pt-2">
                <h4 className="font-semibold">
                  {review.decision === 'APPROVE' ? 'Overall remarks' : 'Reason for revision'}
                </h4>
                <p className="whitespace-pre-wrap">{review.remarks}</p>
              </div>
            )}
          </>
        ) : (
          <p>No finalized review.</p>
        )}
      </section>
      {templateVersion.description && (
        <p className="whitespace-pre-wrap text-slate-600">{templateVersion.description}</p>
      )}
      <TemplateForm
        definition={templateVersion.definition}
        responses={{ values: snapshot.responses, errors: {}, disabled: true }}
        evidence={{
          readOnly: true,
          orderId: snapshot.id,
          submissionNumber: snapshot.number,
          files: snapshot.evidence,
          zone,
        }}
        afterField={
          review ? ({ id }) => <ReviewerComment comment={review.comments[id]} /> : undefined
        }
      />
    </div>
  );
}
