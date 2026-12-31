import { Users, UserCheck, UserMinus, ShieldCheck } from 'lucide-react';
import { Card } from '@/components/ui/card';
import type { userSummary } from '@/lib/users/queries';
const metrics = [
  ['total', 'Total users', Users, 'bg-blue-50 text-primary'],
  ['active', 'Active users', UserCheck, 'bg-emerald-50 text-emerald-700'],
  ['inactive', 'Inactive users', UserMinus, 'bg-slate-100 text-slate-600'],
  ['admins', 'Active administrators', ShieldCheck, 'bg-indigo-50 text-indigo-700'],
] as const;
export function UserSummary({ summary }: { summary: Awaited<ReturnType<typeof userSummary>> }) {
  return (
    <section
      aria-label="Account summary"
      className="my-6 grid grid-cols-2 gap-3 xl:grid-cols-4 xl:gap-5"
    >
      {metrics.map(([key, label, Icon, color]) => (
        <Card
          key={key}
          className="relative justify-between gap-2 border-slate-200 p-4 shadow-xs xl:p-5"
        >
          <h2 className="text-sm font-medium text-slate-600 sm:pr-10">{label}</h2>
          <p className="text-2xl font-semibold tracking-tight tabular-nums">{summary[key]}</p>
          <span
            className={
              'absolute top-4 right-4 hidden size-9 place-items-center rounded-xl sm:grid ' + color
            }
          >
            <Icon aria-hidden className="size-5" />
          </span>
        </Card>
      ))}
    </section>
  );
}
