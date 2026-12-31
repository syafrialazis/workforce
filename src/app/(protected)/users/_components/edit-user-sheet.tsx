import { useState, useRef, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { AssignmentConfirmation } from './assignment-confirmation';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from '@/components/ui/sheet';
import { DiscardChangesDialog } from '@/components/ui/discard-changes-dialog';
import { useBeforeUnload } from '@/hooks/use-before-unload';
import { roleLabels, newAccount, type AccountInput } from '@/lib/users/validation';

import { updateUser } from '../actions';
import { UserForm } from './user-form';
import type { Target } from './issuance-panel';
export type EditTarget = Target & { self: boolean; isActive: boolean };
export function EditUserSheet({
  target,
  domain,
  close,
  refresh,
}: {
  target: EditTarget;
  domain: string;
  close: () => void;
  refresh: () => void;
}) {
  const { name, email, role, self, id, revision } = target;
  const [value, setValue] = useState<AccountInput>({ name, email, role });
  const [fields, setFields] = useState<Partial<Record<keyof AccountInput, string>>>({});
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const [discard, setDiscard] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const emailChanged = value.email.trim().toLowerCase() !== email;
  const roleChanged = role !== value.role;
  const dirty = roleChanged || value.name.trim() !== name || emailChanged;
  useBeforeUnload(dirty);
  function requestClose() {
    if (inFlight.current) return;
    if (dirty) setDiscard(true);
    else close();
  }
  async function submit(password?: string): Promise<'blocked' | void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError('');
    try {
      const result = await updateUser({ ...value, id, revision }, password);
      if (result.ok) {
        toast.success('Account updated');
        close();
        refresh();
      } else if ('blocked' in result) {
        return 'blocked';
      } else if ('field' in result) {
        setConfirm(false);
        setFields({ email: result.message });
      } else setError(result.message);
    } catch {
      setError('Unable to confirm the outcome. Refresh the account list before retrying.');
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }
  function prepare(event: FormEvent) {
    event.preventDefault();
    const parsed = newAccount(emailChanged ? domain : '').safeParse(value);
    if (!parsed.success) {
      const errors = parsed.error.flatten().fieldErrors;
      setFields({ name: errors.name?.[0], email: errors.email?.[0] });
      return;
    }
    setFields({});
    setError('');
    if (!dirty) return;
    if (emailChanged || roleChanged) setConfirm(true);
    else void submit();
  }
  const confirmation = confirm && (
    <AssignmentConfirmation
      userId={roleChanged ? id : undefined}
      title={roleChanged ? 'Change account role?' : 'Change email address?'}
      description={[
        roleChanged && 'Role: ' + roleLabels[role] + ' to ' + roleLabels[value.role] + '.',
        value.role === 'ADMIN' && roleChanged && 'This grants administrative access.',
        emailChanged && 'New address: ' + value.email + '.',
        'Existing sessions will end. The password stays the same.',
      ]
        .filter(Boolean)
        .join(' ')}
      label="Save changes"
      account={target}
      privileged={emailChanged || role === 'ADMIN' || value.role === 'ADMIN'}
      pending={pending}
      error={error}
      cancel={() => {
        setConfirm(false);
        setError('');
      }}
      submit={submit}
    />
  );
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <SheetContent showCloseButton={!pending} className="w-full gap-0 sm:max-w-[480px]">
        <SheetHeader className="border-b p-6">
          <SheetTitle className="text-xl">{self ? 'Edit display name' : 'Edit user'}</SheetTitle>
          <SheetDescription>
            Account status: {target.isActive ? 'Active' : 'Inactive'}
          </SheetDescription>
        </SheetHeader>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={prepare} aria-busy={pending}>
          <UserForm
            editing
            self={self}
            value={value}
            domain={self ? '' : domain}
            change={(next) => {
              if (!pending) {
                setValue(next);
                setFields({});
                setError('');
              }
            }}
            errors={fields}
          />
          {error && !confirm && (
            <p role="alert" className="px-6 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
          <SheetFooter className="flex-row flex-wrap justify-end border-t p-5">
            <Button type="button" disabled={pending} variant="ghost" onClick={requestClose}>
              Cancel
            </Button>
            <Button disabled={pending || !dirty} type="submit">
              {pending ? 'Saving...' : 'Save changes'}
            </Button>
          </SheetFooter>
        </form>
        {confirmation}
        <DiscardChangesDialog
          open={discard}
          onCancel={() => setDiscard(false)}
          onDiscard={close}
          description="Your unsaved account changes will be lost."
        />
      </SheetContent>
    </Sheet>
  );
}
