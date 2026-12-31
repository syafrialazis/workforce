'use client';
import { useState, type FormEvent } from 'react';
import { signOut } from 'next-auth/react';
import { Eye, EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { replacePassword } from './actions';

function PasswordField({ name, label }: { name: string; label: string }) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  return (
    <div>
      <Label htmlFor={name}>{label}</Label>
      <div className="relative">
        <Input
          id={name}
          name={name}
          type={visible ? 'text' : 'password'}
          autoComplete="new-password"
          className="pr-14"
          maxLength={256}
          aria-describedby="policy"
          required
        />
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="absolute top-1 right-1 size-11"
          aria-label={(visible ? 'Hide ' : 'Show ') + label.toLowerCase()}
          onClick={() => setVisible(!visible)}
        >
          <Icon aria-hidden className="size-5" />
        </Button>
      </div>
    </div>
  );
}
const messages = {
  policy: 'Choose a less common password with 15–128 characters.',
  mismatch: 'The passwords do not match. Check both fields.',
  reuse: 'Choose a password different from your temporary password.',
  unavailable: 'Unable to change your password. Please try again.',
};
export function PasswordForm({
  activation,
  finish,
}: {
  activation?: string;
  finish?: (status: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    if (data.get('password') !== data.get('confirmation')) {
      setError(messages.mismatch);
      return;
    }
    setPending(true);
    setError('');
    try {
      if (activation && finish) {
        const response = await fetch('/api/activation/complete', {
          method: 'POST',
          credentials: 'omit',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: activation,
            password: data.get('password'),
            confirmation: data.get('confirmation'),
          }),
        });
        const result = await response.json();
        if (result === 'changed' || result === 'invalid' || result === 'limited') {
          form.reset();
          finish(result);
          return;
        }
        setError(
          result === 'policy'
            ? messages.policy
            : result === 'mismatch'
              ? messages.mismatch
              : messages.unavailable,
        );
        setPending(false);
        return;
      }
      const outcome = await replacePassword(data);
      if (outcome === 'changed' || outcome === 'expired') {
        form.reset();
        try {
          await signOut({ redirect: false, callbackUrl: '/login' });
        } finally {
          window.location.replace(
            outcome === 'changed' ? '/login?changed=1' : '/login?restrictedExpired=1',
          );
        }
        return;
      }
      setError(messages[outcome]);
    } catch {
      setError(messages.unavailable);
    }
    setPending(false);
  }
  return (
    <form method="post" onSubmit={submit} aria-busy={pending} className="mt-6 space-y-5">
      <PasswordField name="password" label="New password" />
      <p id="policy" className="-mt-3 text-xs text-slate-600">
        <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
          <li>15–128 characters, spaces allowed.</li>
          <li>Avoid common passwords.</li>
          {!activation && <li>Do not reuse your temporary password.</li>}
        </ul>
      </p>
      <PasswordField name="confirmation" label="Confirm new password" />
      {error && <Alert>{error}</Alert>}
      <Button disabled={pending} type="submit" className="w-full">
        {pending ? 'Changing password…' : activation ? 'Set password' : 'Change password'}
      </Button>
      {!activation && (
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          className="w-full"
          onClick={() => signOut({ callbackUrl: '/login' })}
        >
          Sign out
        </Button>
      )}
    </form>
  );
}
