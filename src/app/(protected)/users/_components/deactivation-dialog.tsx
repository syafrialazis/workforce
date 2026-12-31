import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { updateUser } from '../actions';
import { AssignmentConfirmation } from './assignment-confirmation';
import type { Target } from './issuance-panel';
export function DeactivationDialog({
  account,
  close,
  refresh,
}: {
  account: Target;
  close: () => void;
  refresh: () => void;
}) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  async function submit(password?: string): Promise<'blocked' | void> {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      const result = await updateUser(
        { action: 'deactivate', id: account.id, revision: account.revision },
        password,
      );
      if (!result.ok) {
        if ('blocked' in result) return 'blocked';
        setError(result.message);
        return;
      }
      toast.success('Account deactivated');
      close();
      refresh();
    } catch {
      setError('Unable to confirm the outcome. Refresh before retrying.');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <AssignmentConfirmation
      userId={account.id}
      title="Deactivate account?"
      description="Access and existing sessions will end immediately. Reactivation requires new setup credentials."
      label="Deactivate account"
      destructive
      account={account}
      privileged={account.role === 'ADMIN'}
      pending={pending}
      error={error}
      cancel={close}
      submit={submit}
    />
  );
}
