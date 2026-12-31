'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { EditUserSheet, type EditTarget } from './edit-user-sheet';
import { DeactivationDialog } from './deactivation-dialog';
import { Pencil, UserCheck, UserX } from 'lucide-react';
import { IssuancePanel, type Target } from './issuance-panel';
import { ArrowUpDown, Ellipsis, Eye, LoaderCircle, UserPlus, KeyRound } from 'lucide-react';
import { UserAvatar } from '@/components/user-avatar';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableHeader,
  TableRow,
  TableBody,
  TableCell,
  TableHead,
} from '@/components/ui/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { columns, listUrl, roleLabels, workloadLabels, type Filters } from '@/lib/users/validation';
import type { UserList } from '@/lib/users/queries';
import { formatDate } from '@/lib/date';
import { TablePagination } from '@/components/ui/table-controls';
import { SortableTableHead } from '@/components/ui/table-controls';
import { useTableSearch } from '@/hooks/use-table-search';
import { UserToolbar } from './user-toolbar';
import { ImportSheet } from './import-sheet';
import { UserDetailsSheet } from './user-details-sheet';
import { fetchUsers } from '../actions';

export function UserTable({
  smtp,
  domain,
  children,
  initial,
  filters: initialFilters,
  zone,
}: {
  domain: string;
  smtp: 'ready' | 'disabled' | 'invalid';
  children: React.ReactNode;
  initial: UserList;
  filters: Filters;
  zone: string;
}) {
  const [filters, setFilters] = useState(initialFilters);
  const [data, setData] = useState(initial);
  const [hidden, setHidden] = useState<string[]>([]);
  const [deactivating, setDeactivating] = useState<Target>();
  const [editing, setEditing] = useState<EditTarget>();
  const [selected, setSelected] = useState('');
  const router = useRouter();
  const [issuance, setIssuance] = useState<
    'create' | (Target & { operation?: 'activate' | 'reset' })
  >();
  const [state, setState] = useState<'ready' | 'loading' | 'error'>('ready');
  const schedule = useTableSearch();
  const trigger = useRef<HTMLButtonElement | null>(null);
  function change(patch: Partial<Filters>) {
    const next = { ...filters, page: 1, ...patch };
    setFilters(next);
    setState('loading');
    schedule(patch.search !== undefined, async (current) => {
      try {
        const result = await fetchUsers(next);
        if (!current()) return;
        const resolved = { ...next, page: result.page };
        setData(result);
        setFilters(resolved);
        setState('ready');
        window.history.replaceState(null, '', listUrl(resolved));
      } catch {
        if (current()) setState('error');
      }
    });
  }
  function refreshDirectory() {
    change({ page: filters.page });
    router.refresh();
  }
  function clear() {
    change({ role: 'all', status: 'all', search: '' });
  }
  const keys = (Object.keys(columns) as Filters['sort'][]).filter((key) => !hidden.includes(key));
  const pending = state === 'loading';
  const start = (data.page - 1) * filters.limit;
  return (
    <>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">User Management</h1>
          <p className="mt-2 text-slate-600">Manage user accounts, permissions, and access.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ImportSheet
            zone={zone}
            domain={domain}
            emailReady={smtp === 'ready'}
            refresh={refreshDirectory}
          />
          <Button
            className="h-10 shrink-0 rounded-lg text-sm"
            onClick={(e) => {
              trigger.current = e.currentTarget;
              setIssuance('create');
            }}
          >
            <UserPlus className="size-4" aria-hidden />
            Create user
          </Button>
        </div>
      </div>
      {children}
      <section
        aria-label="User directory"
        className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white text-sm shadow-xs"
      >
        <UserToolbar {...{ filters, change, hidden, setHidden, clear }} />
        <Table aria-label="User accounts" aria-busy={pending} className="text-left">
          <TableHeader className="bg-slate-50">
            <TableRow className="border-y border-slate-200">
              {keys.map((key) => (
                <SortableTableHead
                  key={key}
                  label={columns[key]}
                  active={key === filters.sort}
                  ascending={filters.order === 'asc'}
                  className={key === 'email' ? 'hidden md:table-cell' : ''}
                  change={(order) => change({ sort: key, order })}
                >
                  {key === 'name' && !hidden.includes('email') && (
                    <button
                      className="ml-3 inline-flex items-center gap-1 md:hidden"
                      onClick={() =>
                        change({
                          sort: 'email',
                          order:
                            filters.sort === 'email' && filters.order === 'asc' ? 'desc' : 'asc',
                        })
                      }
                    >
                      Email{' '}
                      {filters.sort === 'email' ? (
                        filters.order === 'asc' ? (
                          '↑'
                        ) : (
                          '↓'
                        )
                      ) : (
                        <ArrowUpDown aria-hidden className="size-3" />
                      )}
                    </button>
                  )}
                </SortableTableHead>
              ))}
              <TableHead className="sticky right-0 bg-slate-50">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {state !== 'error' &&
              data.rows.map((user) => (
                <TableRow key={user.id} className="group border-slate-100 hover:bg-blue-50/50">
                  <TableCell className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <UserAvatar name={user.name} className="size-9 text-xs" />
                      <button
                        className="max-w-40 cursor-pointer text-left font-medium text-slate-900 hover:text-primary hover:underline md:max-w-44"
                        onClick={(e) => {
                          trigger.current = e.currentTarget;
                          setSelected(user.id);
                        }}
                      >
                        <span className="block truncate">{user.name}</span>
                        {user.role !== 'ADMIN' && (
                          <span className="block text-xs font-normal text-slate-600">
                            {workloadLabels[user.role]}: {data.workload[user.id] ?? 0}
                          </span>
                        )}
                        {!hidden.includes('email') && (
                          <span className="block truncate text-xs font-normal text-slate-600 md:hidden">
                            {user.email}
                          </span>
                        )}
                      </button>
                    </div>
                  </TableCell>
                  {!hidden.includes('email') && (
                    <TableCell
                      className="hidden max-w-64 truncate px-4 text-slate-600 md:table-cell"
                      title={user.email}
                    >
                      {user.email}
                    </TableCell>
                  )}
                  {!hidden.includes('role') && (
                    <TableCell className="px-4">{roleLabels[user.role]}</TableCell>
                  )}
                  {!hidden.includes('isActive') && (
                    <TableCell className="px-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          className={
                            user.isActive
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-slate-100 text-slate-600'
                          }
                        >
                          <span
                            className={
                              'size-1.5 rounded-full me-1 ' +
                              (user.isActive ? 'bg-emerald-600' : 'bg-slate-400')
                            }
                          />
                          {user.isActive ? 'Active' : 'Inactive'}
                        </Badge>
                        {data.setup[user.id] && (
                          <Badge
                            className={
                              data.setup[user.id]?.endsWith('expired')
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-blue-50 text-blue-800'
                            }
                          >
                            <span
                              className={
                                'size-1.5 rounded-full me-1 ' +
                                (data.setup[user.id]?.endsWith('expired')
                                  ? 'bg-amber-600'
                                  : 'bg-blue-600')
                              }
                            />
                            {data.setup[user.id]}
                          </Badge>
                        )}
                        {user.role !== 'ADMIN' &&
                          (data.workload[user.id] ?? 0) >
                            (user.role === 'WORKER'
                              ? data.recommended
                              : data.reviewRecommended!) && (
                            <Badge className="bg-red-50 text-red-800">
                              <span className="me-1 size-1.5 rounded-full bg-red-500" />
                              High Workload
                            </Badge>
                          )}
                      </div>
                    </TableCell>
                  )}
                  {!hidden.includes('lastLoginAt') && (
                    <TableCell className="px-4 text-slate-600">
                      {user.lastLoginAt ? formatDate(user.lastLoginAt, zone) : 'No login recorded'}
                    </TableCell>
                  )}
                  <TableCell className="sticky right-0 w-14 bg-white pr-4 group-hover:bg-blue-50">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={'Actions for ' + user.name}
                          onFocus={(e) => {
                            trigger.current = e.currentTarget;
                          }}
                        >
                          <Ellipsis className="size-5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setSelected(user.id)}>
                          <Eye />
                          View details
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() =>
                            setEditing({
                              ...user,
                              self: user.id === data.actorId,
                              revision: data.revisions[user.id]!,
                            })
                          }
                        >
                          <Pencil />
                          {user.id === data.actorId ? 'Edit display name' : 'Edit user'}
                        </DropdownMenuItem>
                        {user.id !== data.actorId && user.isActive && !data.eligible[user.id] && (
                          <DropdownMenuItem
                            onSelect={() =>
                              setIssuance({
                                ...user,
                                revision: data.revisions[user.id]!,
                                operation: 'reset',
                              })
                            }
                          >
                            <KeyRound />
                            Reset password
                          </DropdownMenuItem>
                        )}
                        {user.id !== data.actorId &&
                          (user.isActive ? (
                            <DropdownMenuItem
                              className="text-red-700 focus:text-red-800"
                              onSelect={() =>
                                setDeactivating({ ...user, revision: data.revisions[user.id]! })
                              }
                            >
                              <UserX />
                              Deactivate account
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem
                              onSelect={() =>
                                setIssuance({
                                  ...user,
                                  revision: data.revisions[user.id]!,
                                  operation: 'activate',
                                })
                              }
                            >
                              <UserCheck />
                              Activate account
                            </DropdownMenuItem>
                          ))}
                        {data.eligible[user.id] && (
                          <DropdownMenuItem
                            onSelect={() =>
                              setIssuance({ ...user, revision: data.eligible[user.id]! })
                            }
                          >
                            <KeyRound /> Replace setup credentials
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
        {state === 'error' ? (
          <p role="alert" className="p-8 text-center">
            Could not load accounts.{' '}
            <button
              className="text-primary underline"
              onClick={() => change({ page: filters.page })}
            >
              Retry
            </button>
          </p>
        ) : (
          !data.total &&
          !pending && (
            <p className="p-10 text-center text-slate-600">
              No matching users. Try another search or clear the filters.
            </p>
          )
        )}
        <TablePagination
          label="User pagination"
          page={data.page}
          pages={data.pages}
          limit={filters.limit}
          disablePaging={pending}
          onPage={(page) => change({ page })}
          onLimit={(limit) => change({ limit })}
        >
          <div aria-live="polite">
            {pending ? (
              <span className="flex gap-2">
                <LoaderCircle className="size-4 animate-spin" />
                Loading users…
              </span>
            ) : (
              state === 'ready' && (
                <span>
                  {data.total ? start + 1 : 0}–{start + data.rows.length} of {data.total} users ·{' '}
                  {zone}
                </span>
              )
            )}
          </div>
        </TablePagination>
        {selected && (
          <UserDetailsSheet
            id={selected}
            zone={zone}
            close={() => {
              setSelected('');
              trigger.current?.focus();
            }}
          />
        )}
      </section>
      {deactivating && (
        <DeactivationDialog
          account={deactivating}
          close={() => {
            setDeactivating(undefined);
            trigger.current?.focus();
          }}
          refresh={refreshDirectory}
        />
      )}
      {editing && (
        <EditUserSheet
          target={editing}
          domain={domain}
          close={() => {
            setEditing(undefined);
            trigger.current?.focus();
          }}
          refresh={refreshDirectory}
        />
      )}
      {issuance && (
        <IssuancePanel
          smtp={smtp}
          target={issuance === 'create' ? null : issuance}
          domain={domain}
          zone={zone}
          close={() => {
            setIssuance(undefined);
            trigger.current?.focus();
          }}
          refresh={refreshDirectory}
        />
      )}
    </>
  );
}
