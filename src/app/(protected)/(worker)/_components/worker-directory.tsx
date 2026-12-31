'use client';
import type { MapConfig } from '@/lib/maps/config';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { ArrowUp, ArrowDown, RefreshCw } from 'lucide-react';
import type { z } from 'zod';
import type { availableWorkSchema, myWorkSchema } from '@/lib/work-orders/validation';
import { useTableSearch } from '@/hooks/use-table-search';
import { TableSearch, Choice, ClearFilters, TablePagination } from '@/components/ui/table-controls';
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { MyRequests } from '../../work-orders/_components/my-requests';
import { PendingBadge } from '../../work-orders/_components/assignment-request';
import { Badge } from '@/components/ui/badge';
import { formatDate } from '@/lib/date';
import { distanceLabel } from '@/lib/geo/distance';
import { LocationControls, type Proximity } from './location-controls';
import {
  priorities,
  executionLabel,
  executionStatuses,
  PriorityBadge,
  WorkloadSummary,
  dueDateLabel,
} from '../../work-orders/_components/work-order-display';
import { claim, fetchAvailable, fetchMine } from '../actions';
import { WorkerDetails } from './worker-details';
import {
  ClaimConfirmation,
  type ClaimTarget,
} from '../../work-orders/_components/claim-confirmation';

