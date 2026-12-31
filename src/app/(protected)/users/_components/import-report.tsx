import { useEffect, useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useTableSearch } from '@/hooks/use-table-search';
import {
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetClose,
  SheetFooter,
} from '@/components/ui/sheet';
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import {
  reportColumns,
  reportPage,
  type TableRowData,
  reportRows,
  reportSummary,
  resultStatus,
  type ReportRow,
  type ReportSort,
} from '@/lib/users/import/report';
import {
  SortableTableHead,
  Choice,
  TableSearch,
  ClearFilters,
  TablePagination,
} from '@/components/ui/table-controls';

export function ImportReport({
  rows,
  restart,
  zone,
}: {
  zone: string;
  rows: ReportRow[];
  restart: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const summary = reportSummary(rows);
  useEffect(() => {
    heading.current?.focus();
    heading.current?.scrollIntoView({ block: 'start' });
  }, []);
  return (
    <>
      <SheetHeader className="border-b p-6">
        <SheetTitle ref={heading} tabIndex={-1} className="scroll-mt-6 text-xl outline-none">
          Import Results
        </SheetTitle>
        <SheetDescription>
          This report will be cleared when you close this window or start another import.
        </SheetDescription>
      </SheetHeader>
      <div className="min-w-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ['Processed', summary.total, 'text-slate-900'],
            ['Success', summary.success, 'text-emerald-700'],
            ['Failed', summary.failed, 'text-red-700'],
            ['Email warnings', summary.warnings, 'text-amber-800'],
          ].map(([label, count, color]) => (
            <div key={label} className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
              <dt className="text-xs font-medium text-slate-600">{label}</dt>
              <dd className={'mt-1 text-2xl font-semibold tabular-nums ' + color}>{count}</dd>
            </div>
          ))}
        </dl>
        {summary.warnings > 0 && (
          <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            Accounts with email warnings are included in Success. Reissue their invitations from the
            directory.
          </p>
        )}
        <ImportTable zone={zone} rows={rows} />
      </div>
      <SheetFooter className="flex-row flex-wrap justify-end border-t p-5">
        <Button variant="ghost" onClick={restart}>
          Import another file
        </Button>
        <SheetClose asChild>
          <Button>Done</Button>
        </SheetClose>
      </SheetFooter>
    </>
  );
}

export function ImportTable({
  zone,
  rows,
  preview = false,
}: {
  zone: string;
  rows: TableRowData[];
  preview?: boolean;
}) {
  const [search, setSearch] = useState('');
  const schedule = useTableSearch();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  function applySearch(value: string, typing = false) {
    setQuery(value);
    schedule(typing, () => {
      setSearch(value);
      setPage(1);
    });
  }
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState<ReportSort>('rowNumber');
  const [descending, setDescending] = useState(false);
  const [limit, setLimit] = useState(10);

  const matches = reportRows(rows, search, status, sort, descending, preview);
  const { pages, start, visible } = reportPage(matches, page, limit);
  return (
    <section
      aria-label="Import records"
      className="overflow-hidden rounded-xl border border-slate-200 bg-white text-sm shadow-xs"
    >
      <div className="flex flex-wrap items-center gap-2 p-4">
        <TableSearch
          label="Search import records"
          placeholder="Search import records…"
          value={query}
          change={(value) => applySearch(value, true)}
        />
        <Choice
          label="Import status"
          value={status}
          options={
            preview
              ? { all: 'All statuses', Ready: 'Ready', Failed: 'Failed' }
              : {
                  all: 'All statuses',
                  Success: 'Success',
                  Failed: 'Failed',
                  warning: 'Email warnings',
                }
          }
          change={(value) => {
            setStatus(value);
            applySearch(query);
          }}
        />
        {(query || status !== 'all') && (
          <ClearFilters
            clear={() => {
              setStatus('all');
              applySearch('');
            }}
          />
        )}
      </div>
      <Table
        aria-busy={query !== search}
        aria-label={preview ? 'User import preview' : 'User import results'}
      >
        <TableHeader className="bg-slate-50">
          <TableRow className="border-y border-slate-200">
            {(Object.keys(reportColumns) as ReportSort[]).map((key) => (
              <SortableTableHead
                key={key}
                label={reportColumns[key]}
                active={sort === key}
                ascending={!descending}
                change={(order) => {
                  setSort(key);
                  setDescending(order === 'desc');
                  setPage(1);
                }}
              />
            ))}
            <TableHead className="h-11 px-4 text-xs font-semibold text-slate-600">
              Details
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.map((row) => (
            <TableRow
              key={row.rowNumber}
              className="border-slate-100 hover:bg-blue-50/50 [&>td]:px-4 [&>td]:py-3"
            >
              <TableCell className="font-medium tabular-nums">{row.rowNumber}</TableCell>
              <TableCell className="min-w-24 gap-2 break-words whitespace-normal [overflow-wrap:anywhere]">
                <p className="text-slate-900 font-medium">{row.name || '—'}</p>
                <p className="text-slate-600">{row.email || '—'}</p>
              </TableCell>
              <TableCell className="max-w-28 break-all whitespace-normal">
                {preview && row.role === 'ADMIN' ? (
                  <strong className="text-primary">Admin</strong>
                ) : (
                  row.role.charAt(0).toUpperCase() + row.role.slice(1).toLowerCase() || '—'
                )}
              </TableCell>
              <TableCell>
                <Badge
                  className={
                    row.issues.length ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-800'
                  }
                >
                  {resultStatus(row, preview)}
                </Badge>
              </TableCell>
              <TableCell className="min-w-40 whitespace-normal text-slate-600">
                {row.issues.length ? (
                  <ul className="space-y-1">
                    {row.issues.map((issue) => (
                      <li key={issue}>{issue}</li>
                    ))}
                  </ul>
                ) : preview ? (
                  'No issue found'
                ) : row.warning ? (
                  <div className="space-y-1 text-slate-600">
                    <Badge className="bg-amber-50 text-amber-800">Email warning</Badge>
                    <p>{row.warning}</p>
                  </div>
                ) : (
                  'Invitation sent successfully.'
                )}
              </TableCell>
            </TableRow>
          ))}
          {!matches.length && (
            <TableRow>
              <TableCell colSpan={5} className="p-10 text-center text-slate-600 whitespace-normal">
                No matching rows. Try another search or clear the filters.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      <TablePagination
        label="Import table pagination"
        limitLabel="Import rows per page"
        page={page}
        pages={pages}
        limit={limit}
        disablePaging={query !== search}
        onPage={setPage}
        onLimit={(value) => {
          setLimit(value);
          setPage(1);
        }}
      >
        <span role="status">
          {matches.length ? start + 1 : 0}–{start + visible.length} of {matches.length}{' '}
          {matches.length === 1 ? 'user' : 'users'} · {zone}
        </span>
      </TablePagination>
    </section>
  );
}
