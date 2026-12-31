import { link, count } from './format';
import { Suspense } from 'react';
import { HistoricalPerformance } from './historical-performance';
import { Skeleton } from '@/components/ui/skeleton';
import Link from 'next/link';
import { requireAdministrator } from '@/lib/auth/authorization';
import { overview } from '@/lib/dashboard/queries';
import { adminUrl } from '@/lib/work-orders/admin-directory';
import { operationalLabels } from '@/lib/work-orders/validation';
import { applicationTimeZone } from '@/lib/operational-settings';
import { elapsed, formatDate, dueDateLabel } from '@/lib/date';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from '@/components/ui/table';
import {
  PriorityBadge,
  executionLabel,
  executionColors,
} from '../../work-orders/_components/work-order-display';

export const metadata = { title: 'Dashboard | Workforce Management' };

const requestsUrl = '/assignment-requests?order=asc';
const waitingUrl = adminUrl({ status: 'UNCLAIMED', sort: 'availableSince', order: 'asc' });
const upcomingUrl = adminUrl({ status: 'UPCOMING', sort: 'dueDate', order: 'asc' });
const destinations = {
  ACTIVE: adminUrl({ status: 'ACTIVE' }),
  UNCLAIMED: waitingUrl,
  IN_EXECUTION: adminUrl({ status: 'IN_EXECUTION' }),
  REVIEW: adminUrl({ status: 'REVIEW' }),
  OVERDUE: adminUrl({ status: 'OVERDUE', sort: 'dueDate', order: 'asc' }),
};

function Duration({ start, now, zone }: { start: Date | null; now: Date; zone: string }) {
  if (!start || !(start <= now)) return 'Unknown';
  const stamp = formatDate(start, zone);
  return (
    <time dateTime={start.toISOString()} title={stamp}>
      {elapsed(start, now)}
      <span className="sr-only"> since {stamp}</span>
    </time>
  );
}

function Panel({
  title,
  href,
  children,
}: {
  title: string;
  href: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="min-w-0 gap-0 py-0">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <h3 className="font-semibold">{title}</h3>
        <Link
          href={href}
          aria-label={'See all ' + title.toLowerCase()}
          className={link + ' text-sm'}
        >
          See all
        </Link>
      </div>
      {children}
    </Card>
  );
}

