import { CoordinateMap } from '@/components/maps/coordinate-map';
import type { MapConfig } from '@/lib/maps/config';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { AssignmentRequest } from '../../work-orders/_components/assignment-request';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
  SheetClose,
} from '@/components/ui/sheet';
import { formatDate } from '@/lib/date';
import {
  DetailRows,
  PriorityBadge,
  dueDateLabel,
} from '../../work-orders/_components/work-order-display';
import { inspectAvailable, inspectMine, loadSubmission, saveDraft, submitReview } from '../actions';
import type { DraftContent } from '@/lib/work-orders/review-drafts';
import { Label, RequiredMark } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select';
import { DiscardChangesDialog } from '@/components/ui/discard-changes-dialog';
import { useBeforeUnload } from '@/hooks/use-before-unload';
import { TemplateForm } from '@/components/templates/template-form';
import type { ClaimTarget } from '../../work-orders/_components/claim-confirmation';

type Details = NonNullable<Awaited<ReturnType<typeof inspectAvailable>>> & {
  latitude?: number | null;
  longitude?: number | null;
};
export const reviewStatuses = {
  UNDER_REVIEW: 'Under Review',
  RESUBMITTED: 'Resubmitted',
  REVISION_REQUESTED: 'Awaiting Worker Revision',
};

export function reviewLabel(order: Pick<Details, 'executionStatus' | 'submissionNumber'>) {
  if (order.executionStatus === 'AWAITING_REVIEW') return 'Awaiting Review';
  if (order.executionStatus === 'UNDER_REVIEW' && order.submissionNumber > 1)
    return reviewStatuses.RESUBMITTED;
  return reviewStatuses[order.executionStatus];
}

export function ReviewSummary({
  order,
  zone,
  mapConfig,
  refresh,
}: {
  order: Details;
  mapConfig?: MapConfig | null;
  zone: string;
  refresh?: () => void;
}) {
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm wrap-anywhere">
      <div>
        <h3 className="text-base font-semibold">{order.title}</h3>
        <div className="mt-2">
          <PriorityBadge priority={order.priority} />
        </div>
      </div>
      <div>
        <h3 className="mb-2 font-semibold">Instructions</h3>
        <p className="whitespace-pre-wrap text-slate-600">
          {order.instructions ?? 'No instructions provided.'}
        </p>
      </div>
      {refresh && (
        <AssignmentRequest
          id={order.id}
          reference={order.referenceNumber}
          zone={zone}
          refresh={refresh}
        />
      )}
      <DetailRows
        rows={[
          ['Target asset', order.targetAsset ?? '—'],
          ['Location', order.location ?? '—'],
          ...(order.latitude != null && order.longitude != null
            ? [['Coordinates', order.latitude.toFixed(6) + ', ' + order.longitude.toFixed(6)]]
            : []),
          ['Due date', dueDateLabel(order.dueDate)],
          ['Template', order.templateName + ' · Version ' + order.version],
          ['Assigned worker', order.assignedName],
          ['Review status', reviewLabel(order)],
          ['Submission', '#' + order.submissionNumber],
          ['Submitted on', formatDate(order.submittedAt, zone)],
          ...(order.reviewerClaimedAt
            ? [['Review claimed on', formatDate(order.reviewerClaimedAt, zone)]]
            : []),
        ]}
      />
      {mapConfig && order.latitude != null && order.longitude != null && (
        <CoordinateMap config={mapConfig} latitude={order.latitude} longitude={order.longitude} />
      )}
    </div>
  );
}

type Submission = NonNullable<Awaited<ReturnType<typeof loadSubmission>>>;

