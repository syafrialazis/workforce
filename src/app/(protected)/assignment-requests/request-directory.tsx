'use client';

import { useRef, useState } from 'react';
import { RefreshCw, LoaderCircle, ArrowUp, ArrowDown } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableHeader, TableBody, TableCell, TableRow } from '@/components/ui/table';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
  SheetClose,
} from '@/components/ui/sheet';
import {
  SortableTableHead,
  ColumnVisibility,
  TablePagination,
  TableSearch,
  Choice,
  ClearFilters,
} from '@/components/ui/table-controls';
import { formatDate } from '@/lib/date';
import { useTableSearch } from '@/hooks/use-table-search';
import { RequestRecord, statuses } from '../work-orders/_components/my-requests';
import { DetailRows, executionLabel } from '../work-orders/_components/work-order-display';
import { fetchAssignmentRequests } from './actions';
import { DecisionDialog } from './decision-dialog';

import { columns, defaults, listUrl, type Filters } from '@/lib/work-orders/request-directory';

type Page = Awaited<ReturnType<typeof fetchAssignmentRequests>>;
type Row = Page['rows'][number];
const visibility = {
  title: '',
  requester: 'hidden md:table-cell',
  type: 'hidden lg:table-cell',
  nominee: 'hidden xl:table-cell',
  requestedAt: 'hidden md:table-cell',
  status: '',
};
const roles = { WORKER: 'Worker', REVIEWER: 'Reviewer' };
const types = { RELEASE: 'Release', REASSIGNMENT: 'Reassignment' };

