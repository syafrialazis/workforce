import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Choice,
  ClearFilters,
  SortableTableHead,
  TablePagination,
  TableSearch,
} from '@/components/ui/table-controls';
import type { PreviewRow } from '@/lib/work-orders/import/preview';
import type { Receipt } from '@/lib/work-orders/import/commit';
import { Search } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

export function ImportReport({
  rows,
  results,
  zone,
}: {
  zone: string;
  rows: PreviewRow[];
  results: Receipt[];
}) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [sort, setSort] = useState({ index: 0, ascending: true });
  const [limit, setLimit] = useState(10);
  const [page, setPage] = useState(1);
  const invalid = rows.filter((r) => r.errors.length).length;
  const warnings = rows.filter((r) => r.warnings.length).length;
  const done = results.length > 0;
  const published = results[0]?.action === 'publish';
  const createdMessage = published
    ? 'Work order created and published.'
    : 'Draft created successfully.';
  const columns = ['Excel Row', 'Work Order', done ? 'Template' : 'Due Date', 'Status'];
  const start = (page - 1) * limit;
  const reports = (done ? results : rows)
    .map((r) => {
      const receipt = 'reference' in r ? r : null;
      const item = 'fields' in r ? r : undefined;
      const f = item?.fields;
      const state = done ? 'Success' : item?.errors.length ? 'Failed' : 'Ready';
      const values = [
        String(r.row),
        receipt?.title ?? f?.title ?? '',
        done ? (receipt?.template ?? '') : (f?.dueDate ?? ''),
        state,
      ];
      return { r, receipt, item, f, state, values };
    })
    .filter(
      ({ state, item, receipt, values }) =>
        (status === 'all' ||
          state === status ||
          (status === 'Warnings' && item?.warnings.length)) &&
        [
          ...values,
          item?.template,
          receipt?.reference,
          receipt && createdMessage,
          ...(item?.errors ?? []),
          ...(item?.warnings ?? []),
          ...Object.values(item?.fields ?? {}),
        ]
          .join(' ')
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort(
      (a, b) =>
        (a.values[sort.index] ?? '').localeCompare(b.values[sort.index] ?? '', undefined, {
          numeric: true,
        }) * (sort.ascending ? 1 : -1),
    );
  return (
    <>
      {done ? (
        <>
          <p role="status" className="text-sm font-medium text-emerald-800">
            {results.length} {results.length === 1 ? 'work order' : 'work orders'}{' '}
            {published
              ? 'imported and published.'
              : results.length === 1
                ? 'imported as a draft.'
                : 'imported as drafts.'}
          </p>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {[
              ['Processed', results.length, 'text-slate-900'],
              [published ? 'Published' : 'Drafts created', results.length, 'text-emerald-700'],
              ['Templates', new Set(results.map((r) => r.template)).size, 'text-primary'],
            ].map(([label, count, color]) => (
              <div
                key={label}
                className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs"
              >
                <dt className="text-xs font-medium text-slate-600">{label}</dt>
                <dd className={'mt-1 text-2xl font-semibold tabular-nums ' + color}>{count}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p role="status" className="text-sm font-medium">
          {rows.length} {rows.length === 1 ? 'record' : 'records'} ·{' '}
          <span className="text-emerald-800">{rows.length - invalid} ready</span> ·{' '}
          <span className="text-red-800">{invalid} failed</span> ·{' '}
          <span className="text-amber-800">{warnings} with warnings</span>
        </p>
      )}
      <section
        aria-label="Import records"
        className="overflow-hidden rounded-xl border border-slate-200 bg-white text-sm shadow-xs"
      >
        <div className="flex flex-wrap items-center gap-2 p-4">
          <TableSearch
            label="Search import"
            placeholder="Search work orders"
            value={search}
            change={(v) => {
              setSearch(v);
              setPage(1);
            }}
          />
          {!done && (
            <Choice
              label="Import status"
              options={{
                all: 'All statuses',
                Ready: 'Ready',
                Failed: 'Failed',
                Warnings: 'Warnings',
              }}
              value={status}
              change={(value) => {
                setStatus(value);
                setPage(1);
              }}
            />
          )}
          {(search || status !== 'all') && (
            <ClearFilters
              clear={() => {
                setSearch('');
                setStatus('all');
                setPage(1);
              }}
            />
          )}
        </div>
        <Table aria-label="Work order import">
          <TableHeader className="bg-slate-50">
            <TableRow className="border-y border-slate-200">
              {columns.map((label, index) => (
                <SortableTableHead
                  key={label}
                  label={label}
                  active={sort.index === index}
                  ascending={sort.ascending}
                  change={(order) => {
                    setSort({ index, ascending: order === 'asc' });
                    setPage(1);
                  }}
                  className={index === 2 && done ? 'hidden sm:table-cell' : ''}
                />
              ))}
              <TableHead className="h-11 px-4 text-xs font-semibold text-slate-600">
                Details
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {reports.slice(start, start + limit).map(({ r, receipt, item, f, state, values }) => (
              <TableRow
                key={r.row}
                className="border-slate-100 hover:bg-blue-50/50 [&>td]:px-4 [&>td]:py-3"
              >
                <TableCell className="font-medium tabular-nums">{r.row}</TableCell>
                <TableCell className="max-w-64 px-4 py-3 whitespace-normal wrap-anywhere">
                  {receipt && (
                    <div>
                      {receipt.id ? (
                        <a
                          className="font-medium text-primary hover:underline"
                          href={'/work-orders?order=' + receipt.id}
                        >
                          {receipt.reference}
                        </a>
                      ) : (
                        receipt.reference
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <span className="min-w-0 font-medium text-slate-900">{values[1] || '—'}</span>

                    {f && (
                      <Popover>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            aria-label="View work order details"
                            title="View details"
                            className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-primary transition-colors hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-primary"
                          >
                            <Search className="size-4" aria-hidden="true" />
                          </button>
                        </PopoverTrigger>

                        <PopoverContent
                          align="start"
                          sideOffset={8}
                          className="w-80 max-w-[calc(100vw-2rem)] border-blue-100 p-4"
                        >
                          <h4 className="mb-3 text-sm font-semibold text-slate-900">
                            Work order details
                          </h4>

                          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm text-slate-900 [&>dt]:font-medium [&>dt]:text-slate-600">
                            <dt>Template</dt>
                            <dd>
                              {r.template || '—'} {r.version && 'v' + r.version}
                            </dd>

                            <dt>Priority</dt>
                            <dd>{f.priority || '—'}</dd>

                            <dt>Latitude</dt>
                            <dd>{f.latitude === '' ? '—' : f.latitude}</dd>

                            <dt>Longitude</dt>
                            <dd>{f.longitude === '' ? '—' : f.longitude}</dd>

                            <dt className="col-span-2 border-t border-blue-100 pt-2">
                              Instructions
                            </dt>
                            <dd className="col-span-2 whitespace-pre-wrap wrap-anywhere">
                              {f.instructions || 'No instructions'}
                            </dd>
                          </dl>
                        </PopoverContent>
                      </Popover>
                    )}
                  </div>

                  {done && (
                    <p className="sm:hidden">
                      {r.template} {r.version && 'v' + r.version}
                    </p>
                  )}

                  {f && (
                    <p className="text-slate-600">
                      {[f.targetAsset, f.location].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </TableCell>
                {done ? (
                  <TableCell className="hidden max-w-40 whitespace-normal wrap-anywhere sm:table-cell">
                    {r.template} {r.version && 'v' + r.version}
                  </TableCell>
                ) : (
                  <TableCell>{f?.dueDate || 'Not available'}</TableCell>
                )}
                <TableCell className="px-4">
                  <Badge
                    className={
                      state === 'Failed'
                        ? 'bg-red-50 text-red-800'
                        : 'bg-emerald-50 text-emerald-800'
                    }
                  >
                    {state}
                  </Badge>
                </TableCell>
                <TableCell className="min-w-40 max-w-64 whitespace-normal wrap-anywhere text-slate-600">
                  {item ? (
                    <div className="space-y-1">
                      {item.errors.map((message, i) => (
                        <p key={i} className="text-red-600">
                          {message}
                        </p>
                      ))}
                      {item.warnings.map((message) => (
                        <p key={message} className="text-amber-600">
                          {message}
                        </p>
                      ))}
                      {!item.errors.length && !item.warnings.length && 'No issue found'}
                    </div>
                  ) : (
                    createdMessage
                  )}
                </TableCell>
              </TableRow>
            ))}
            {!reports.length && (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="p-10 text-center text-slate-600 whitespace-normal"
                >
                  No matching work orders.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        <TablePagination
          label="Import pages"
          limit={limit}
          page={page}
          pages={Math.max(1, Math.ceil(reports.length / limit))}
          disablePaging={false}
          onPage={setPage}
          onLimit={(v) => {
            setLimit(v);
            setPage(1);
          }}
        >
          <span role="status">
            {reports.length ? start + 1 : 0}–{Math.min(start + limit, reports.length)} of{' '}
            {reports.length} {reports.length === 1 ? 'work order' : 'work orders'} · {zone}
          </span>
        </TablePagination>
      </section>
    </>
  );
}
