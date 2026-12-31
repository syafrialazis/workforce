import Link from 'next/link';
import { Card } from '@/components/ui/card';
import { adminUrl } from '@/lib/work-orders/admin-directory';
import type { MonthlyCounts } from '@/lib/dashboard/throughput';
import { count, link } from './format';

const series = [
  ['published', 'Published', 'bg-blue-400'],
  ['completed', 'Completed', 'bg-primary'],
  ['cancelled', 'Cancelled', 'bg-slate-500'],
] as const;
const label = new Intl.DateTimeFormat('en-GB', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export function Throughput({ months, current }: { months: MonthlyCounts[]; current: string }) {
  const max = Math.max(1, ...months.flatMap((row) => series.map(([key]) => row[key])));
  return (
    <Card className="@container gap-4 p-4 sm:p-5">
      <header>
        <h3 className="font-semibold">Work order throughput</h3>
        <p className="text-sm text-slate-600">
          Each order counts once at first publication. Completions and cancellations can relate to
          earlier months.
        </p>
      </header>
      <div
        className="hidden gap-5 text-sm text-slate-600 @2xl:grid @2xl:grid-cols-[8rem_repeat(3,minmax(0,1fr))]"
        aria-hidden
      >
        <span>Month</span>
        {series.map(([key, name, color]) => (
          <span key={key} className="flex items-center gap-2">
            <span className={'size-2.5 rounded-sm ' + color} />
            {name}
          </span>
        ))}
      </div>
      <ul className="divide-y divide-slate-100 text-sm tabular-nums">
        {months.map((row) => {
          const name = label.format(new Date(row.month + '-01T00:00:00Z'));
          return (
            <li
              key={row.month}
              className="grid items-center gap-2 py-3 @2xl:grid-cols-[8rem_repeat(3,minmax(0,1fr))] @2xl:gap-5"
            >
              <span className="font-medium">
                {name}
                {row.month === current && (
                  <span className="block text-xs text-slate-600">Month to date</span>
                )}
              </span>
              {series.map(([key, title, color]) => (
                <div key={key} className="flex min-w-0 items-center gap-2">
                  <span className="w-20 text-slate-600 @2xl:sr-only">{title}</span>
                  <span aria-hidden className="h-2 flex-1 rounded-full bg-slate-100">
                    <span
                      className={'block h-full rounded-full ' + color}
                      style={{ width: (row[key] / max) * 100 + '%' }}
                    />
                  </span>
                  {key === 'completed' ? (
                    <Link
                      className={link + ' underline underline-offset-2'}
                      aria-label={name + ', completed orders, ' + count(row[key])}
                      href={adminUrl({ status: 'COMPLETED', completedMonth: row.month })}
                    >
                      {count(row[key])}
                    </Link>
                  ) : (
                    <span>{count(row[key])}</span>
                  )}
                </div>
              ))}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
