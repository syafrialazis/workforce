import Link from 'next/link';
import { historicalPerformance } from '@/lib/dashboard/history';
import type { Highlight, DurationSummary } from '@/lib/dashboard/performance';
import { adminUrl } from '@/lib/work-orders/admin-directory';
import { formatDate, dueDateLabel } from '@/lib/date';
import { Card } from '@/components/ui/card';
import { MonthSelector } from './month-selector';

import { count, link, rate, average, duration } from './format';
import { Throughput } from './throughput';

function DurationCard({
  title,
  total,
  stats,
  note,
  buckets,
}: {
  title: string;
  total: number;
  stats: DurationSummary;
  note: string;
  buckets?: number[];
}) {
  const { shortest, longest } = stats;
  return (
    <Results
      title={title}
      total={total}
      eligible={stats.count}
      metrics={[
        ['Average', duration(stats.average)],
        ['Median', duration(stats.median)],
      ]}
      labels={buckets ? ['Under 1h', '1 to <2h', '2 to <4h', '4 to <8h', '8h+'] : []}
      counts={buckets ?? []}
      note={
        note +
        (stats.count < total
          ? ' Orders with incomplete or inconsistent timing data are excluded.'
          : '')
      }
    >
      {shortest && <RecordLink row={shortest} label="Shortest" value={duration(shortest.value)} />}
      {longest && <RecordLink row={longest} label="Longest" value={duration(longest.value)} />}
    </Results>
  );
}
function RecordLink({
  label,
  row,
  value,
  zone,
}: {
  label: string;
  row: Highlight;
  value: string;
  zone?: string;
}) {
  return (
    <div className="space-y-1 border-t pt-3 text-sm wrap-anywhere">
      <p className="font-semibold">
        {label} &middot; {value}
      </p>
      <Link className={link} href={'/work-orders?order=' + row.id}>
        {row.referenceNumber} &middot; {row.title}
      </Link>
      {zone && (
        <p className="text-xs text-slate-600">
          Due {dueDateLabel(row.dueDate)} &middot; Completed {formatDate(row.completedAt, zone)}
        </p>
      )}
    </div>
  );
}
function Results({
  title,
  eligible,
  total,
  metrics,
  labels,
  counts,
  note,
  children,
}: {
  title: string;
  eligible: number;
  total: number;
  metrics: [string, string][];
  labels: string[];
  counts: number[];
  note: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="min-w-0 gap-4 p-4 sm:p-5">
      <header>
        <h3 className="font-semibold">{title}</h3>
        <p className="text-sm text-slate-600">
          {count(eligible)} of {count(total)} eligible
        </p>
      </header>
      {eligible > 0 && (
        <>
          <dl className="grid grid-cols-2 gap-3">
            {metrics.map(([name, value]) => (
              <div key={name}>
                <dt className="text-sm text-slate-600">{name}</dt>
                <dd className="text-xl font-semibold tabular-nums wrap-anywhere">{value}</dd>
              </div>
            ))}
          </dl>
          {counts.length > 0 && (
            <ul className="space-y-2">
              {counts.map((n, i) => (
                <li className="flex items-center gap-2 text-sm" key={labels[i]}>
                  <span className="w-24">{labels[i]}</span>
                  <span
                    aria-hidden
                    className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"
                  >
                    <span
                      className={
                        'block h-full rounded-full ' +
                        (labels[i] === 'Late' ? 'bg-red-700' : 'bg-primary')
                      }
                      style={{ width: (n / eligible) * 100 + '%' }}
                    />
                  </span>
                  <span className="min-w-8 text-right tabular-nums">{count(n)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <p className="text-sm text-slate-600">{note}</p>
      {eligible > 0 && children}
    </Card>
  );
}

export async function HistoricalPerformance({ month }: { month: unknown }) {
  const data = await historicalPerformance(month);
  if (!data)
    return (
      <div role="alert">
        Could not load historical performance.{' '}
        <a href="" className={link}>
          Retry
        </a>
      </div>
    );
  const { range, zone, completed, reviewed, measured, dated, most, shortest, longest, latest } =
    data;
  const name = new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: zone,
  }).format(range.start);
  return (
    <section aria-labelledby="history-heading" className="space-y-6 border-t pt-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="history-heading" className="text-2xl font-bold tracking-tight">
            Historical performance
          </h2>
          <p className="text-slate-600">
            {name}
            {range.month === range.current && <> &middot; Month to date</>} &middot; {zone}
          </p>
        </div>
        <MonthSelector
          month={range.month}
          current={range.current}
          previous={range.previous}
          next={range.next}
        />
      </header>
      <Link
        className="flex items-center justify-between gap-4 rounded-xl border bg-white p-4 shadow-sm hover:border-blue-300 focus-visible:ring-2"
        href={adminUrl({ status: 'COMPLETED', completedMonth: range.month })}
      >
        <span className="font-medium text-primary">Completed work orders</span>
        <span className="text-2xl font-bold tabular-nums wrap-anywhere">{count(completed)}</span>
      </Link>
      <Throughput months={data.throughput} current={range.current} />
      {!completed ? (
        <p className="text-slate-600">No work orders completed in {name}.</p>
      ) : (
        <>
          <div className="grid items-start gap-6 lg:grid-cols-2 2xl:grid-cols-3">
            <Results
              title="Review outcomes"
              eligible={reviewed}
              total={completed}
              metrics={[
                ['First-pass approval', rate(data.firstPass)],
                ['Avg. revisions', average(data.averageRevisions)],
              ]}
              labels={['0 revisions', '1 revision', '2 revisions', '3+ revisions']}
              counts={data.revisions}
              note={
                'Only decisions from the final uninterrupted worker and reviewer pairing count.' +
                (reviewed < completed
                  ? ' Excluded orders lack a confirmed pairing or decision history.'
                  : '')
              }
            >
              {most ? (
                <RecordLink row={most} label="Most revisions" value={count(most.value)} />
              ) : (
                <p className="text-sm">All eligible orders passed without revisions.</p>
              )}
            </Results>
            <DurationCard
              title="Execution duration"
              total={completed}
              stats={{
                count: measured,
                average: data.averageExecution,
                median: data.median,
                shortest,
                longest,
              }}
              buckets={data.execution}
              note="Elapsed time from start to first submission in the successful worker assignment, including breaks."
            />
            <Results
              title="Deadline performance"
              eligible={dated}
              total={completed}
              metrics={[
                ['On time', rate(data.onTime)],
                ['Avg. delay', duration(data.averageDelay)],
              ]}
              labels={['On time', 'Late']}
              counts={data.deadlines}
              note={
                'Final recorded deadline. Average delay includes late orders only. ' +
                count(data.noDeadline) +
                ' without a deadline.' +
                (data.invalid ? ' ' + count(data.invalid) + ' invalid deadlines excluded.' : '')
              }
            >
              {latest ? (
                <RecordLink
                  row={latest}
                  label="Most delayed"
                  value={duration(latest.value)}
                  zone={zone}
                />
              ) : (
                <p className="text-sm">All eligible orders were completed on time.</p>
              )}
            </Results>
          </div>
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <DurationCard
              title="Review turnaround"
              total={completed}
              stats={data.turnaround}
              note="Elapsed time to approval from the final submission or reviewer assignment, whichever came later."
            />
            <DurationCard
              title="Completion duration"
              total={completed}
              stats={data.completion}
              note="First publication to completion, including waiting, revisions and unpublished periods."
            />
          </div>
        </>
      )}
    </section>
  );
}
