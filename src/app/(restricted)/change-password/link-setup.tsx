'use client';
import { useEffect, useRef, useState } from 'react';
import { PasswordForm } from './password-form';

export function LinkSetup() {
  const [{ status, activation }, setState] = useState({ status: 'checking', activation: '' });
  function finish(status: string) {
    token.current = '';
    setState({ status, activation: '' });
  }
  const token = useRef('');
  useEffect(() => {
    const controller = new AbortController();
    const clear = () => {
      controller.abort();
      finish('invalid');
    };
    // A replacement link opened in this tab can be a fragment-only navigation.
    // Start with a fresh form and discard any input from the previous invitation.
    const reopen = () => {
      if (location.hash) location.reload();
    };
    window.addEventListener('hashchange', reopen);
    window.addEventListener('pagehide', clear);
    if (location.hash) {
      token.current = location.hash.slice(1);
      history.replaceState(history.state, '', location.pathname + location.search);
    }
    async function validate() {
      try {
        const response = await fetch('/api/activation/validate', {
          method: 'POST',
          credentials: 'omit',
          cache: 'no-store',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: token.current }),
        });
        const result = await response.json();
        if (!controller.signal.aborted) {
          if (result === 'valid') setState({ status: result, activation: token.current });
          else finish(result);
        }
      } catch {
        if (!controller.signal.aborted) finish('unavailable');
      }
    }
    void validate();
    return () => {
      controller.abort();
      window.removeEventListener('hashchange', reopen);
      window.removeEventListener('pagehide', clear);
    };
  }, []);
  return (
    <>
      <h1 className="mt-8 text-2xl font-bold tracking-tight">
        {status === 'changed' ? 'Password set' : 'Set up your account'}
      </h1>
      <p role="status" className="mt-2 text-sm text-slate-600">
        {status === 'checking'
          ? 'Checking your activation link...'
          : status === 'valid'
            ? 'Create your password to activate your Workforce account.'
            : status === 'changed'
              ? 'Your account is ready. Sign in to access Workforce.'
              : status === 'invalid'
                ? 'This activation link is no longer valid. Contact your administrator to request a new one.'
                : status === 'limited'
                  ? 'Too many attempts. Please try again in 15 minutes.'
                  : 'Account setup is temporarily unavailable. Please reopen your activation link to try again.'}
      </p>
      {status === 'valid' && <PasswordForm activation={activation} finish={finish} />}

      <a
        href="/login"
        className="mt-6 block text-center text-sm font-semibold text-primary hover:underline"
      >
        {status === 'changed' ? 'Sign in' : 'Return to sign in'}
      </a>
    </>
  );
}
