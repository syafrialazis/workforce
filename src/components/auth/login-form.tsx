'use client';
import { useRef, useState, type FormEvent } from 'react';
import { signIn } from 'next-auth/react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';

export function LoginForm({ expired }: { expired: boolean }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(
    expired ? 'Your session has expired. Please sign in again.' : '',
  );
  const password = useRef<HTMLInputElement>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const response = await signIn('credentials', {
        email: data.get('email'),
        password: data.get('password'),
        redirect: false,
        callbackUrl: '/dashboard',
      });
      if (response?.ok && !response.error) {
        window.location.replace('/dashboard');
        return;
      }
      setError(
        response?.error === 'CredentialsSignin'
          ? 'Invalid email or password. If your temporary password expired or was already used, contact your administrator.'
          : 'Unable to sign in. Please try again later.',
      );
    } catch {
      setError('Unable to sign in. Please try again later.');
    }
    if (password.current) {
      password.current.value = '';
      password.current.focus();
    }
    setShow(false);
    setBusy(false);
  }
  return (
    <form
      onSubmit={submit}
      action="/api/auth/callback/credentials"
      method="post"
      aria-busy={busy}
      className="mt-9 space-y-6"
    >
      <div>
        <Label htmlFor="email">Email address</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          placeholder="you@company.com"
          maxLength={254}
          required
        />
      </div>
      <div>
        <Label htmlFor="password">Password</Label>
        <div className="relative">
          <Input
            ref={password}
            id="password"
            name="password"
            type={show ? 'text' : 'password'}
            className="pr-14"
            placeholder="Enter your password"
            autoComplete="current-password"
            maxLength={256}
            required
          />
          <button
            type="button"
            aria-label={show ? 'Hide password' : 'Show password'}
            onClick={() => setShow(!show)}
            className="absolute inset-y-1 right-1 grid w-11 cursor-pointer place-items-center rounded-lg text-slate-500 hover:text-primary focus-visible:outline-blue-600"
          >
            <svg
              width="21"
              height="21"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              aria-hidden="true"
            >
              <path d="M2 12Q12 -4 22 12Q12 28 2 12Z" />
              <circle cx="12" cy="12" r="3" />
              {show && <path d="M3 3L21 21" />}
            </svg>
          </button>
        </div>
      </div>
      {error && <Alert>{error}</Alert>}
      <Button className="mt-2 h-13 w-full" type="submit" disabled={busy}>
        {busy && (
          <span
            className="size-4 animate-spin rounded-full border-2 border-white border-r-transparent"
            aria-hidden="true"
          />
        )}
        {busy ? 'Signing in…' : 'Sign in'}
      </Button>
    </form>
  );
}