function Preview({
  headers,
  rows,
  empty,
}: {
  headers: string[];
  rows: { id: string; cells: React.ReactNode[] }[];
  empty: string;
}) {
  if (!rows.length) return <p className="px-4 pb-5 text-sm text-slate-600">{empty}</p>;
  return (
    <Table className="table-fixed">
      <TableHeader className="bg-slate-50">
        <TableRow className="border-y border-slate-200">
          {headers.map((h, i) => (
            <TableHead
              key={h}
              className={i === 0 ? 'w-3/5 px-3 sm:w-2/3 sm:px-4' : 'px-3 text-right sm:px-4'}
            >
              {h}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.id} className="border-slate-100 hover:bg-blue-50/50">
            {row.cells.map((cell, i) => (
              <TableCell
                key={headers[i]}
                className={
                  'px-3 sm:px-4 py-3 whitespace-normal wrap-anywhere ' +
                  (i ? 'text-right tabular-nums' : '')
                }
              >
                {cell}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export default async function Operations({ searchParams }: PageProps<'/dashboard/operations'>) {
  await requireAdministrator();
  const { now, counts, upcoming, waiting, pending, requests, workloads } = await overview();
  const zone = applicationTimeZone();
  const { month } = await searchParams;
  const metrics = [
    ...Object.keys(destinations).map((key) => {
      const status = key as keyof typeof destinations;
      return {
        title: status === 'REVIEW' ? 'Awaiting review' : operationalLabels[status],
        href: destinations[status],
        count: Number(counts[status]),
        color: status === 'OVERDUE' ? 'text-red-700' : '',
      };
    }),
    { title: 'Pending requests', href: requestsUrl, count: pending, color: 'text-amber-800' },
  ];
  function orderCell(row: (typeof upcoming)[number], showStatus: boolean) {
    return (
      <>
        <Link className={link} href={'/work-orders?order=' + row.id}>
          {row.title}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
          {row.referenceNumber}
          <PriorityBadge priority={row.priority} />
          {showStatus &&
            (row.executionStatus || row.assignedToId ? (
              <Badge className={executionColors[row.executionStatus ?? 'ASSIGNED']}>
                {executionLabel(row.executionStatus)}
              </Badge>
            ) : (
              <Badge variant="outline">Unclaimed</Badge>
            ))}
        </div>
      </>
    );
  }
  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
        <p className="mt-2 text-slate-600">Current operations and historical performance</p>
        <p className="mt-1 text-sm text-slate-500">
          Updated {formatDate(now, zone)} &middot; {zone}
        </p>
      </header>
      <section aria-labelledby="operations-heading" className="space-y-6">
        <h2 id="operations-heading" className="text-2xl font-bold tracking-tight">
          Operational overview
        </h2>
        <div>
          <div className="grid min-[360px]:grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
            {metrics.map((m) => (
              <Link
                key={m.href}
                href={m.href}
                className="min-w-0 wrap-anywhere rounded-xl border bg-white p-4 shadow-sm hover:border-blue-300 focus-visible:ring-2"
              >
                <span className="text-sm font-medium text-slate-600">{m.title}</span>
                <span
                  className={
                    'mt-1 block text-2xl font-bold tabular-nums ' + (m.count ? m.color : '')
                  }
                >
                  {count(m.count)}
                </span>
              </Link>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-600">
            Counts can overlap. In execution includes assigned work awaiting a start. Awaiting
            review includes reviews in progress.
          </p>
        </div>
        <div className="grid gap-6 xl:grid-cols-2">
          <Panel title="Upcoming deadlines" href={upcomingUrl}>
            <Preview
              headers={['Work order', 'Due date']}
              empty="No upcoming deadlines."
              rows={upcoming.map((row) => ({
                id: row.id,
                cells: [orderCell(row, true), dueDateLabel(row.dueDate)],
              }))}
            />
          </Panel>
          <Panel title="Waiting for assignment" href={waitingUrl}>
            <Preview
              headers={['Work order', 'Waiting']}
              empty="No work orders awaiting assignment."
              rows={waiting.map((row) => ({
                id: row.id,
                cells: [
                  orderCell(row, false),
                  <Duration
                    key="waiting"
                    start={row.since ? new Date(row.since) : null}
                    now={now}
                    zone={zone}
                  />,
                ],
              }))}
            />
          </Panel>
        </div>
        <Panel title="Pending requests" href={requestsUrl}>
          <Preview
            headers={['Request', 'Waiting']}
            empty="No pending requests."
            rows={requests.map((r) => ({
              id: r.id,
              cells: [
                <div key="request">
                  <Link className={link} href={requestsUrl + '&request=' + r.id}>
                    {r.workOrder.referenceNumber} &middot;{' '}
                    {r.type === 'RELEASE' ? 'Release' : 'Reassignment'}
                  </Link>
                  <p className="text-slate-600">
                    {r.requestedBy.name} &middot; {r.role === 'WORKER' ? 'Worker' : 'Reviewer'}
                  </p>
                </div>,
                <Duration key="time" start={r.requestedAt} now={now} zone={zone} />,
              ],
            }))}
          />
        </Panel>
        <div className="grid gap-6 xl:grid-cols-2">
          {workloads.map((w) => {
            const title = w.role === 'WORKER' ? 'Worker' : 'Reviewer';
            const href = '/users?role=' + w.role;
            return (
              <Panel key={w.role} title={title + ' workload'} href={href}>
                <p className="px-4 text-sm text-slate-600">
                  Recommended workload &middot; {count(w.recommended)}
                </p>
                <dl className="grid grid-cols-3 gap-2 p-4 text-sm">
                  {['Below', 'At capacity', 'Above'].map((label, i) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd
                        className={
                          'text-xl font-semibold tabular-nums wrap-anywhere ' +
                          (i === 2 && w.above
                            ? 'text-red-700'
                            : i === 1 && w.atLimit
                              ? 'text-amber-800'
                              : '')
                        }
                      >
                        {count([w.below, w.atLimit, w.above][i]!)}
                      </dd>
                    </div>
                  ))}
                </dl>
                {w.inactive > 0 && (
                  <Link className={link + ' mx-4 mb-3 text-sm'} href={href + '&status=inactive'}>
                    {count(w.inactive)} inactive {title.toLowerCase()}
                    {w.inactive === 1 ? '' : 's'} with assignments
                  </Link>
                )}
                <Preview
                  headers={[title, 'Active']}
                  rows={w.people.map((p) => ({
                    id: p.id,
                    cells: [
                      <div key="person">
                        {p.name}{' '}
                        <Badge variant="outline">
                          {p.active > w.recommended ? 'Above' : 'At capacity'}
                        </Badge>
                      </div>,
                      count(p.active) + ' / ' + count(w.recommended),
                    ],
                  }))}
                  empty={
                    w.below ? 'All below capacity.' : 'No active ' + title.toLowerCase() + 's.'
                  }
                />
              </Panel>
            );
          })}
        </div>
      </section>
      <Suspense
        key={String(month)}
        fallback={
          <div role="status" className="space-y-6">
            <Skeleton className="h-10 w-48" />
            <Skeleton className="h-16" />
            <span className="sr-only">Loading historical performance</span>
            <Skeleton className="h-64" />
          </div>
        }
      >
        <HistoricalPerformance month={month} />
      </Suspense>
    </div>
  );
}