export function SubmittedForm({
  submission,
  zone,
  editor,
}: {
  submission: Omit<Submission, 'draft'>;
  zone: string;
  editor?: { values: DraftContent; change: (next: DraftContent) => void; busy: boolean };
}) {
  const requestingRevision = editor?.values.decision === 'REQUEST_REVISION';
  const { templateVersion, responses, evidence, id, number, submittedAt } = submission;
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm wrap-anywhere">
      <div className="space-y-1 rounded-lg bg-blue-50 p-4">
        <p className="font-semibold text-primary">Submission #{number}</p>
        <p>
          {templateVersion.name} · Version {templateVersion.version}
        </p>
        <p>Submitted on {formatDate(submittedAt, zone)}</p>
      </div>
      {templateVersion.description && (
        <p className="whitespace-pre-wrap text-slate-600">{templateVersion.description}</p>
      )}
      <TemplateForm
        definition={templateVersion.definition}
        responses={{ values: responses, errors: {}, disabled: true }}
        evidence={{ readOnly: true, orderId: id, submissionNumber: number, files: evidence, zone }}
        afterField={
          editor &&
          ((field) => (
            <div className="min-w-0">
              <Label htmlFor={'comment-' + field.id}>
                Reviewer comment <span className="sr-only">on {field.label}</span>
              </Label>
              <Textarea
                id={'comment-' + field.id}
                className="min-h-16"
                rows={2}
                maxLength={2000}
                disabled={editor.busy}
                value={editor.values.fieldComments[field.id] ?? ''}
                onChange={(event) => {
                  const fieldComments = { ...editor.values.fieldComments };
                  if (event.target.value) fieldComments[field.id] = event.target.value;
                  else delete fieldComments[field.id];
                  editor.change({ ...editor.values, fieldComments });
                }}
              />
            </div>
          ))
        }
      />
      {editor && (
        <section className="space-y-5 border-t border-slate-200 pt-5">
          <div>
            <h3 className="text-base font-semibold">Review decision</h3>
            <p className="mt-1 text-slate-600">
              Saving as a draft does not send feedback or finalize the review.
            </p>
          </div>
          <div>
            <Label htmlFor="review-remarks">
              Overall remarks{requestingRevision && <RequiredMark />}
            </Label>
            <Textarea
              id="review-remarks"
              aria-required={requestingRevision}
              className="text-base"
              maxLength={5000}
              disabled={editor.busy}
              value={editor.values.remarks}
              onChange={(event) => editor.change({ ...editor.values, remarks: event.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="review-decision">
              Proposed decision
              <RequiredMark />
            </Label>
            <Select
              required
              disabled={editor.busy}
              value={editor.values.decision ?? 'NONE'}
              onValueChange={(value) =>
                editor.change({
                  ...editor.values,
                  decision: value === 'APPROVE' || value === 'REQUEST_REVISION' ? value : null,
                })
              }
            >
              <SelectTrigger
                id="review-decision"
                className="w-full rounded-xl border-slate-300 px-4 text-base data-[size=default]:h-13"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="NONE">Undecided</SelectItem>
                <SelectItem value="APPROVE">Approve</SelectItem>
                <SelectItem value="REQUEST_REVISION">Request revision</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </section>
      )}
    </div>
  );
}

export function ReviewerDetails({
  id,
  mine,
  refresh,
  zone,
  mapConfig,
  close,
  restore,
  confirm,
}: {
  id: string;
  mine: boolean;
  refresh: () => void;
  zone: string;
  mapConfig?: MapConfig | null;
  close: (stale: boolean) => void;
  restore: () => void;
  confirm: (target: ClaimTarget) => void;
}) {
  const [order, setOrder] = useState<Details | null>();
  const [failed, setFailed] = useState(false);
  const [submission, setSubmission] = useState<Submission>();
  const [values, setValues] = useState<DraftContent>();
  const [pending, setPending] = useState<'draft' | 'final' | null>(null);
  const saving = pending !== null;
  const inFlight = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const requesting = values?.decision === 'REQUEST_REVISION';
  const decisionLabel = requesting ? 'Request Revision' : 'Approve';
  const [discard, setDiscard] = useState(false);
  const draft = submission?.draft;
  const dirty = !!draft && !!values && JSON.stringify(values) !== JSON.stringify(draft.content);
  useBeforeUnload(dirty || saving);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (submission) title.current?.focus();
  }, [submission]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [showValidation, setShowValidation] = useState(false);
  const validation = !values?.decision
    ? 'Select a review decision.'
    : requesting && !values.remarks.trim()
      ? 'Enter a reason for requesting revision.'
      : '';
  const alert = message || (showValidation && validation);
  function confirmDecision() {
    setMessage('');
    if (validation) {
      setShowValidation(true);
      document.getElementById(requesting ? 'review-remarks' : 'review-decision')?.focus();
      return;
    }
    setConfirming(true);
  }
  async function save(mode: 'draft' | 'final') {
    if (!submission || !draft || !values || inFlight.current) return;
    inFlight.current = true;
    setPending(mode);
    setShowValidation(false);
    setMessage('');
    try {
      const input = {
        id,
        number: submission.number,
        submissionId: draft.submissionId,
        revision: draft.revision,
        content: values,
      };
      if (mode === 'final') {
        const result = await submitReview(input);
        if (!result.ok) {
          setMessage(result.message);
          return;
        }
        toast.success(
          requesting ? 'Revision requested.' : 'Review approved and work order completed.',
        );
        close(true);
        return;
      }
      const result = await saveDraft(input);
      if (!result.ok) {
        setMessage(result.message);
        return;
      }
      setSubmission({ ...submission, draft: result.draft });
      setValues(result.draft.content);
    } catch {
      setMessage(
        'Unable to confirm the update. Keep your edits and check My Reviews before trying again.',
      );
    } finally {
      inFlight.current = false;
      setConfirming(false);
      setPending(null);
    }
  }
  async function openSubmission() {
    if (!mine || !order || loading) return;
    setLoading(true);
    setMessage('');
    try {
      const result = await loadSubmission({ id, number: order.submissionNumber });
      if (result) {
        setSubmission(result);
        setValues(result.draft?.content);
      } else setOrder(null);
    } catch {
      setMessage('Unable to load the submission. Please try again.');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    let current = true;
    const inspect = mine ? inspectMine : inspectAvailable;
    inspect(id).then(
      (value) => {
        if (current) setOrder(value);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [id, mine]);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (open || saving || confirming) return;
        if (dirty) setDiscard(true);
        else close(order === null || failed);
      }}
    >
      <SheetContent
        showCloseButton={!saving}
        className={
          draft && values
            ? 'w-full gap-0 sm:max-w-5xl'
            : submission
              ? 'w-full gap-0 sm:max-w-2xl'
              : 'w-full gap-0 sm:max-w-[480px]'
        }
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restore();
        }}
      >
        <SheetHeader className="border-b p-6">
          <SheetTitle ref={title} tabIndex={-1} className="text-xl wrap-anywhere">
            {submission ? order?.title : 'Review details'}
          </SheetTitle>
          <SheetDescription>{order?.referenceNumber ?? 'Work order information'}</SheetDescription>
          {draft?.inherited && (
            <p className="rounded-lg bg-blue-50 p-3 text-sm text-slate-900">
              This draft was saved by the previous reviewer.{' '}
              {draft.previousDecision && (
                <>
                  Their preliminary recommendation was to{' '}
                  {draft.previousDecision === 'APPROVE' ? 'approval' : 'to request revision'}.{' '}
                </>
              )}
              Please review the existing feedback and make an independent decision.
            </p>
          )}
        </SheetHeader>
        {submission ? (
          <SubmittedForm
            submission={submission}
            zone={zone}
            editor={draft && values ? { values, change: setValues, busy: saving } : undefined}
          />
        ) : order ? (
          <ReviewSummary
            mapConfig={mapConfig}
            order={order}
            zone={zone}
            refresh={mine ? refresh : undefined}
          />
        ) : (
          <p className="flex-1 p-6 text-sm text-slate-600" role={failed ? 'alert' : 'status'}>
            {failed
              ? 'Unable to load review details. Close and try again.'
              : order === null
                ? 'This review is no longer available.'
                : 'Loading review details…'}
          </p>
        )}
        <SheetFooter className="flex-row flex-wrap justify-end border-t p-5">
          {draft && (
            <p role="status" className="w-full text-sm text-slate-600">
              {pending === 'final'
                ? 'Submitting review…'
                : saving
                  ? 'Saving review draft…'
                  : dirty
                    ? 'Unsaved changes'
                    : draft.draftSavedAt
                      ? 'Draft saved ' + formatDate(draft.draftSavedAt, zone)
                      : 'No draft saved'}
            </p>
          )}
          {alert && (
            <p role="alert" className="w-full text-sm text-red-700">
              {alert}
            </p>
          )}
          <SheetClose asChild>
            <Button disabled={saving} variant="ghost">
              Close
            </Button>
          </SheetClose>
          {draft && (
            <>
              <Button
                variant="ghost"
                className="border border-slate-300"
                disabled={saving || (!dirty && !!draft.draftSavedAt)}
                onClick={() => save('draft')}
              >
                Save Draft
              </Button>
              <Button disabled={saving} onClick={confirmDecision}>
                {values?.decision ? decisionLabel : 'Submit Review'}
              </Button>
            </>
          )}
          {mine && order && !submission && (
            <Button disabled={loading} onClick={openSubmission}>
              {loading ? 'Loading…' : 'View Submission'}
            </Button>
          )}
          {!mine && order && (
            <Button onClick={(event) => confirm({ ...order, button: event.currentTarget })}>
              Claim review
            </Button>
          )}
        </SheetFooter>
        <AlertDialog
          open={confirming}
          onOpenChange={(open) => {
            if (!inFlight.current) setConfirming(open);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {requesting ? 'Request revision?' : 'Approve and complete work order?'}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {order?.referenceNumber} · Submission {submission?.number}.{' '}
                {requesting
                  ? 'Your reason for requesting a revision and any field-level comments will be shared with the responsible worker. The order will return to you for review upon resubmission, provided you remain assigned.'
                  : 'Approving this submission will mark the work order as completed and remove it from all active queues.'}{' '}
                Your decision and feedback will be finalized and cannot be modified.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel asChild>
                <Button variant="ghost" disabled={saving}>
                  Cancel
                </Button>
              </AlertDialogCancel>
              <Button disabled={saving} onClick={() => save('final')}>
                {saving ? 'Submitting…' : decisionLabel}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        <DiscardChangesDialog
          open={discard}
          onCancel={() => setDiscard(false)}
          onDiscard={() => close(false)}
          description="Your unsaved review changes will be lost. Your last saved draft will remain available."
        />
      </SheetContent>
    </Sheet>
  );
}