type AvailableFilters = z.infer<typeof availableWorkSchema>;
type MyFilters = z.infer<typeof myWorkSchema>;
type Filters = Omit<AvailableFilters, 'sort' | 'proximity'> & {
  sort: AvailableFilters['sort'] | MyFilters['sort'];
  executionStatus?: MyFilters['executionStatus'];
  proximity?: Proximity;
};
type Directory = Awaited<ReturnType<typeof fetchAvailable>>;
export function WorkerDirectory({
  view,
  initial,
  filters: defaults,
  zone,
  mapConfig,
}: {
  view: 'mine' | 'available';
  initial: Directory;
  filters: Filters;
  zone: string;
  mapConfig?: MapConfig | null;
}) {
  const mine = view === 'mine';
  const title = mine ? 'My Work' : 'Available Work';
  const [filters, setFilters] = useState(defaults);
  const [list, setList] = useState(initial);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('ready');
  const [details, setDetails] = useState<string | null>(null);
  const [target, setTarget] = useState<ClaimTarget | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const schedule = useTableSearch();
  const pending = state === 'loading';
  const { proximity } = filters;
  const executionStatus = filters.executionStatus ?? 'all';
  const filtered =
    !!filters.search ||
    filters.priority !== 'all' ||
    executionStatus !== 'all' ||
    !!proximity?.radius;
  const ascending = filters.order === 'asc';
  const offset = (list.page - 1) * filters.limit;
  function load(change: Partial<Filters>) {
    const next = { ...filters, page: 1, ...change };
    setFilters(next);
    setState('loading');
    schedule(change.search !== undefined, async (current) => {
      try {
        const data = await (mine ? fetchMine(next) : fetchAvailable(next));
        if (!current()) return;
        setList(data);
        setFilters({ ...next, page: data.page });
        setState('ready');
      } catch {
        if (current()) setState('error');
      }
    });
  }
  function refresh() {
    load({ page: filters.page });
  }
  function restore() {
    if (trigger.current?.isConnected && !trigger.current.disabled) trigger.current.focus();
    else heading.current?.focus();
  }
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 ref={heading} tabIndex={-1} className="text-3xl font-bold tracking-tight">
            {title}
          </h1>
          <p className="mt-2 text-slate-600">
            {mine ? 'View work orders assigned to you.' : 'Find and claim available work orders.'}
          </p>
          <WorkloadSummary {...list.workload} unit="work order" />
        </div>
        <div className="flex flex-wrap gap-2">
          {mine && <MyRequests zone={zone} refresh={refresh} />}
          <Button
            variant="ghost"
            className="h-10 rounded-lg border border-slate-200 bg-white text-sm text-primary"
            disabled={pending}
            onClick={refresh}
          >
            <RefreshCw aria-hidden className="size-4" />
            Refresh
          </Button>
        </div>
      </header>
      <section
        aria-label={title}
        className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white text-sm shadow-xs"
      >
        <div className="flex flex-wrap items-center gap-2 p-4">
          <TableSearch
            label="Search work orders"
            placeholder="Search work orders…"
            value={filters.search}
            maxLength={120}
            change={(search) => load({ search })}
          />
          <Choice
            label="Filter by priority"
            value={filters.priority}
            options={{ all: 'All priorities', ...priorities }}
            change={(priority) => load({ priority: priority as Filters['priority'] })}
          />
          {mine && (
            <Choice
              label="Filter by execution status"
              value={executionStatus}
              options={{ all: 'All statuses', ...executionStatuses }}
              change={(value) => load({ executionStatus: value as typeof executionStatus })}
            />
          )}
          <div className="flex items-center gap-1">
            <Choice
              label="Sort work orders by"
              value={proximity?.nearest ? 'distance' : filters.sort}
              options={{
                ...(proximity ? { distance: 'Nearest first' } : {}),
                referenceNumber: 'Reference',
                title: 'Work order title',
                location: 'Location',
                priority: 'Priority',
                dueDate: 'Due date',
                ...(mine
                  ? { claimedAt: 'Claim date', executionStatus: 'Execution status' }
                  : { publishedAt: 'Publication date' }),
              }}
              change={(sort) => {
                if (proximity && sort === 'distance')
                  load({ proximity: { ...proximity, nearest: true } });
                else
                  load({
                    sort: sort as Filters['sort'],
                    ...(proximity ? { proximity: { ...proximity, nearest: false } } : {}),
                  });
              }}
            />
            <Button
              size="icon"
              hidden={proximity?.nearest}
              variant="ghost"
              aria-label={ascending ? 'Sort descending' : 'Sort ascending'}
              onClick={() => load({ order: ascending ? 'desc' : 'asc' })}
            >
              {ascending ? <ArrowUp /> : <ArrowDown />}
            </Button>
          </div>
          {filtered && (
            <ClearFilters
              clear={() =>
                load({
                  search: '',
                  priority: 'all',
                  ...(mine ? { executionStatus: 'all' as const } : {}),
                  ...(proximity ? { proximity: { ...proximity, radius: 0 } } : {}),
                })
              }
            />
          )}
        </div>
        {!mine && (
          <LocationControls value={proximity} change={(next) => load({ proximity: next })} />
        )}
        <Table aria-label={title} aria-busy={pending} className="text-left">
          <TableHeader className="bg-slate-50">
            <TableRow className="border-y border-slate-200 [&>th]:h-11 [&>th]:px-4 [&>th]:text-xs [&>th]:font-semibold [&>th]:text-slate-600">
              <TableHead>Work order</TableHead>
              <TableHead className="hidden lg:table-cell">Location</TableHead>
              <TableHead className="hidden md:table-cell">Priority</TableHead>
              <TableHead className="hidden md:table-cell">Due date</TableHead>
              {mine && <TableHead className="hidden xl:table-cell">Claimed on</TableHead>}
              <TableHead className="text-right">{mine ? 'Status' : 'Action'}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {state !== 'error' &&
              list.rows.map((row) => (
                <TableRow key={row.id} className="group border-slate-100 hover:bg-blue-50/50">
                  <TableCell className="max-w-96 whitespace-normal px-4 py-3 wrap-anywhere">
                    <div className="flex items-center justify-between gap-3">
                      <button
                        disabled={pending}
                        className="min-w-28 cursor-pointer text-left font-medium text-slate-900 hover:text-primary hover:underline"
                        onClick={(e) => {
                          trigger.current = e.currentTarget;
                          setDetails(row.id);
                        }}
                      >
                        {row.title}
                        <span className="block font-normal text-slate-600">
                          {row.referenceNumber}
                        </span>
                      </button>
                      {mine && row.pendingRequest && <PendingBadge type={row.pendingRequest} />}
                    </div>
                    {!mine && row.executionStatus && (
                      <p className="mt-1 text-sm font-medium text-primary">
                        {executionLabel(row.executionStatus)}
                      </p>
                    )}
                    {row.location && (
                      <p className="mt-1 text-slate-600 lg:hidden">{row.location}</p>
                    )}
                    {proximity && !pending && row.distance !== undefined && (
                      <p className="mt-1 text-sm font-medium text-primary">
                        {distanceLabel(row.distance)}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-2 md:hidden">
                      <PriorityBadge priority={row.priority} />
                      {row.dueDate && (
                        <span className="text-xs text-slate-600">
                          Due {dueDateLabel(row.dueDate)}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="hidden max-w-48 px-4 whitespace-normal wrap-anywhere lg:table-cell">
                    {row.location ?? '—'}
                  </TableCell>
                  <TableCell className="hidden px-4 md:table-cell">
                    <PriorityBadge priority={row.priority} />
                  </TableCell>
                  <TableCell className="hidden px-4 md:table-cell">
                    {dueDateLabel(row.dueDate)}
                  </TableCell>
                  {mine && (
                    <TableCell className="hidden px-4 xl:table-cell">
                      {row.claimedAt && formatDate(row.claimedAt, zone)}
                    </TableCell>
                  )}
                  <TableCell className="sticky right-0 w-24 bg-white px-4 text-right group-hover:bg-blue-50">
                    {mine ? (
                      <Badge className="bg-blue-50 text-primary">
                        {executionLabel(row.executionStatus)}
                      </Badge>
                    ) : (
                      <Button
                        className="h-10 rounded-lg"
                        disabled={pending}
                        aria-label={'Claim ' + row.referenceNumber}
                        onClick={(e) => {
                          trigger.current = e.currentTarget;
                          setTarget(row);
                        }}
                      >
                        Claim
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            {state === 'error' && (
              <TableRow>
                <TableCell colSpan={mine ? 6 : 5} className="p-6 text-center whitespace-normal">
                  <span role="alert">Unable to load work orders.</span>{' '}
                  <button className="text-primary underline" onClick={refresh}>
                    Try again
                  </button>
                </TableCell>
              </TableRow>
            )}
            {state === 'ready' && !list.rows.length && (
              <TableRow>
                <TableCell
                  colSpan={mine ? 6 : 5}
                  className="p-8 text-center whitespace-normal text-slate-600"
                >
                  {proximity?.radius === 'unknown' ? (
                    'No matching work orders have an unknown distance.'
                  ) : proximity?.radius ? (
                    'No work orders match the selected radius and filters.'
                  ) : filtered ? (
                    'No work orders match your search or filters.'
                  ) : mine ? (
                    <>
                      You have no assigned work orders.{' '}
                      <Link href="/available-work" className="text-primary underline">
                        Browse available work
                      </Link>
                    </>
                  ) : (
                    'No work orders are available right now.'
                  )}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        <TablePagination
          label="Work order pagination"
          page={list.page}
          pages={Math.max(1, Math.ceil(list.total / filters.limit))}
          limit={filters.limit}
          disablePaging={state !== 'ready'}
          onPage={(page) => load({ page })}
          onLimit={(limit) => load({ limit: limit as Filters['limit'] })}
        >
          <span aria-live="polite">
            {pending
              ? 'Loading work orders…'
              : state === 'error'
                ? 'Results unavailable'
                : list.total
                  ? 'Showing ' +
                    (offset + 1) +
                    '–' +
                    (offset + list.rows.length) +
                    ' of ' +
                    list.total
                  : '0 work orders'}
          </span>
        </TablePagination>
      </section>
      {details && (
        <WorkerDetails
          id={details}
          distance={proximity ? list.rows.find((row) => row.id === details)?.distance : undefined}
          mine={mine}
          zone={zone}
          mapConfig={mapConfig}
          close={() => setDetails(null)}
          restore={restore}
          refresh={refresh}
          confirm={setTarget}
        />
      )}
      {target && (
        <ClaimConfirmation
          claim={claim}
          order={target}
          cancel={() => setTarget(null)}
          restore={() => {
            if (target.button?.isConnected) target.button.focus();
            else restore();
          }}
          complete={() => {
            trigger.current = null;
            setTarget(null);
            setDetails(null);
            refresh();
          }}
        />
      )}
    </div>
  );
}
