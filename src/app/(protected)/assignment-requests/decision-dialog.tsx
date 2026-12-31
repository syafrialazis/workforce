import { useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Label, RequiredMark } from '@/components/ui/label';
import { TableSearch } from '@/components/ui/table-controls';
import { Textarea } from '@/components/ui/textarea';
import { useTableSearch } from '@/hooks/use-table-search';
import { approve, reject, transfer, findReplacements } from './actions';

type Candidate = NonNullable<Awaited<ReturnType<typeof findReplacements>>>[number];
type Target = {
  id: string;
  revision: number;
  referenceNumber: string;
  assignmentId: string;
  role: 'WORKER' | 'REVIEWER';
  owner: string;
  requestId?: string;
  pendingId?: string;
  nomineeId?: string | null;
  nomineeName?: string;
  restart: boolean;
};

function CandidateInfo({ person, nominee }: { person: Candidate; nominee: boolean }) {
  return (
    <span className="block text-left text-sm wrap-anywhere">
      <span className="block font-semibold">
        {person.name}
        {nominee ? ' · Nominated' : ''}
      </span>
      <span className="block text-slate-600">{person.email}</span>
      <span className="block text-primary">
        {person.active} active · {person.projected} after transfer · {person.recommended}{' '}
        recommended
      </span>
    </span>
  );
}

