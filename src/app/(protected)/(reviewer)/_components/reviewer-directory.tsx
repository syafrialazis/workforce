'use client';
import type { MapConfig } from '@/lib/maps/config';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { ArrowUp, ArrowDown, RefreshCw } from 'lucide-react';
import type { z } from 'zod';
import type { availableReviewsSchema, myReviewsSchema } from '@/lib/work-orders/validation';
import { useTableSearch } from '@/hooks/use-table-search';
import {
  TableSearch,
  Choice,
  SortableTableHead,
  ClearFilters,
  TablePagination,
} from '@/components/ui/table-controls';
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

import {
  priorities,
  PriorityBadge,
  WorkloadSummary,
  dueDateLabel,
} from '../../work-orders/_components/work-order-display';
import { claim, fetchAvailable, fetchMine } from '../actions';
import {
  ClaimConfirmation,
  type ClaimTarget,
} from '../../work-orders/_components/claim-confirmation';
import { ReviewerDetails, reviewLabel, reviewStatuses } from './reviewer-details';
type Filters = z.infer<typeof availableReviewsSchema> & {
  reviewStatus?: z.infer<typeof myReviewsSchema>['reviewStatus'];
};
const sorts = {
  referenceNumber: 'Reference',
  title: 'Work order title',
  location: 'Location',
  priority: 'Priority',
  dueDate: 'Due date',
  submittedAt: 'Submission date',
  assignee: 'Assigned worker',
  template: 'Template',
};
type Directory = Awaited<ReturnType<typeof fetchAvailable>>;
export function ReviewerDirectory({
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
  const title = mine ? 'My Reviews' : 'Available Reviews';
  const [filters, setFilters] = useState(defaults);
  const [list, setList] = useState(initial);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('ready');
  const [details, setDetails] = useState<string | null>(null);
  const [target, setTarget] = useState<ClaimTarget | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const schedule = useTableSearch();
  const pending = state === 'loading';

  const status = filters.reviewStatus ?? 'all';
  const filtered = !!filters.search || filters.priority !== 'all' || status !== 'all';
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

  function column(sort: Filters['sort'], label: string, className = '') {
    return (
      <SortableTableHead
        label={label}
        className={className}
        active={filters.sort === sort}
        ascending={ascending}
        change={(order) => load({ sort, order })}
      />
    );
  }
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 ref={heading} tabIndex={-1} className="text-3xl font-bold tracking-tight">
            {title}
          </h1>
          <p className="mt-2 text-slate-600">
            {mine ? 'Track your assigned reviews.' : 'Browse submitted work orders.'}
          </p>
          <WorkloadSummary {...list.workload} unit="review" />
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
            label="Search reviews"
            placeholder="Search reviews…"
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
              label="Filter by review status"
              value={status}
              options={{ all: 'All statuses', ...reviewStatuses }}
              change={(value) => load({ reviewStatus: value as typeof status })}
            />
          )}
          <div className="flex items-center gap-1">
            <Choice
              label="Sort reviews by"
              value={filters.sort}
              options={sorts}
              change={(value) => load({ sort: value as Filters['sort'], order: 'asc' })}
            />
            <Button
              size="icon"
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
                  ...(mine ? { reviewStatus: 'all' as const } : {}),
                })
              }
            />
          )}
        </div>
        <Table aria-label={title} aria-busy={pending} className="text-left">
          <TableHeader className="bg-slate-50">
            <TableRow className="border-y border-slate-200 [&>th]:h-11 [&>th]:px-4 [&>th]:text-xs [&>th]:font-semibold [&>th]:text-slate-600">
              {column('title', 'Work order')}
              {column('assignee', 'Assigned worker', 'hidden xl:table-cell')}
              {column('priority', 'Priority', 'hidden md:table-cell')}
              {column('dueDate', 'Due date', 'hidden lg:table-cell')}
              {column('submittedAt', 'Submitted on', 'hidden md:table-cell')}
              {mine ? (
                <TableHead className="hidden text-right md:table-cell">Review status</TableHead>
              ) : (
                <TableHead className="text-right">Action</TableHead>
              )}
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

                    <p className="mt-1 text-xs text-slate-600">
                      Submission #{row.submissionNumber}
                      {row.location && ' · ' + row.location}
                    </p>
                    <p className="mt-1 text-slate-600 xl:hidden">{row.assignedName}</p>
                    <p className="mt-1 text-xs text-slate-600 md:hidden">
                      Submitted {formatDate(row.submittedAt, zone)}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 lg:hidden">
                      <span className="md:hidden">
                        <PriorityBadge priority={row.priority} />
                      </span>
                      {row.dueDate && (
                        <span className="text-xs text-slate-600">
                          Due {dueDateLabel(row.dueDate)}
                        </span>
                      )}
                      {mine && (
                        <Badge className="bg-blue-50 text-primary md:hidden">
                          {reviewLabel(row)}
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="hidden max-w-48 px-4 whitespace-normal wrap-anywhere xl:table-cell">
                    {row.assignedName}
                  </TableCell>
                  <TableCell className="hidden px-4 md:table-cell">
                    <PriorityBadge priority={row.priority} />
                  </TableCell>
                  <TableCell className="hidden px-4 lg:table-cell">
                    {dueDateLabel(row.dueDate)}
                  </TableCell>
                  <TableCell className="hidden px-4 md:table-cell">
                    {formatDate(row.submittedAt, zone)}
                  </TableCell>
                  {mine ? (
                    <TableCell className="hidden px-4 text-right md:table-cell">
                      <Badge className="bg-blue-50 text-primary">{reviewLabel(row)}</Badge>
                    </TableCell>
                  ) : (
                    <TableCell className="sticky right-0 w-24 bg-white px-4 text-right group-hover:bg-blue-50">
                      <Button
                        className="h-10 rounded-lg"
                        disabled={pending}
                        aria-label={'Claim review for ' + row.referenceNumber}
                        onClick={(event) => {
                          trigger.current = event.currentTarget;
                          setTarget(row);
                        }}
                      >
                        Claim
                      </Button>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            {state === 'error' && (
              <TableRow>
                <TableCell colSpan={6} className="p-6 text-center whitespace-normal">
                  <span role="alert">Unable to load reviews.</span>{' '}
                  <button className="text-primary underline" onClick={refresh}>
                    Try again
                  </button>
                </TableCell>
              </TableRow>
            )}
            {state === 'ready' && !list.rows.length && (
              <TableRow>
                <TableCell colSpan={6} className="p-8 text-center whitespace-normal text-slate-600">
                  {filtered ? (
                    'No reviews match your search or filters. Try another search or clear the filters.'
                  ) : mine ? (
                    <>
                      You have no assigned reviews.{' '}
                      <Link href="/available-reviews" className="text-primary underline">
                        Browse available reviews
                      </Link>
                    </>
                  ) : (
                    'No submissions are awaiting review.'
                  )}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        <TablePagination
          label="Review pagination"
          page={list.page}
          pages={Math.max(1, Math.ceil(list.total / filters.limit))}
          limit={filters.limit}
          disablePaging={state !== 'ready'}
          onPage={(page) => load({ page })}
          onLimit={(limit) => load({ limit: limit as Filters['limit'] })}
        >
          <span aria-live="polite">
            {pending
              ? 'Loading reviews…'
              : state === 'error'
                ? 'Results unavailable'
                : list.total
                  ? 'Showing ' +
                    (offset + 1) +
                    '–' +
                    (offset + list.rows.length) +
                    ' of ' +
                    list.total
                  : '0 reviews'}
          </span>
        </TablePagination>
      </section>
      {details && (
        <ReviewerDetails
          refresh={refresh}
          id={details}
          mine={mine}
          zone={zone}
          mapConfig={mapConfig}
          close={(stale) => {
            setDetails(null);
            if (stale) refresh();
          }}
          restore={restore}
          confirm={setTarget}
        />
      )}
      {target && (
        <ClaimConfirmation
          review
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
