'use client';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Columns3 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { TableHead } from '@/components/ui/table';
import { ArrowUp, ArrowDown, ArrowUpDown, ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectGroup,
  SelectLabel,
  SelectSeparator,
  SelectItem,
  SelectValue,
} from '@/components/ui/select';

export function SortableTableHead({
  label,
  active,
  ascending,
  change,
  className = '',
  children,
}: {
  label: string;
  active: boolean;
  ascending: boolean;
  change: (order: 'asc' | 'desc') => void;
  className?: string;
  children?: ReactNode;
}) {
  const Icon = !active ? ArrowUpDown : ascending ? ArrowUp : ArrowDown;
  return (
    <TableHead
      className={'h-11 px-4 text-xs text-slate-600 ' + className}
      aria-sort={active ? (ascending ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        className="inline-flex cursor-pointer items-center gap-2 align-middle font-semibold hover:text-primary focus-visible:outline-primary"
        onClick={() => change(active && ascending ? 'desc' : 'asc')}
      >
        {label}
        <Icon aria-hidden className={active ? 'size-4 text-primary' : 'size-3.5 text-slate-400'} />
      </button>
      {children}
    </TableHead>
  );
}

export function TableSearch({
  label,
  placeholder,
  value,
  maxLength,
  change,
}: {
  label: string;
  placeholder: string;
  value: string;
  maxLength?: number;
  change: (value: string) => void;
}) {
  return (
    <div className="relative w-full md:min-w-56 md:flex-1">
      <Search aria-hidden className="absolute top-3 left-3 size-4 text-slate-500" />
      <Input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        className="h-10 rounded-lg border-slate-200 pl-9 md:text-sm"
        value={value}
        maxLength={maxLength}
        onChange={(event) => change(event.target.value)}
      />
    </div>
  );
}
export function ClearFilters({ clear }: { clear: () => void }) {
  return (
    <button
      type="button"
      onClick={clear}
      className="cursor-pointer px-2 text-sm font-medium text-primary hover:underline"
    >
      Clear filters
    </button>
  );
}
export function Choice({
  label,
  value,
  options,
  groups,
  change,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  groups?: Record<string, Record<string, string>>;
  change: (key: string) => void;
}) {
  const items = (choices: Record<string, string>) =>
    Object.entries(choices).map(([key, title]) => (
      <SelectItem key={key} value={key}>
        {title}
      </SelectItem>
    ));
  return (
    <Select value={value} onValueChange={change}>
      <SelectTrigger
        aria-label={label}
        className="h-10 min-w-0 cursor-pointer border-slate-200 data-[size=default]:h-10"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items(options)}
        {groups &&
          Object.entries(groups).map(([name, choices]) => (
            <SelectGroup key={name}>
              <SelectSeparator />
              <SelectLabel>{name}</SelectLabel>
              {items(choices)}
            </SelectGroup>
          ))}
      </SelectContent>
    </Select>
  );
}

export function TablePagination({
  label,
  limitLabel = 'Rows per page',
  page,
  pages,
  limit,
  disablePaging,
  inert,
  onPage,
  onLimit,
  children,
}: {
  label: string;
  limitLabel?: string;
  page: number;
  pages: number;
  limit: number;
  disablePaging: boolean;
  inert?: boolean;
  onPage: (page: number) => void;
  onLimit: (limit: number) => void;
  children: ReactNode;
}) {
  return (
    <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
      {children}
      <nav inert={inert} aria-label={label} className="flex flex-wrap items-center gap-2">
        Rows
        <Choice
          label={limitLabel}
          value={String(limit)}
          options={{ 10: '10', 25: '25', 50: '50' }}
          change={(value) => onLimit(Number(value))}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Previous page"
          disabled={disablePaging || page <= 1}
          onClick={() => onPage(page - 1)}
        >
          <ChevronLeft className="size-4" />
        </Button>
        Page {page} of {pages}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Next page"
          disabled={disablePaging || page >= pages}
          onClick={() => onPage(page + 1)}
        >
          <ChevronRight className="size-4" />
        </Button>
      </nav>
    </footer>
  );
}

export function ColumnVisibility({
  columns,
  required,
  hidden,
  setHidden,
}: {
  columns: Record<string, string>;
  required: string;
  hidden: string[];
  setHidden: (fields: string[]) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          aria-label="Columns"
          className="h-10 rounded-lg border border-slate-200 px-3 text-sm font-medium"
        >
          <Columns3 className="size-4" />
          <span className="hidden sm:inline">Columns</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {Object.entries(columns)
          .filter(([key]) => key !== required)
          .map(([key, label]) => (
            <DropdownMenuCheckboxItem
              key={key}
              checked={!hidden.includes(key)}
              onSelect={(e) => e.preventDefault()}
              onCheckedChange={(show) =>
                setHidden(show ? hidden.filter((field) => field !== key) : [...hidden, key])
              }
            >
              {label}
            </DropdownMenuCheckboxItem>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