function ReplacementSearch({
  target,
  choose,
}: {
  target: Target;
  choose: (person: Candidate) => void;
}) {
  const [search, setSearch] = useState('');
  const [options, setOptions] = useState<Candidate[]>([]);
  const [status, setStatus] = useState('');
  const schedule = useTableSearch();
  function lookup(value: string) {
    setSearch(value);
    setOptions([]);
    setStatus(value.trim() ? 'Searching…' : '');
    schedule(true, async (current) => {
      if (!value.trim()) return;
      try {
        const rows = await findReplacements({ assignmentId: target.assignmentId, search: value });
        if (!current()) return;
        setOptions(rows ?? []);
        setStatus(
          !rows
            ? 'This assignment is no longer available. Please refresh the directory.'
            : rows.length
              ? ''
              : 'No eligible replacements found.',
        );
      } catch {
        if (current()) setStatus('Unable to retrieve eligible replacements. Please try again.');
      }
    });
  }
  return (
    <div className="space-y-2">
      {target.nomineeName && (
        <button
          type="button"
          className="text-sm font-medium text-primary hover:underline wrap-anywhere"
          onClick={() => lookup(target.nomineeName!.slice(0, 120))}
        >
          Find nominated replacement · {target.nomineeName}
        </button>
      )}
      <TableSearch
        label="Search replacements"
        placeholder="Search by name or email"
        maxLength={120}
        value={search}
        change={lookup}
      />
      {status && (
        <p role="status" className="text-sm text-slate-600">
          {status}
        </p>
      )}
      {!!options.length && (
        <ul className="max-h-52 divide-y overflow-y-auto rounded-lg border border-slate-200">
          {options.map((person) => (
            <li key={person.id}>
              <Button
                variant="ghost"
                className="w-full justify-start rounded-none p-3 font-normal"
                onClick={() => choose(person)}
              >
                <CandidateInfo person={person} nominee={target.nomineeId === person.id} />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DecisionDialog({
  target,
  action,
  changed,
}: {
  target: Target;
  action: 'release' | 'reassign' | 'reject';
  changed: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [person, choose] = useState<Candidate>();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [warning, setWarning] = useState<{ active: number; recommended: number }>();
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const reassign = action === 'reassign';
  const title =
    action === 'reject'
      ? 'Reject request'
      : target.requestId
        ? reassign
          ? 'Approve reassignment'
          : 'Approve release'
        : reassign
          ? 'Reassign'
          : 'Release';
  const role = target.role === 'WORKER' ? 'Worker' : 'Reviewer';
  function toggle(value: boolean) {
    if (busy.current) return;
    if (value) {
      choose(undefined);
      setReason('');
      setError('');
      setWarning(undefined);
    }
    setOpen(value);
  }
  async function submit() {
    if (busy.current || !reason.trim() || (reassign && !person)) return;
    busy.current = true;
    setSaving(true);
    setError('');
    const { requestId, id, revision, assignmentId, pendingId } = target;
    const command = {
      revision,
      reason,
      ...(person && { replacementId: person.id, acknowledgement: warning }),
    };
    try {
      const result =
        action === 'reject'
          ? await reject({ requestId, reason })
          : requestId
            ? await approve({ ...command, requestId })
            : await transfer({
                ...command,
                action,
                id,
                assignmentId,
                expectedPendingId: pendingId ?? null,
              });
      if ('warning' in result) {
        setWarning(result.warning);
        if (person) choose({ ...person, ...result.warning, projected: result.warning.active + 1 });
        return;
      }
      if (!result.ok) {
        setWarning(undefined);
        setError(result.message);
        return;
      }
      toast.success(
        action === 'reject'
          ? 'Request rejected.'
          : reassign
            ? role + ' reassigned.'
            : role + ' released.',
      );
      setOpen(false);
      changed();
    } catch {
      setError('Unable to confirm the decision. Please refresh the page before retrying.');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  return (
    <AlertDialog open={open} onOpenChange={toggle}>
      <AlertDialogTrigger asChild>
        <Button
          variant={reassign || (target.requestId && action === 'release') ? undefined : 'ghost'}
          className="rounded-lg px-3 py-2 text-sm"
        >
          {title}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto" aria-busy={saving}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            {target.referenceNumber} · {role} · {target.owner}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2 rounded-lg bg-blue-50 p-3 text-sm text-slate-900">
          <p>
            {action === 'reject'
              ? 'The current assignment will remain unchanged.'
              : reassign
                ? 'Responsibility will be transferred to the selected assignee immediately. All saved work will remain associated with the work order.'
                : 'The current assignee will no longer have access to this assignment. It will return to the appropriate claim pool when eligible.'}
          </p>
          {target.pendingId && (
            <p className="font-semibold">
              Proceeding with this action will invalidate the pending assignment request.
            </p>
          )}
          {action !== 'reject' && target.restart && (
            <p>
              The next worker must initiate a new execution session. Existing responses and
              supporting evidence will be retained.
            </p>
          )}
        </div>
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          {reassign && (
            <div className="space-y-2">
              <p className="text-sm font-semibold">
                Replacement
                <RequiredMark />
              </p>
              {person ? (
                <div className="rounded-lg border border-blue-200 p-3">
                  <CandidateInfo person={person} nominee={target.nomineeId === person.id} />
                  <Button
                    variant="ghost"
                    className="mt-1 p-1 text-sm text-primary"
                    onClick={() => {
                      choose(undefined);
                      setWarning(undefined);
                      setError('');
                    }}
                  >
                    Change replacement
                  </Button>
                </div>
              ) : (
                <ReplacementSearch target={target} choose={choose} />
              )}
            </div>
          )}
          <div>
            <Label htmlFor="decision-reason">
              Reason
              <RequiredMark />
            </Label>
            <Textarea
              id="decision-reason"
              required
              rows={3}
              maxLength={2000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <p className="mt-1 text-xs text-slate-600">
              {target.requestId
                ? 'The requester will see this reason.'
                : 'This reason will be recorded in the work order history.'}
            </p>
          </div>
        </fieldset>
        {warning && (
          <p role="alert" className="rounded-lg bg-blue-50 p-3 text-sm">
            This action will increase the selected assignee's active workload from {warning.active}{' '}
            to {warning.active + 1} assignments, exceeding the recommended limit of{' '}
            {warning.recommended}. Please confirm to proceed.
          </p>
        )}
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
          <Button disabled={saving || !reason.trim() || (reassign && !person)} onClick={submit}>
            {saving ? 'Saving…' : warning ? 'Reassign anyway' : title}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
