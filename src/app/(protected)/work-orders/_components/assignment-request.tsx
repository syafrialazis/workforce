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
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label, RequiredMark } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { TableSearch } from '@/components/ui/table-controls';
import { useTableSearch } from '@/hooks/use-table-search';
import { formatDate } from '@/lib/date';
import {
  findNominees,
  inspectAssignment,
  requestChange,
  withdrawRequest,
} from '../request-actions';

type Context = NonNullable<Awaited<ReturnType<typeof inspectAssignment>>>;
type Nominee = Awaited<ReturnType<typeof findNominees>>[number];
type Action =
  | { type: 'RELEASE' | 'REASSIGNMENT'; assignmentId: string; creationRequestId: string }
  | { type: 'WITHDRAW'; requestId: string };

export function PendingBadge({ type }: { type: Context['requests'][number]['type'] }) {
  return (
    <Badge className="bg-blue-50 text-primary">
      {type === 'RELEASE' ? 'Release pending' : 'Reassignment pending'}
    </Badge>
  );
}

function Nomination({
  assignmentId,
  selected,
  choose,
}: {
  assignmentId: string;
  selected?: Nominee;
  choose: (candidate?: Nominee) => void;
}) {
  const schedule = useTableSearch();
  const [search, setSearch] = useState('');
  const [options, setOptions] = useState<Nominee[]>([]);
  const [status, setStatus] = useState('');
  function lookup(value: string) {
    setSearch(value);
    setOptions([]);
    setStatus(value.trim() ? 'Searching…' : '');
    schedule(true, async (current) => {
      if (!value.trim()) return;
      try {
        const rows = await findNominees({ assignmentId, search: value });
        if (!current()) return;
        setOptions(rows);
        setStatus(rows.length ? '' : 'No matches.');
      } catch {
        if (current())
          setStatus(
            'Unable to complete the search. Please try again or proceed without a nomination.',
          );
      }
    });
  }
  return (
    <div className="space-y-2 text-sm">
      <p className="font-semibold">Nominate a replacement</p>
      <p className="text-slate-600">The final selection is subject to administrator approval.</p>
      {selected ? (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-blue-50 px-3">
          <span className="wrap-anywhere">{selected.name}</span>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              choose();
              lookup('');
            }}
          >
            Remove
          </Button>
        </div>
      ) : (
        <>
          <TableSearch
            label="Search replacements"
            placeholder="Search by name"
            maxLength={120}
            value={search}
            change={lookup}
          />
          {status && (
            <p role="status" className="text-slate-600">
              {status}
            </p>
          )}
          {!!options.length && (
            <ul className="max-h-40 divide-y overflow-y-auto rounded-lg border border-slate-200">
              {options.map((candidate) => (
                <li key={candidate.id}>
                  <Button
                    type="button"
                    variant="ghost"
                    className="w-full justify-start rounded-none px-3 py-2 text-left text-primary wrap-anywhere"
                    onClick={() => choose(candidate)}
                  >
                    {candidate.name}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

export function RequestDialog({
  action,
  reference,
  changed,
}: {
  action: Action;
  reference: string;
  changed: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [nominee, choose] = useState<Nominee>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const withdraw = action.type === 'WITHDRAW';
  const title = withdraw
    ? 'Withdraw request'
    : action.type === 'RELEASE'
      ? 'Request release'
      : 'Request reassignment';
  function toggle(value: boolean) {
    if (busy.current) return;
    setOpen(value);
    if (value) {
      setReason('');
      choose(undefined);
      setError('');
    }
  }
  async function submit() {
    if (busy.current || (!withdraw && !reason.trim())) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const result =
        action.type === 'WITHDRAW'
          ? await withdrawRequest({
              requestId: action.requestId,
              reason: reason.trim() || undefined,
            })
          : await requestChange({
              ...action,
              reason,
              ...(nominee && { nominatedUserId: nominee.id }),
            });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      toast.success(
        withdraw ? 'Request withdrawn.' : 'Request submitted for administrator approval.',
      );
      setOpen(false);
      changed();
    } catch {
      setError('Unable to confirm the change. Check My Requests before retrying');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  return (
    <AlertDialog open={open} onOpenChange={toggle}>
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className="rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm text-primary"
        >
          {title}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto" aria-busy={saving}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>
            {reference} ·{' '}
            {withdraw
              ? 'Withdrawing this request will leave your current assignment unchanged.'
              : action.type === 'RELEASE'
                ? 'If approved, you will be released from this assignment, and it will return to the appropriate claim pool when eligible.'
                : 'If approved, responsibility for this assignment will be transferred to another eligible assignee.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!withdraw && (
          <p className="rounded-lg bg-blue-50 p-3 text-sm text-slate-900">
            Your assignment remains active until administrator approval is granted.
          </p>
        )}
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          {action.type === 'REASSIGNMENT' && (
            <Nomination assignmentId={action.assignmentId} selected={nominee} choose={choose} />
          )}
          <div>
            <Label htmlFor="assignment-reason">Reason{!withdraw && <RequiredMark />}</Label>
            <Textarea
              id="assignment-reason"
              required={!withdraw}
              rows={4}
              maxLength={2000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <p className="mt-1 text-right text-xs text-slate-600">{reason.length} / 2,000</p>
          </div>
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="ghost" disabled={saving}>
              Cancel
            </Button>
          </AlertDialogCancel>
          <Button disabled={saving || (!withdraw && !reason.trim())} onClick={submit}>
            {saving ? 'Saving…' : withdraw ? title : 'Submit request'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function AssignmentRequest({
  id,
  reference,
  zone,
  refresh,
}: {
  id: string;
  reference: string;
  zone: string;
  refresh: () => void;
}) {
  const [context, setContext] = useState<Context | null>();
  const [version, reload] = useState(0);
  useEffect(() => {
    let current = true;
    inspectAssignment(id).then(
      (result) => {
        if (current) setContext(result);
      },
      () => {
        if (current) setContext(null);
      },
    );
    return () => {
      current = false;
    };
  }, [id, version]);
  function changed() {
    setContext(undefined);
    reload((value) => value + 1);
    refresh();
  }
  if (context === undefined) return <p role="status">Checking assignment…</p>;
  if (!context)
    return (
      <p role="alert">
        Assignment unavailable.{' '}
        <button className="text-primary underline" onClick={changed}>
          Refresh
        </button>
      </p>
    );
  const pending = context.requests[0];
  return (
    <section className="space-y-3 rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm">
      <h3 className="font-semibold">Assignment requests</h3>
      {pending ? (
        <>
          <PendingBadge type={pending.type} />
          <p>Requested on {formatDate(pending.requestedAt, zone)}</p>
          <p className="whitespace-pre-wrap wrap-anywhere">{pending.reason}</p>
          {pending.nominatedUser && <p>Suggested replacement: {pending.nominatedUser.name}</p>}
          <p className="text-slate-600">You remain responsible while this request is pending.</p>
          <RequestDialog
            action={{ type: 'WITHDRAW', requestId: pending.id }}
            reference={reference}
            changed={changed}
          />
        </>
      ) : (
        <div className="flex flex-wrap gap-2">
          <RequestDialog
            action={{
              type: 'RELEASE',
              assignmentId: context.id,
              creationRequestId: context.creationRequestId,
            }}
            reference={reference}
            changed={changed}
          />
          <RequestDialog
            action={{
              type: 'REASSIGNMENT',
              assignmentId: context.id,
              creationRequestId: context.creationRequestId,
            }}
            reference={reference}
            changed={changed}
          />
        </div>
      )}
    </section>
  );
}
