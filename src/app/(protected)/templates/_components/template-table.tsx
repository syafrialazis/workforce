'use client';
import { useState, useTransition } from 'react';
import Link from 'next/link';
import { TemplatePreview } from './template-preview';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';
import { ArrowUp, ArrowDown, LoaderCircle, Plus, Ellipsis, Eye, Pencil, Power } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  SortableTableHead,
  TableSearch,
  Choice,
  ClearFilters,
  TablePagination,
} from '@/components/ui/table-controls';
import { useTableSearch } from '@/hooks/use-table-search';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatDate } from '@/lib/date';
import { fetchTemplates, updateTemplate } from '../actions';
import { Confirm, type Confirmation } from './confirm';

const columns = { name: 'Template', status: 'Status', updatedAt: 'Updated' };
type Directory = Awaited<ReturnType<typeof fetchTemplates>>;
export function TemplateTable({ initial, zone }: { initial: Directory; zone: string }) {
  const [list, setList] = useState(initial);
  const [filters, setFilters] = useState({
    page: 1,
    limit: 10,
    status: 'all',
    search: '',
    sort: 'updatedAt',
    order: 'desc',
  });
  const ascending = filters.order === 'asc';
  const [question, ask] = useState<Confirmation | null>(null);
  const [saving, start] = useTransition();
  const [state, setState] = useState<'ready' | 'loading' | 'error'>('ready');
  const pending = saving || state === 'loading';
  const schedule = useTableSearch();
  const [preview, setPreview] = useState<{ id: string; version: number } | null>(null);
  const offset = (filters.page - 1) * filters.limit;
  function load(patch: Partial<typeof filters>) {
    const next = { ...filters, page: 1, ...patch };
    setFilters(next);
    setState('loading');
    schedule(patch.search !== undefined, async (current) => {
      try {
        const data = await fetchTemplates(next);
        if (!current()) return;
        setList(data);
        setState('ready');
      } catch {
        if (current()) setState('error');
      }
    });
  }
  function toggle(change: Directory['rows'][number]) {
    start(async () => {
      try {
        const result = await updateTemplate({
          id: change.id,
          revision: change.revision,
          action: change.isActive ? 'deactivate' : 'activate',
        });
        if (!result.ok) toast.error(result.message);
        else toast.success(change.isActive ? 'Template deactivated.' : 'Template reactivated.');
      } catch {
        toast.error('Unable to confirm the outcome. Reload before retrying.');
      }
      load({});
    });
  }
  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Work Order Templates</h1>
          <p className="mt-2 text-slate-600">Manage and review forms for work orders.</p>
        </div>
        <Link
          className="inline-flex w-fit h-10 items-center gap-2 rounded-lg bg-primary px-5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600"
          href="/templates/new"
        >
          <Plus size={16} />
          Create template
        </Link>
      </header>
      <section className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white text-sm shadow-xs">
        <div inert={saving} className="flex flex-wrap items-center gap-2 p-4">
          <TableSearch
            label="Search templates"
            placeholder="Search templates…"
            value={filters.search}
            maxLength={120}
            change={(search) => load({ search })}
          />
          <Choice
            label="Filter by status"
            value={filters.status}
            options={{
              all: 'All statuses',
              draft: 'Has draft',
              published: 'Published',
              inactive: 'Inactive',
            }}
            change={(status) => load({ status })}
          />
          <div className="flex items-center gap-1 md:hidden">
            <Choice
              label="Sort templates by"
              value={filters.sort}
              options={columns}
              change={(sort) => load({ sort, order: 'asc' })}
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
          {(filters.search || filters.status !== 'all') && (
            <ClearFilters clear={() => load({ search: '', status: 'all' })} />
          )}
        </div>

        <Table className="text-left" aria-label="Templates" aria-busy={pending}>
          <TableHeader className="bg-slate-50">
            <TableRow className="border-y border-slate-200 [&>th]:h-11 [&>th]:px-4 [&>th]:text-xs [&>th]:font-semibold [&>th]:text-slate-600">
              {(Object.keys(columns) as (keyof typeof columns)[]).map((key) => (
                <SortableTableHead
                  key={key}
                  label={columns[key]}
                  active={key === filters.sort}
                  ascending={ascending}
                  className={key === 'name' ? '' : 'hidden md:table-cell'}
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
              list.rows.map((row) => {
                const latest = row.versions[0];
                const name = latest?.name ?? row.draftName;
                const status = (
                  <div className="flex flex-wrap items-center gap-1 max-md:mt-1">
                    {!row.isActive && <Badge variant="secondary">Inactive</Badge>}
                    {latest && <Badge variant="outline">Published v{latest.version}</Badge>}
                    {row.draftName && (
                      <Badge className="bg-blue-50 text-primary">
                        {latest ? 'Draft changes' : 'Draft'}
                      </Badge>
                    )}
                  </div>
                );
                return (
                  <TableRow key={row.id} className="group border-slate-100 hover:bg-blue-50/50">
                    <TableCell className="max-w-48 px-4 py-3 whitespace-normal wrap-anywhere">
                      <Link
                        className="font-medium text-slate-900 hover:text-primary hover:underline"
                        href={'/templates/' + row.id}
                      >
                        {name}
                      </Link>
                      {latest && row.draftName && row.draftName !== name && (
                        <p className="text-slate-600">Draft · {row.draftName}</p>
                      )}
                      <div className="md:hidden">{status}</div>
                    </TableCell>
                    <TableCell className="hidden px-4 md:table-cell">{status}</TableCell>
                    <TableCell className="hidden px-4 text-slate-600 md:table-cell">
                      {formatDate(row.updatedAt, zone)}
                    </TableCell>
                    <TableCell className="sticky right-0 w-14 bg-white pr-4 group-hover:bg-blue-50">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            disabled={pending}
                            variant="ghost"
                            size="icon"
                            aria-label={'Actions for ' + name}
                          >
                            <Ellipsis className="size-5" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem asChild>
                            <Link href={'/templates/' + row.id}>
                              {row.isActive ? <Pencil /> : <Eye />}
                              {row.isActive ? 'Edit template' : 'View details'}
                            </Link>
                          </DropdownMenuItem>
                          {latest && (
                            <DropdownMenuItem onSelect={() => setPreview(latest)}>
                              <Eye />
                              Preview published v{latest.version}
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem
                            className={row.isActive ? 'text-red-700 focus:text-red-800' : ''}
                            onSelect={() =>
                              ask({
                                label: row.isActive ? 'Deactivate template' : 'Reactivate template',
                                message: row.isActive
                                  ? 'Editing and publishing will stop for “' +
                                    name +
                                    '”. All drafts and versions will be preserved.'
                                  : 'Allow editing and publishing for “' + name + '” again.',
                                run: () => toggle(row),
                              })
                            }
                          >
                            <Power />
                            {row.isActive ? 'Deactivate' : 'Reactivate'}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                );
              })}
            {state === 'error' && (
              <TableRow>
                <TableCell colSpan={4} role="alert" className="p-8 text-center whitespace-normal">
                  Could not load templates.{' '}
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
                  colSpan={4}
                  className="p-10 text-center text-slate-600 whitespace-normal"
                >
                  {filters.search || filters.status !== 'all'
                    ? 'No matching templates. Try another search or clear the filters.'
                    : 'No templates yet. Create a template to get started.'}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        <TablePagination
          label="Template pagination"
          page={filters.page}
          pages={Math.max(1, Math.ceil(list.total / filters.limit))}
          limit={filters.limit}
          disablePaging={pending || state === 'error'}
          inert={saving}
          onPage={(page) => load({ page })}
          onLimit={(limit) => load({ limit })}
        >
          <span aria-live="polite">
            {pending ? (
              <span className="flex gap-2">
                <LoaderCircle aria-hidden className="size-4 animate-spin" />
                Loading templates…
              </span>
            ) : (
              state === 'ready' && (
                <>
                  {list.total ? offset + 1 : 0}–{offset + list.rows.length} of {list.total}{' '}
                  templates · {zone}
                </>
              )
            )}
          </span>
        </TablePagination>
      </section>
      {preview && <TemplatePreview source={preview} close={() => setPreview(null)} />}
      <Confirm value={question} close={() => ask(null)} />
    </div>
  );
}
