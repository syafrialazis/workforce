import { redirect } from 'next/navigation';
import Image from 'next/image';
import { Brand } from '@/components/auth/brand';
import { LoginForm } from '@/components/auth/login-form';
import { getCurrentUser } from '@/lib/auth/authorization';

export const metadata = { title: 'Sign in | Workforce Management' };
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ expired?: string; changed?: string; restrictedExpired?: string }>;
}) {
  if (await getCurrentUser()) redirect('/dashboard');
  const params = await searchParams;
  return (
    <main className="grid min-h-dvh bg-white text-slate-900 lg:grid-cols-[52%_48%]">
      <section className="relative hidden overflow-hidden bg-linear-to-br from-[#f5faff] to-[#dfedff] lg:flex lg:flex-col lg:justify-center lg:px-[12%] lg:py-32">
        <div className="absolute top-12">
          <Brand />
        </div>
        <div className="mx-auto w-full max-w-lg">
          <Image
            src="/branding/workforce.svg"
            width={520}
            height={350}
            alt=""
            priority
            className="mx-auto w-full max-h-[42vh]"
          />
          <p className="mt-7 text-center text-[clamp(2rem,3vw,3rem)] leading-tight font-bold tracking-tight text-[#102e55]">
            Your team.
            <br />
            <span className="text-primary">One workplace.</span>
          </p>
        </div>
      </section>
      <div className="flex items-center justify-center px-6 py-12 sm:px-12">
        <div className="w-full max-w-[400px]">
          <div className="mb-14 lg:hidden">
            <Brand />
          </div>
          <h1 className="text-4xl font-bold tracking-tight">Welcome back</h1>
          <p className="mt-3 text-slate-600">Sign in to access your workspace.</p>
          {params.changed === '1' && (
            <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
              Password updated successfully. Please sign in to continue.
            </p>
          )}
          {params.restrictedExpired === '1' && (
            <p role="alert" className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              Your temporary password has expired. Please contact your administrator.
            </p>
          )}
          <LoginForm expired={params.expired === '1'} />
          <p className="mt-8 flex items-center justify-center gap-2 text-sm text-slate-500">
            <svg
              width="16"
              height="16"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              aria-hidden="true"
            >
              <rect x="4" y="8" width="12" height="10" rx="2" />
              <path d="M6 8V6a4 4 0 0 1 8 0v2M10 12v2" />
            </svg>
            Restricted to authorized personnel.
          </p>
        </div>
      </div>
    </main>
  );
}
