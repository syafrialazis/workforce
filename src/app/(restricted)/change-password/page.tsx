import { Brand } from '@/components/auth/brand';
import { SessionControls } from '@/components/auth/session-controls';
import { requirePasswordChange } from '@/lib/auth/authorization';
import { PasswordForm } from './password-form';
import { applicationTimeZone } from '@/lib/operational-settings';
import { formatDate } from '@/lib/date';
import { LinkSetup } from './link-setup';
import { Clock } from 'lucide-react';

export const metadata = {
  robots: { index: false, follow: false },
  referrer: 'no-referrer' as const,
  title: 'Change password | Workforce',
};
export default async function ChangePasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string }>;
}) {
  const session = (await searchParams).setup === '1' ? null : await requirePasswordChange();
  const zone = applicationTimeZone();
  return (
    <main className="grid min-h-dvh place-items-center bg-blue-50 px-4 py-8 text-slate-900">
      {session && <SessionControls remainingMs={session.remainingMs} restricted />}
      <section className="w-full max-w-md rounded-2xl border border-blue-100 bg-white p-6 shadow-sm sm:p-9">
        <Brand />
        {session ? (
          <>
            <h1 className="mt-8 text-2xl font-bold tracking-tight">Change password</h1>
            <p className="mt-2 text-sm text-slate-600">
              Set up your password to complete your account setup.
            </p>
            <PasswordForm />
            <div className="mt-4 space-y-1.5 border-t pt-4 text-xs text-muted-foreground">
              <p className="flex items-center gap-2 font-medium text-foreground">
                <Clock className="size-3.5 shrink-0" />
                <span>
                  Session expires on {formatDate(new Date(session.deadline), zone)} ({zone})
                </span>
              </p>
              <p className="leading-relaxed">
                Leaving this session will require you to contact your administrator to request a new
                temporary password .
              </p>
            </div>
          </>
        ) : (
          <LinkSetup />
        )}
      </section>
    </main>
  );
}