export function RequestDirectory({
  initialRequest,
  initial,
  zone,
  initialFilters = defaults,
}: {
  initialRequest?: Row | null;
  initial: Page;
  initialFilters?: Filters;
  zone: string;
}) {
  const [list, setList] = useState(initial);
  const [filters, setFilters] = useState(initialFilters);
  const [hidden, setHidden] = useState<string[]>([]);
  const ascending = filters.order === 'asc';
  const start = (list.page - 1) * filters.limit;
  const [state, setState] = useState<'ready' | 'loading' | 'error'>('ready');
  const [selected, select] = useState<Row | undefined>(initialRequest ?? undefined);
  const schedule = useTableSearch();
  const trigger = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = state === 'loading';
  function load(change: Partial<Filters>) {
    const next = { ...filters, page: 1, ...change };
    setFilters(next);
    setState('loading');
    schedule(change.search !== undefined, async (current) => {
      try {
        const data = await fetchAssignmentRequests(next);
        if (!current()) return;
        setList(data);
        const resolved = { ...next, page: data.page };
        setFilters(resolved);
        window.history.replaceState(null, '', listUrl(resolved));
        setState('ready');
      } catch {
        if (current()) setState('error');
      }
    });
  }
  function refresh() {
    load({ page: list.page });
  }
  function changed() {
    select(undefined);
    refresh();
  }
  return (
    <div className="space-y-6">
      {initialRequest === null && <p role="status">Request unavailable.</p>}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 ref={heading} tabIndex={-1} className="text-3xl font-bold tracking-tight">
            Assignment Requests
          </h1>
          <p className="mt-2 text-slate-600">
            Review release and reassignment requests from workers and reviewers.
          </p>
        </div>
        <Button
          variant="ghost"
          className="h-10 rounded-lg border border-slate-200 bg-white text-sm text-primary"
          disabled={pending}
          onClick={refresh}
        >
          <RefreshCw aria-hidden className="size-4" />
          Refresh
        </Button>
      </header>
      <section
        aria-label="Assignment requests"
        className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white text-sm shadow-xs"
      >
        <div className="flex flex-wrap items-center gap-2 p-4">
          <TableSearch
            label="Search requests"
            placeholder="Search requests…"
            maxLength={120}
            value={filters.search}
            change={(search) => load({ search })}
          />
          <Choice
            label="Filter by role"
            options={{ all: 'All roles', ...roles }}
            value={filters.role}
            change={(role) => load({ role: role as Filters['role'] })}
          />
          <Choice
            label="Filter by request type"
            options={{ all: 'All types', ...types }}
            value={filters.type}
            change={(type) => load({ type: type as Filters['type'] })}
          />
          <Choice
            label="Filter by status"
            options={{ all: 'All statuses', ...statuses }}
            value={filters.status}
            change={(status) => load({ status: status as Filters['status'] })}
          />
          <ColumnVisibility
            columns={columns}
            required="title"
            hidden={hidden}
            setHidden={setHidden}
          />
          {(filters.search ||
            filters.type !== 'all' ||
            filters.role !== 'all' ||
            filters.status !== 'PENDING') && (
            <ClearFilters
              clear={() => load({ search: '', role: 'all', type: 'all', status: 'PENDING' })}
            />
          )}
          <div className="flex items-center gap-1 xl:hidden">
            <Choice
              label="Sort requests by"
              options={columns}
              value={filters.sort}
              change={(sort) => load({ sort: sort as Filters['sort'], order: 'asc' })}
            />
            <Button
              size="icon"
              variant="ghost"
              aria-label={ascending ? 'Sort descending' : 'Sort ascending'}
              onClick={() => load({ order: ascending ? 'desc' : 'asc' })}
            >
              {ascending ? <ArrowUp className="size-4" /> : <ArrowDown className="size-4" />}
            </Button>
          </div>
        </div>
        <Table aria-label="Assignment requests" aria-busy={pending} className="text-left">
          <TableHeader className="bg-slate-50">
            <TableRow className="border-y border-slate-200">
              {(Object.keys(columns) as Filters['sort'][])
                .filter((key) => !hidden.includes(key))
                .map((key) => (
                  <SortableTableHead
                    key={key}
                    label={columns[key]}
                    active={filters.sort === key}
                    ascending={ascending}
                    change={(order) => load({ sort: key, order })}
                    className={visibility[key]}
                  />
                ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {state !== 'error' &&
              list.rows.map((row) => (
                <TableRow key={row.id} className="border-slate-100 hover:bg-blue-50/50">
                  <TableCell className="max-w-72 whitespace-normal px-4 py-3 wrap-anywhere">
                    <button
                      disabled={pending}
                      className="cursor-pointer text-left font-medium text-slate-900 hover:text-primary hover:underline"
                      onClick={(e) => {
                        trigger.current = e.currentTarget;
                        select(row);
                      }}
                    >
                      {row.workOrder.title}
                      <span className="block font-normal text-slate-600">
                        {row.workOrder.referenceNumber}
                      </span>
                    </button>
                    {!hidden.includes('requester') && (
                      <p className="mt-1 text-slate-600 md:hidden">
                        {row.requestedBy.name} · {roles[row.role]}
                      </p>
                    )}
                    {!hidden.includes('type') && (
                      <p className="text-slate-600 lg:hidden">{types[row.type]}</p>
                    )}
                    {!hidden.includes('requestedAt') && (
                      <p className="text-xs text-slate-600 md:hidden">
                        {formatDate(row.requestedAt, zone)}
                      </p>
                    )}
                  </TableCell>
                  {!hidden.includes('requester') && (
                    <TableCell className="px-4 py-3 hidden max-w-48 whitespace-normal wrap-anywhere md:table-cell">
                      {row.requestedBy.name}
                      <span className="block text-slate-600">{roles[row.role]}</span>
                    </TableCell>
                  )}
                  {!hidden.includes('type') && (
                    <TableCell className="px-4 py-3 hidden max-w-60 whitespace-normal lg:table-cell">
                      {types[row.type]}
                    </TableCell>
                  )}
                  {!hidden.includes('nominee') && (
                    <TableCell className="px-4 py-3 hidden max-w-44 whitespace-normal wrap-anywhere xl:table-cell">
                      {row.nominatedUser?.name ?? '—'}
                    </TableCell>
                  )}
                  {!hidden.includes('requestedAt') && (
                    <TableCell className="px-4 py-3 hidden md:table-cell">
                      {formatDate(row.requestedAt, zone)}
                    </TableCell>
                  )}
                  {!hidden.includes('status') && (
                    <TableCell className="px-4 py-3">
                      <Badge
                        className={
                          row.status === 'PENDING'
                            ? 'bg-blue-50 text-primary'
                            : 'bg-slate-100 text-slate-700'
                        }
                      >
                        {statuses[row.status]}
                      </Badge>
                    </TableCell>
                  )}
                </TableRow>
              ))}
          </TableBody>
        </Table>
        {state === 'error' ? (
          <p role="alert" className="p-8 text-center">
            Could not load requests.{' '}
            <button className="text-primary underline" onClick={() => load({ page: filters.page })}>
              Retry
            </button>
          </p>
        ) : (
          !list.total &&
          !pending && (
            <p className="p-10 text-center text-slate-600">
              No matching requests. Try another search or clear the filters.
            </p>
          )
        )}
        <TablePagination
          label="Assignment request pagination"
          page={list.page}
          pages={Math.max(1, Math.ceil(list.total / filters.limit))}
          limit={filters.limit}
          disablePaging={state !== 'ready'}
          onPage={(page) => load({ page })}
          onLimit={(limit) => load({ limit: limit as Filters['limit'] })}
        >
          <div aria-live="polite">
            {pending ? (
              <span className="flex gap-2">
                <LoaderCircle className="size-4 animate-spin" />
                Loading requests…
              </span>
            ) : (
              state === 'ready' && (
                <span>
                  {list.total ? start + 1 : 0}–{start + list.rows.length} of {list.total} requests ·{' '}
                  {zone}
                </span>
              )
            )}
          </div>
        </TablePagination>
      </section>
      {selected && (
        <Sheet
          open
          onOpenChange={(open) => {
            if (!open) {
              select(undefined);
              window.history.replaceState(null, '', listUrl(filters));
            }
          }}
        >
          <SheetContent
            className="w-full gap-0 sm:max-w-[520px]"
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              if (trigger.current?.isConnected && !trigger.current.disabled)
                trigger.current.focus();
              else heading.current?.focus();
            }}
          >
            <SheetHeader className="border-b p-6">
              <SheetTitle className="text-xl">Assignment request</SheetTitle>
              <SheetDescription className="wrap-anywhere">
                {selected.workOrder.title}
              </SheetDescription>
            </SheetHeader>
            <RequestDetails row={selected} zone={zone} changed={changed} />
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

export function RequestDetails({
  row,
  zone,
  changed,
}: {
  row: Row;
  zone: string;
  changed: () => void;
}) {
  const order = row.workOrder;
  const target = {
    id: order.id,
    referenceNumber: order.referenceNumber,
    revision: order.revision,
    role: row.role,
    owner: row.requestedBy.name,
    assignmentId: row.assignmentId,
    requestId: row.id,
    nomineeId: row.nominatedUserId,
    nomineeName: row.nominatedUser?.name,
    restart: order.executionStatus === 'EN_ROUTE' || order.executionStatus === 'IN_PROGRESS',
  };
  return (
    <>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm wrap-anywhere">
        <p className="font-semibold">Requested by {row.requestedBy.name}</p>
        <ul>
          <RequestRecord row={row} zone={zone} />
        </ul>
        {row.resolvedBy && <p>Resolved by {row.resolvedBy.name}</p>}
        <div>
          <h3 className="mb-2 font-semibold">Current work order</h3>
          <DetailRows
            rows={[
              [
                'Execution status',
                order.cancelledAt
                  ? 'Cancelled'
                  : order.executionStatus || order.assignedTo
                    ? executionLabel(order.executionStatus)
                    : 'Unassigned',
              ],
              ['Worker', order.assignedTo?.name ?? 'Unassigned'],
              ['Reviewer', order.reviewer?.name ?? 'Unassigned'],
            ]}
          />
        </div>
      </div>
      <SheetFooter className="flex-row flex-wrap justify-end border-t p-5">
        <SheetClose asChild>
          <Button variant="ghost">Close</Button>
        </SheetClose>
        {row.status === 'PENDING' && (
          <>
            <DecisionDialog action="reject" target={target} changed={changed} />
            <DecisionDialog
              action={row.type === 'RELEASE' ? 'release' : 'reassign'}
              target={target}
              changed={changed}
            />
          </>
        )}
      </SheetFooter>
    </>
  );
}
