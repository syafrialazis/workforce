import { useState, useRef, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { AccountConfirmation } from './account-confirmation';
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
import { newAccount, type AccountInput } from '@/lib/users/validation';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { resetPassword, activateUser, createUser, reissuePassword } from '../actions';
import { UserForm } from './user-form';
import { CredentialDisplay, type SetupDelivery } from './temporary-password';
import { RequiredMark } from '@/components/ui/label';
import { issuanceMessage } from './issuance-message';
import { Info } from 'lucide-react';

export type Target = AccountInput & { id: string; revision: string };
const blank: AccountInput = { name: '', email: '', role: 'WORKER' };
export function IssuancePanel({
  smtp,
  target,
  domain,
  zone,
  close,
  refresh,
}: {
  target: (Target & { operation?: 'activate' | 'reset' }) | null;
  domain: string;
  smtp: 'ready' | 'disabled' | 'invalid';
  zone: string;
  close: () => void;
  refresh: () => void;
}) {
  const [value, setValue] = useState<AccountInput>(blank);
  const [fields, setFields] = useState<Partial<Record<keyof AccountInput, string>>>({});
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const [discard, setDiscard] = useState(false);
  const [confirm, setConfirm] = useState(!!target);
  const [delivery, setDelivery] = useState<SetupDelivery>();
  const initialMethod =
    target?.operation === 'reset' ? 'password' : smtp === 'ready' ? 'email' : 'link';
  const [method, setMethod] = useState(initialMethod);
  const isEmail = method === 'email';
  const isLink = method === 'link';
  const createLabel = isEmail
    ? 'Create and send email'
    : isLink
      ? 'Create and generate link'
      : 'Create and generate password';

  const methods = (
    <fieldset disabled={pending}>
      <legend className="text-sm font-semibold mb-2">
        Account setup method
        <RequiredMark />
      </legend>
      <RadioGroup
        aria-label="Account setup method"
        required
        value={method}
        onValueChange={setMethod}
        disabled={pending}
        className="gap-2"
      >
        {(
          [
            ['email', 'Send activation email', 'Email the link to the account address.'],
            ['link', 'Generate activation link', 'Generate a link to copy and share securely.'],
            [
              'password',
              'Generate temporary password',
              'Generate a password to copy and share securely.',
            ],
          ] as const
        )
          .filter(([id]) => id !== 'email' || smtp === 'ready')
          .map(([id, label, description]) => (
            <label
              key={id}
              className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-blue-50"
            >
              <RadioGroupItem value={id} className="mt-0.5" />
              <span>
                <span className="block text-sm font-semibold">{label}</span>
                <span className="text-sm text-slate-600">{description}</span>
              </span>
            </label>
          ))}
      </RadioGroup>
      <p className="mt-4 text-sm text-slate-600">
        {smtp === 'invalid' && 'SMTP settings are incomplete or invalid. '}
        <Info className="inline-block size-3.5 align-middle mr-1.5" />
        Credentials expire after 24 hours and can only be used once.
      </p>
    </fieldset>
  );
  const account = target ?? value;
  const operation = target ? (target.operation ?? 'reissue') : 'create';
  const copy = {
    create: {
      title: 'Create administrator account?',
      description: 'This user will be granted access to administrative functions.',
      label: createLabel,
    },
    activate: {
      title: 'Activate user account?',
      description:
        'The user will need to set a new password before signing in. Previous credentials will no longer be valid.',
      label: 'Activate account',
    },
    reset: {
      title: 'Reset user password?',
      description:
        'The current password will be invalidated and all active sessions will be terminated. Share the new temporary password securely with the user.',
      label: 'Reset password',
    },
    reissue: {
      title: 'Replace setup credentials?',
      description:
        'All previously issued activation links, temporary passwords, and active password setup sessions will be invalidated immediately.',
      label: isEmail
        ? 'Send activation email'
        : isLink
          ? 'Generate activation link'
          : 'Generate temporary password',
    },
  }[operation];

  const privileged = account.role === 'ADMIN' || operation === 'reset';
  const dirty =
    value.name !== '' || value.email !== '' || value.role !== 'WORKER' || method !== initialMethod;
  useBeforeUnload(!target && !delivery && dirty);
  function requestClose() {
    if (inFlight.current) return;
    if (dirty) setDiscard(true);
    else close();
  }
  async function generateLink(
    password?: string,
  ): Promise<
    | { ok: true; submission: 'accepted' | 'rejected' | 'unavailable' | 'unconfirmed' }
    | { ok: true; delivery: SetupDelivery }
    | { ok: false; field?: string; message: string }
  > {
    const response = await fetch('/api/activation/issue', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: operation,
        method,
        input: target ? { id: target.id, revision: target.revision } : value,
        password,
      }),
    });
    if (response.status === 403 || response.status === 401)
      return {
        ok: false,
        message: 'Check your administrator session and open Workforce at its configured address.',
      };
    if (!response.ok) throw Error('Issuance unavailable');
    const result = await response.json();

    if (result.ok && result.delivery) result.delivery.expires = new Date(result.delivery.expires);
    return result;
  }
  async function submit(password?: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError('');
    try {
      const result =
        isEmail || isLink
          ? await generateLink(password)
          : target
            ? await { activate: activateUser, reset: resetPassword, reissue: reissuePassword }[
                target.operation ?? 'reissue'
              ]({ id: target.id, revision: target.revision }, password)
            : await createUser(value, password);
      if (result.ok) {
        if ('submission' in result) {
          close();

          const message = issuanceMessage(operation, result.submission);
          if (result.submission === 'accepted') toast.success(message);
          else {
            toast.error(message, {
              description:
                'Use Replace setup credentials to retry or generate a manual link. This invalidates any previous link.',
              duration: 15000,
            });
          }
        } else setDelivery(result.delivery);
        refresh();
      } else if (result.field === 'email') {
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
    const parsed = newAccount(domain).safeParse(value);
    if (!parsed.success) {
      const errors = parsed.error.flatten().fieldErrors;
      setFields({ name: errors.name?.[0], email: errors.email?.[0] });
      return;
    }
    setFields({});
    setError('');
    if (privileged) setConfirm(true);
    else void submit();
  }
  if (delivery) {
    const success = issuanceMessage(operation, delivery);
    return (
      <CredentialDisplay
        delivery={delivery}
        zone={zone}
        title={success}
        finish={(expired) => {
          close();
          if (expired) toast.info('Credential display ended. Reissue if you need a replacement.');
          else toast.success(success);
        }}
      />
    );
  }
  const confirmation = confirm && (
    <AccountConfirmation
      title={copy.title}
      description={copy.description}
      label={copy.label}
      account={account}
      privileged={privileged}
      pending={pending}
      error={error}
      cancel={() => {
        setError('');
        if (target) close();
        else setConfirm(false);
      }}
      submit={submit}
    >
      {target && operation !== 'reset' && methods}
    </AccountConfirmation>
  );
  if (target) return confirmation;
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <SheetContent showCloseButton={!pending} className="w-full gap-0 sm:max-w-[480px]">
        <SheetHeader className="border-b p-6">
          <SheetTitle className="text-xl">Create user</SheetTitle>
          <SheetDescription>Create a new Workforce account.</SheetDescription>
        </SheetHeader>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={prepare} aria-busy={pending}>
          <UserForm
            value={value}
            domain={domain}
            change={(next) => {
              if (!pending) {
                setValue(next);
                setFields({});
                setError('');
              }
            }}
            errors={fields}
          >
            {methods}
          </UserForm>
          {error && !confirm && (
            <p role="alert" className="px-6 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
          <SheetFooter className="flex-row flex-wrap justify-end border-t p-5">
            <Button type="button" disabled={pending} variant="ghost" onClick={requestClose}>
              Cancel
            </Button>
            <Button disabled={pending} type="submit">
              {pending ? 'Creating…' : createLabel}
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
