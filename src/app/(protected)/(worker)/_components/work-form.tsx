import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ReviewerComment, TemplateForm } from '@/components/templates/template-form';
import { RequiredMark } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { SheetFooter, SheetClose } from '@/components/ui/sheet';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import { formatDate } from '@/lib/date';
import { execute, loadExecution } from '../actions';
import { executionLabel } from '../../work-orders/_components/work-order-display';

type Execution = NonNullable<Awaited<ReturnType<typeof loadExecution>>>;

export function WorkForm({
  initial,
  zone,
  busy,
  setBusy,
  setDirty,
  refresh,
}: {
  initial: Execution;
  zone: string;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setDirty: (value: boolean) => void;
  refresh: () => void;
}) {
  const [order, setOrder] = useState(initial);
  const [answers, setAnswers] = useState(initial.responses);
  const [selected, setSelected] = useState<string[]>([]);
  const [updatingEvidence, setUpdatingEvidence] = useState(false);
  const [recovery, setRecovery] = useState<'unknown' | 'changed' | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const revising = order.executionStatus === 'REVISION_REQUESTED';
  const readOnly = order.executionStatus !== 'IN_PROGRESS' && !revising;
  const feedback = revising ? order.feedback : null;
  const submitLabel = revising ? 'Resubmit for Review' : 'Submit for Review';
  const changed = order.templateVersion.definition.fields.some(
    ({ id }) => answers[id] !== order.responses[id],
  );
  const dirty = changed || selected.length > 0 || recovery === 'unknown';
  useEffect(() => setDirty(dirty), [dirty, setDirty]);

  function selectionChanged(id: string, present: boolean) {
    setSelected((current) =>
      present ? [...new Set([...current, id])] : current.filter((key) => key !== id),
    );
  }
  function evidenceBusy(value: boolean) {
    setUpdatingEvidence(value);
    setBusy(value);
  }

  async function checkEvidence() {
    evidenceBusy(true);
    try {
      const latest = await loadExecution(order.id);
      if (!latest) {
        setRecovery('unknown');
        return false;
      }
      // Never adopt a competing revision over local, unsaved answers.
      if (latest.revision !== order.revision || latest.executionStatus !== order.executionStatus) {
        setOrder((current) => ({ ...current, evidence: latest.evidence }));
        setRecovery('changed');
        return false;
      }
      setRecovery(null);
      return true;
    } catch {
      setRecovery('unknown');
      return false;
    } finally {
      evidenceBusy(false);
    }
  }

  async function save(action: 'submit' | 'saveDraft') {
    if (busy || recovery || readOnly || (action === 'submit' && selected.length)) return;
    setConfirm(false);
    setBusy(true);
    setMessage('');
    setErrors({});
    try {
      const result = await execute({
        action: revising && action === 'submit' ? 'resubmit' : action,
        id: order.id,
        revision: order.revision,
        responses: answers,
      });
      if (!result.ok) {
        const issues: Record<string, string> = {};
        let summary = result.message;
        if ('issues' in result && Array.isArray(result.issues))
          for (const issue of result.issues) {
            const key = issue.path[0];
            if (typeof key === 'string') issues[key] = issue.message;
            else summary = issue.message;
          }
        setErrors(issues);
        setMessage(summary);
        const fields = body.current?.querySelectorAll<HTMLElement>('[data-field]');
        const target = Array.from(fields ?? []).find((node) => issues[node.dataset.field!]);
        target?.scrollIntoView({ block: 'center' });
        return;
      }
      setOrder({ ...order, ...result, responses: answers });
      if (action === 'submit') {
        refresh();
        body.current?.scrollTo(0, 0);
        toast.success(
          revising ? 'Work order resubmitted for review.' : 'Work order submitted for review.',
        );
      } else toast.success('Draft saved.');
    } catch {
      setMessage('Unable to confirm the update. Check My Work before trying again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div
        ref={body}
        className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 text-sm wrap-anywhere sm:px-6"
      >
        <div className="space-y-2 rounded-xl bg-blue-50 p-4">
          <p className="font-semibold text-primary">{executionLabel(order.executionStatus)}</p>
          {order.inherited && (
            <p>
              This assignment was previously held by another worker. Please review the existing
              responses and supporting evidence before proceeding.
            </p>
          )}
          {order.location && <p>Location · {order.location}</p>}
          {order.targetAsset && <p>Target asset · {order.targetAsset}</p>}
          {order.startedAt && <p>Started on {formatDate(order.startedAt, zone)}</p>}
          {order.submittedAt && (
            <p>
              {revising ? 'Last submitted on' : 'Submitted on'}{' '}
              {formatDate(order.submittedAt, zone)}
            </p>
          )}
          {order.instructions && <p className="whitespace-pre-wrap">{order.instructions}</p>}
        </div>
        {feedback && (
          <section className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-4">
            <h3 className="font-semibold text-primary">Reason for Revision</h3>
            <p className="whitespace-pre-wrap">{feedback.reason}</p>
            <p className="text-slate-600">
              You can edit all fields and save a draft before resubmitting.
            </p>
          </section>
        )}
        <div>
          <h3 className="text-base font-semibold">
            {order.templateVersion.name} · Version {order.templateVersion.version}
          </h3>
          {order.templateVersion.description && (
            <p className="mt-2 whitespace-pre-wrap text-slate-600">
              {order.templateVersion.description}
            </p>
          )}
          {!readOnly && (
            <p className="mt-2 text-slate-600">
              Fields marked
              <RequiredMark />
              <span className="sr-only"> with an asterisk</span> are required for submission.
            </p>
          )}
        </div>
        <TemplateForm
          definition={order.templateVersion.definition}
          afterField={
            feedback ? ({ id }) => <ReviewerComment comment={feedback.comments[id]} /> : undefined
          }
          responses={{
            values: answers,
            errors,
            disabled: (busy && !updatingEvidence) || readOnly,
            change(id, value) {
              const next = { ...answers };
              if (value === undefined) delete next[id];
              else next[id] = value;
              setAnswers(next);
              setErrors({ ...errors, [id]: '' });
            },
          }}
          evidence={{
            orderId: order.id,
            revision: order.revision,
            files: order.evidence,
            readOnly,
            zone,
            busy: busy || !!recovery,
            setBusy: evidenceBusy,
            checkEvidence,
            selectionChanged,
            saved(fieldId, file, revision) {
              const evidence = order.evidence.filter((item) => item.fieldId !== fieldId);
              if (file) evidence.push(file);
              setOrder({ ...order, revision, evidence });
              selectionChanged(fieldId, false);
              setErrors((current) => ({ ...current, [fieldId]: '' }));
            },
          }}
        />
      </div>
      <SheetFooter className="border-t p-4">
        {recovery && (
          <div role="alert" className="space-y-2 text-sm text-red-700">
            {recovery === 'changed' ? (
              <p>
                The order changed. Review the latest files above. Copy any unsaved responses before
                closing and reopening this order.
              </p>
            ) : (
              <>
                <p>
                  We could not verify the latest evidence. Check your connection before continuing.
                </p>
                <Button
                  variant="ghost"
                  className="border border-slate-300"
                  disabled={busy}
                  onClick={checkEvidence}
                >
                  Check evidence
                </Button>
              </>
            )}
          </div>
        )}
        {message && (
          <p role="alert" className="text-sm text-red-700">
            {message}
          </p>
        )}
        {!readOnly && (
          <div role="status" className="text-sm text-slate-600">
            {busy
              ? 'Updating work order…'
              : changed
                ? 'Unsaved responses'
                : order.draftSavedAt
                  ? 'Draft saved ' + formatDate(order.draftSavedAt, zone)
                  : 'No draft saved'}
            {!!selected.length && !busy && !recovery && (
              <p>Confirm, retry or discard pending files before submitting.</p>
            )}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <SheetClose asChild>
            <Button disabled={busy} variant="ghost">
              Close
            </Button>
          </SheetClose>
          {!readOnly && (
            <>
              <Button
                variant="ghost"
                className="border border-slate-300"
                disabled={busy || !!recovery}
                onClick={() => save('saveDraft')}
              >
                Save Draft
              </Button>
              <Button
                disabled={busy || !!recovery || !!selected.length}
                onClick={() => setConfirm(true)}
              >
                {submitLabel}
              </Button>
            </>
          )}
        </div>
      </SheetFooter>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {revising ? 'Resubmit for review?' : 'Submit for review?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {revising
                ? 'Your revised submission will be sent for review. If no reviewer is currently assigned, it will become available in the review pool.'
                : 'Your submission will be sent for review. No further action is required unless a revision is requested.'}{' '}
              Your current responses and supporting evidence will be finalized and cannot be
              modified.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button variant="ghost">Cancel</Button>
            </AlertDialogCancel>
            <Button disabled={busy} onClick={() => save('submit')}>
              {submitLabel}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
