'use client';
import { ImportSheet } from './import-sheet';
import { ExportDialog } from './export-dialog';
import type { MapConfig } from '@/lib/maps/config';
import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Ellipsis,
  Eye,
  FileText,
  LoaderCircle,
  Pencil,
  Plus,
  Send,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { z } from 'zod';
import { Badge } from '@/components/ui/badge';
import type { listSchema } from '@/lib/work-orders/validation';
import { Input } from '@/components/ui/input';
import { calendarDate, formatDate } from '@/lib/date';
import { useTableSearch } from '@/hooks/use-table-search';
import { Button } from '@/components/ui/button';
import {
  SortableTableHead,
  TableSearch,
  Choice,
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
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { TemplatePreview } from '../../templates/_components/template-preview';
import { fetchWorkOrders, publishSelectedWorkOrders } from '../actions';
import { Checkbox } from '@/components/ui/checkbox';
import { Confirm } from '../../templates/_components/confirm';
import { toast } from 'sonner';
import { WorkOrderDetailsSheet } from './work-order-details-sheet';
import { WorkOrderSheet } from './work-order-sheet';
import { WorkOrderConfirmation, type Decision } from './work-order-confirmation';
import {
  priorities,
  statuses,
  executionColors,
  executionStatuses,
  executionLabel,
  PriorityBadge,
  StatusBadge,
  dueDateLabel,
  VersionBadge,
} from './work-order-display';

type Filters = z.infer<typeof listSchema>;
type Directory = Awaited<ReturnType<typeof fetchWorkOrders>>;
import { adminUrl } from '@/lib/work-orders/admin-directory';
import { operationalLabels } from '@/lib/work-orders/validation';
const columns = {
  referenceNumber: 'Work order',
  assignee: 'Assignee',
  template: 'Template',
  priority: 'Priority',
  status: 'Status',
  dueDate: 'Due date',
  createdAt: 'Created',
};
const visibility = {
  referenceNumber: '',
  assignee: 'hidden md:table-cell',
  template: 'hidden lg:table-cell',
  priority: 'hidden md:table-cell',
  status: 'hidden md:table-cell',
  dueDate: 'hidden lg:table-cell',
  createdAt: 'hidden xl:table-cell',
};

function OrderStatus({ row }: { row: Directory['rows'][number] }) {
  return (
    <>
      <StatusBadge
        status={row.cancelledAt ? 'CANCELLED' : row.status}
        className={
          row.status === 'DRAFT' ? 'bg-slate-100 text-slate-600' : 'bg-white text-slate-700'
        }
      />
      {!row.cancelledAt &&
        row.status === 'PUBLISHED' &&
        (row.assignedName !== null || row.executionStatus) && (
          <Badge className={executionColors[row.executionStatus ?? 'ASSIGNED']}>
            {executionLabel(row.executionStatus)}
          </Badge>
        )}
    </>
  );
}

export function WorkOrderTable({
  initialOrder,
  initial,
  filters: defaults,
  mapConfig,
  zone,
}: {
  initial: Directory;
  initialOrder?: string;
  filters: Filters;
  mapConfig?: MapConfig | null;
  zone: string;
}) {
  const [list, setList] = useState(initial);
  const [filters, setFilters] = useState(defaults);
  const [state, setState] = useState<'ready' | 'loading' | 'error'>('ready');
  const [details, setDetails] = useState<string | null>(initialOrder ?? null);
  const [editor, setEditor] = useState<{
    id: string | null;
    review?: boolean;
    amend?: boolean;
  } | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const restoreFocus = () => trigger.current?.focus();
  const [preview, setPreview] = useState<{ id: string; version: number } | null>(null);
  const schedule = useTableSearch();
  const [selected, setSelected] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const busy = useRef(false);
  const eligible = list.rows.filter((row) => row.canPublish);
  const selection = eligible.filter((row) => selected.includes(row.id));
  async function publish() {
    if (busy.current || !selection.length) return;
    busy.current = true;
    setPublishing(true);
    setFeedback('');
    try {
      const result = await publishSelectedWorkOrders({
        orders: selection.map(({ id, revision }) => ({ id, revision })),
      });
      if (result.ok) {
        toast.success(
          result.count +
            (result.count === 1 ? ' work order published.' : ' work orders published.'),
        );
        load({ page: list.page });
      } else {
        const errors =
          'issues' in result
            ? result.issues.map(
                (issue) =>
                  selection.find((r) => r.id === issue.id)?.referenceNumber + ' — ' + issue.message,
              )
            : [];
        if (errors.length) load({ page: list.page });
        setFeedback([result.message, ...errors].join('\n'));
      }
    } catch {
      load({ page: list.page });
      setFeedback(
        'Publication status could not be confirmed. Please refresh the directory before retrying.',
      );
    } finally {
      busy.current = false;
      setPublishing(false);
    }
  }
  const pending = state === 'loading';
  const filtered = !!filters.search || filters.status !== 'all' || filters.priority !== 'all';
  const offset = (list.page - 1) * filters.limit;
  function load(change: Partial<Filters>) {
    setSelected([]);
    setFeedback('');
    setAsking(false);
    const next = { ...filters, page: 1, ...change };
    if (next.status !== 'UNCLAIMED' && next.sort === 'availableSince') {
      next.sort = 'createdAt';
      next.order = 'desc';
    }
    if (next.status !== 'COMPLETED') delete next.completedMonth;
    setFilters(next);
    setState('loading');
    schedule(change.search !== undefined, async (current) => {
      try {
        const data = await fetchWorkOrders(next);
        if (!current()) return;
        setFilters({ ...next, page: data.page });
        window.history.replaceState(null, '', adminUrl({ ...next, page: data.page }));
        setList(data);
        setState('ready');
      } catch {
        if (current()) setState('error');
      }
    });
  }
  const ascending = filters.order === 'asc';
  return (
    <div className="space-y-6">
      <header
        inert={publishing}
        className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between"
      >
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Work Orders</h1>
          <p className="mt-2 text-slate-600">Create, publish and manage work orders.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ImportSheet zone={zone} refresh={() => load({ page: 1 })} />
          <ExportDialog filters={filters} count={list.total} disabled={state !== 'ready'} />
          <Button
            className="h-10 w-fit shrink-0 rounded-lg text-sm"
            onClick={(event) => {
              trigger.current = event.currentTarget;
              setEditor({ id: null });
            }}
          >
            <Plus aria-hidden className="size-4" />
            Create work order
          </Button>
        </div>
      </header>
      {publishing && (
        <p role="status" className="flex items-center gap-2 text-sm text-primary">
          <LoaderCircle className="size-4 animate-spin" />
          Publishing…
        </p>
      )}
      {feedback && (
        <div
          role="alert"
          className="max-h-52 overflow-auto rounded-xl bg-red-50 p-4 text-sm whitespace-pre-line text-red-800"
        >
          {feedback}
          <Button variant="ghost" className="ml-2" onClick={() => load({ page: list.page })}>
            Refresh directory
          </Button>
        </div>
      )}
      <section
        inert={publishing}
        aria-label="Work order directory"
        className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white text-sm shadow-xs"
      >
        <div className="flex flex-wrap items-center gap-2 p-4">
          <TableSearch
            label="Search work orders"
            placeholder="Search work orders…"
            maxLength={120}
            value={filters.search}
            change={(search) => load({ search })}
          />
          <Choice
            label="Filter by status"
            options={{ all: 'All statuses' }}
            groups={{
              Operational: operationalLabels,
              'Publication status': statuses,
              'Execution status': {
                UNASSIGNED: 'Unassigned',
                ...executionStatuses,
                COMPLETED: executionLabel('COMPLETED'),
              },
            }}
            value={filters.status}
            change={(status) => load({ status: status as Filters['status'] })}
          />
          {filters.status === 'COMPLETED' && (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              Completed
              <Input
                type="month"
                className="w-44 bg-white"
                min="0001-01"
                max={calendarDate(new Date(), zone).slice(0, 7)}
                value={filters.completedMonth ?? ''}
                onChange={(event) => {
                  if (event.target.validity.valid)
                    load({ completedMonth: event.target.value || undefined });
                }}
              />
            </label>
          )}
          <Choice
            label="Filter by priority"
            options={{ all: 'All priorities', ...priorities }}
            value={filters.priority}
            change={(priority) => load({ priority: priority as Filters['priority'] })}
          />
          {filtered && (
            <ClearFilters
              clear={() =>
                load({
                  search: '',
                  priority: 'all',
                  status: 'all',
                  sort: 'createdAt',
                  order: 'desc',
                })
              }
            />
          )}
          <div
            className={
              filters.status === 'UNCLAIMED'
                ? 'flex items-center gap-1'
                : 'flex items-center gap-1 xl:hidden'
            }
          >
            <Choice
              label="Sort work orders by"
              options={
                filters.status === 'UNCLAIMED'
                  ? { ...columns, availableSince: 'Waiting since' }
                  : columns
              }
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
        {selection.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-blue-100 bg-blue-50 px-4 py-2">
            <span role="status" className="mr-auto font-semibold text-blue-900">
              {selection.length} selected
            </span>
            <Button
              variant="ghost"
              className="h-10 rounded-lg text-sm"
              onClick={() => setSelected([])}
            >
              Clear selection
            </Button>
            <Button className="h-10 rounded-lg text-sm" onClick={() => setAsking(true)}>
              Publish selected
            </Button>
          </div>
        )}
        <Table aria-label="Work orders" aria-busy={pending || publishing} className="text-left">
          <TableHeader className="bg-slate-50">
            <TableRow className="border-y border-slate-200 [&>th]:h-11 [&>th]:px-4 [&>th]:text-xs [&>th]:font-semibold [&>th]:text-slate-600">
              <TableHead className="w-12">
                <Checkbox
                  aria-label="Select all eligible work orders on this page"
                  disabled={state !== 'ready' || !eligible.length}
                  checked={
                    !selection.length
                      ? false
                      : selection.length === eligible.length
                        ? true
                        : 'indeterminate'
                  }
                  onCheckedChange={(checked) =>
                    setSelected(checked ? eligible.map((r) => r.id) : [])
                  }
                />
              </TableHead>
              {(Object.keys(columns) as (keyof typeof columns)[]).map((key) => (
                <SortableTableHead
                  key={key}
                  label={columns[key]}
                  active={key === filters.sort}
                  ascending={ascending}
                  className={visibility[key]}
                  change={(order) => load({ sort: key, order })}
                />
              ))}
              <TableHead className="sticky right-0 bg-slate-50">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {state !== 'error' &&
              list.rows.map((row) => (
                <TableRow key={row.id} className="group border-slate-100 hover:bg-blue-50/50">
                  <TableCell className="w-12 px-4">
                    <Checkbox
                      aria-label={'Select ' + row.referenceNumber}
                      disabled={pending || !row.canPublish}
                      checked={selected.includes(row.id)}
                      onCheckedChange={(checked) =>
                        setSelected((ids) =>
                          checked ? [...ids, row.id] : ids.filter((id) => id !== row.id),
                        )
                      }
                    />
                  </TableCell>
                  <TableCell className="max-w-52 px-4 py-3 whitespace-normal wrap-anywhere">
                    <button
                      disabled={pending}
                      className="cursor-pointer text-left font-medium text-slate-900 hover:text-primary hover:underline"
                      onClick={(event) => {
                        trigger.current = event.currentTarget;
                        setDetails(row.id);
                      }}
                    >
                      {row.title}
                    </button>
                    <p className="text-slate-600">{row.referenceNumber}</p>
                    {row.availableSince !== undefined && (
                      <p className="text-sm text-slate-600">
                        Waiting since{' '}
                        {row.availableSince
                          ? formatDate(new Date(row.availableSince), zone)
                          : 'unknown'}
                      </p>
                    )}
                    {row.status === 'DRAFT' && !row.cancelledAt && !row.canPublish && (
                      <p className="mt-1 text-xs text-amber-800">
                        Please review the work order before publishing.
                      </p>
                    )}
                    <p className="mt-1 text-sm text-primary md:hidden">
                      {row.assignedName === null ? 'Unassigned' : 'Assigned to ' + row.assignedName}
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1 md:hidden">
                      <PriorityBadge priority={row.priority} />
                      <OrderStatus row={row} />
                    </div>
                  </TableCell>
                  <TableCell className="hidden max-w-44 px-4 whitespace-normal wrap-anywhere md:table-cell">
                    {row.assignedName ?? 'Unassigned'}
                  </TableCell>
                  <TableCell className="hidden max-w-44 px-4 whitespace-normal wrap-anywhere lg:table-cell">
                    {row.templateName}
                    <VersionBadge version={'v' + row.version} />
                  </TableCell>
                  <TableCell className="hidden px-4 md:table-cell">
                    <PriorityBadge priority={row.priority} />
                  </TableCell>
                  <TableCell className="hidden px-4 md:table-cell">
                    <div className="flex flex-col items-start gap-1">
                      <OrderStatus row={row} />
                    </div>
                  </TableCell>
                  <TableCell className="hidden px-4 text-slate-600 lg:table-cell">
                    {dueDateLabel(row.dueDate)}
                  </TableCell>
                  <TableCell className="hidden px-4 text-slate-600 xl:table-cell">
                    {formatDate(row.createdAt, zone)}
                  </TableCell>
                  <TableCell className="sticky right-0 w-14 bg-white pr-4 group-hover:bg-blue-50">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={pending}
                          aria-label={'Actions for ' + row.referenceNumber}
                          onPointerDown={(event) => {
                            trigger.current = event.currentTarget;
                          }}
                          onFocus={(event) => {
                            trigger.current = event.currentTarget;
                          }}
                        >
                          <Ellipsis className="size-5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setDetails(row.id)}>
                          <FileText />
                          View details
                        </DropdownMenuItem>
                        {row.status === 'DRAFT' && (
                          <DropdownMenuItem onSelect={() => setEditor({ id: row.id })}>
                            <Pencil />
                            Edit work order
                          </DropdownMenuItem>
                        )}
                        {row.status === 'PUBLISHED' &&
                          !row.cancelledAt &&
                          row.executionStatus !== 'COMPLETED' && (
                            <DropdownMenuItem
                              onSelect={() => setEditor({ id: row.id, amend: true })}
                            >
                              <Pencil />
                              Amend work order
                            </DropdownMenuItem>
                          )}
                        <DropdownMenuItem
                          onSelect={() =>
                            setPreview({ id: row.templateVersionId, version: row.version })
                          }
                        >
                          <Eye />
                          Preview template v{row.version}
                        </DropdownMenuItem>
                        {row.status === 'DRAFT' ? (
                          <>
                            <DropdownMenuItem
                              onSelect={() => setEditor({ id: row.id, review: true })}
                            >
                              <Send />
                              Review and publish
                            </DropdownMenuItem>
                            {row.firstPublishedAt === null && (
                              <DropdownMenuItem
                                className="text-red-700 focus:text-red-800"
                                onSelect={() => setDecision({ action: 'delete', order: row })}
                              >
                                <Trash2 />
                                Delete draft
                              </DropdownMenuItem>
                            )}
                          </>
                        ) : !row.cancelledAt &&
                          row.assignedName === null &&
                          !row.previouslyAssigned ? (
                          <DropdownMenuItem
                            onSelect={() => setDecision({ action: 'unpublish', order: row })}
                          >
                            <Undo2 />
                            Unpublish
                          </DropdownMenuItem>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            {state === 'error' && (
              <TableRow>
                <TableCell colSpan={9} role="alert" className="p-8 text-center whitespace-normal">
                  Unable to load work orders.{' '}
                  <button
                    className="text-primary underline"
                    onClick={() => load({ page: filters.page })}
                  >
                    Retry
                  </button>
                </TableCell>
              </TableRow>
            )}
            {state === 'ready' && !list.rows.length && (
              <TableRow>
                <TableCell
                  colSpan={9}
                  className="p-10 text-center text-slate-600 whitespace-normal"
                >
                  {filtered
                    ? 'No work orders match your search or filters.'
                    : 'No work orders have been created.'}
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
            {pending ? (
              <span className="flex gap-2">
                <LoaderCircle aria-hidden className="size-4 animate-spin" />
                Loading work orders…
              </span>
            ) : (
              state === 'ready' && (
                <>
                  {list.total ? offset + 1 : 0}–{offset + list.rows.length} of {list.total}{' '}
                  {list.total === 1 ? 'work order' : 'work orders'} · {zone}
                </>
              )
            )}
          </span>
        </TablePagination>
      </section>
      <Confirm
        close={() => setAsking(false)}
        value={
          asking
            ? {
                label:
                  'Publish ' +
                  selection.length +
                  (selection.length === 1 ? ' work order' : ' work orders'),
                message: 'Selected work orders will be published immediately.',
                run: publish,
              }
            : null
        }
      />
      {editor && (
        <WorkOrderSheet
          id={editor.id}
          review={editor.review}
          amend={editor.amend}
          zone={zone}
          mapConfig={mapConfig}
          close={() => setEditor(null)}
          restoreFocus={restoreFocus}
          refresh={() => load({ page: editor.id ? list.page : 1 })}
        />
      )}
      {details && (
        <WorkOrderDetailsSheet
          id={details}
          refresh={() => load({ page: list.page })}
          cancel={(order, button) =>
            setDecision({
              action: 'cancel',
              order,
              button,
              pendingIds: order.assignments.flatMap((a) => a.requests.map((r) => r.id)),
              owners: order.assignments
                .filter((a) => !a.endedAt)
                .map((a) => (a.role === 'WORKER' ? 'Worker' : 'Reviewer') + ' - ' + a.user.name),
            })
          }
          unpublish={(order, button) => setDecision({ action: 'unpublish', order, button })}
          zone={zone}
          mapConfig={mapConfig}
          close={() => setDetails(null)}
          restoreFocus={restoreFocus}
        />
      )}
      {preview && (
        <TemplatePreview
          source={preview}
          close={() => setPreview(null)}
          restoreFocus={restoreFocus}
        />
      )}
      {decision && (
        <WorkOrderConfirmation
          decision={decision}
          restoreFocus={restoreFocus}
          close={() => setDecision(null)}
          complete={() => {
            setDecision(null);
            setDetails(null);
            load({ page: list.page });
          }}
        />
      )}
    </div>
  );
}
