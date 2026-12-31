import { useState } from 'react';
import { History } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetTrigger,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Choice, TablePagination, TableSearch } from '@/components/ui/table-controls';
import { useTableSearch } from '@/hooks/use-table-search';
import { formatDate } from '@/lib/date';
import { fetchRequests } from '../request-actions';
import { RequestDialog } from './assignment-request';

type Page = Awaited<ReturnType<typeof fetchRequests>>;
export const statuses = {
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
  INVALIDATED: 'Invalidated',
};

export function RequestRecord({
  row,
  zone,
  changed,
}: {
  row: Page['rows'][number];
  zone: string;
  changed?: () => void;
}) {
  const reference = row.workOrder.referenceNumber;
  return (
    <li className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm wrap-anywhere">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{reference}</h3>
        <Badge
          className={
            row.status === 'PENDING' ? 'bg-blue-50 text-primary' : 'bg-slate-100 text-slate-700'
          }
        >
          {statuses[row.status]}
        </Badge>
      </div>
      <p>
        {row.role === 'WORKER' ? 'Worker' : 'Reviewer'} ·{' '}
        {row.type === 'RELEASE' ? 'Release' : 'Reassignment'}
      </p>
      <p className="text-xs text-slate-600">Requested {formatDate(row.requestedAt, zone)}</p>
      <p className="whitespace-pre-wrap">{row.reason}</p>
      {row.nominatedUser && <p>Nominated replacement: {row.nominatedUser.name}</p>}
      {row.resolvedAt && (
        <div className="space-y-2 border-t pt-3">
          <p className="text-xs text-slate-600">Resolved {formatDate(row.resolvedAt, zone)}</p>
          <p className="whitespace-pre-wrap">{row.resolutionReason}</p>
          {row.replacement && <p>Assigned to {row.replacement.name}</p>}
        </div>
      )}
      {row.status === 'PENDING' && changed && (
        <RequestDialog
          action={{ type: 'WITHDRAW', requestId: row.id }}
          reference={reference}
          changed={changed}
        />
      )}
    </li>
  );
}

const defaults = { page: 1, limit: 10, status: 'all', search: '' };
export function MyRequests({ zone, refresh }: { zone: string; refresh: () => void }) {
  const schedule = useTableSearch();
  const [filters, setFilters] = useState(defaults);
  const [result, setResult] = useState<Page | null>();
  function load(next: typeof defaults, typing = false) {
    setFilters(next);
    setResult(undefined);
    schedule(typing, async (current) => {
      try {
        const data = await fetchRequests(next);
        if (current()) setResult(data);
      } catch {
        if (current()) setResult(null);
      }
    });
  }
  return (
    <Sheet
      onOpenChange={(open) => {
        if (open) load(defaults);
      }}
    >
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          className="h-10 rounded-lg border border-slate-200 bg-white text-sm text-primary"
        >
          <History aria-hidden className="size-4" />
          My Requests
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full gap-0 sm:max-w-xl">
        <SheetHeader className="border-b p-6">
          <SheetTitle className="text-xl">My Requests</SheetTitle>
          <SheetDescription>Track your release and reassignment requests.</SheetDescription>
        </SheetHeader>
        <div className="flex flex-wrap gap-2 p-4">
          <TableSearch
            label="Search by work order number"
            placeholder="Work order number"
            value={filters.search}
            maxLength={120}
            change={(search) => load({ ...filters, search, page: 1 }, true)}
          />
          <Choice
            label="Filter requests by status"
            options={{ all: 'All statuses', ...statuses }}
            value={filters.status}
            change={(status) => load({ ...filters, status, page: 1 })}
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4" aria-busy={result === undefined}>
          {result === undefined ? (
            <p role="status">Loading requests…</p>
          ) : result === null ? (
            <p role="alert">
              Unable to load requests.{' '}
              <button onClick={() => load(filters)} className="text-primary underline">
                Try again
              </button>
            </p>
          ) : result.total === 0 ? (
            <p className="py-8 text-center text-sm text-slate-600">
              {filters.search || filters.status !== 'all'
                ? 'No matches.'
                : 'You have no assignment requests.'}
            </p>
          ) : (
            <ul className="space-y-3">
              {result.rows.map((row) => (
                <RequestRecord
                  key={row.id}
                  row={row}
                  zone={zone}
                  changed={() => {
                    load(filters);
                    refresh();
                  }}
                />
              ))}
            </ul>
          )}
        </div>
        {result && (
          <TablePagination
            label="Request pagination"
            page={result.page}
            pages={Math.max(1, Math.ceil(result.total / filters.limit))}
            limit={filters.limit}
            disablePaging={false}
            onPage={(page) => load({ ...filters, page })}
            onLimit={(limit) => load({ ...filters, page: 1, limit })}
          >
            <span>
              {result.total} {result.total === 1 ? 'request' : 'requests'}
            </span>
          </TablePagination>
        )}
      </SheetContent>
    </Sheet>
  );
}
