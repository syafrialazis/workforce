'use client';
import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Input } from '@/components/ui/input';

function href(month: string) {
  return '/dashboard/operations?month=' + month;
}
export function MonthSelector({
  month,
  current,
  previous,
  next,
}: {
  month: string;
  current: string;
  previous: string | null;
  next: string | null;
}) {
  const router = useRouter();
  const arrow = 'rounded-lg p-2 text-primary hover:bg-blue-50 focus-visible:ring-2';
  return (
    <div className="flex flex-wrap items-center gap-2">
      {previous && (
        <Link className={arrow} scroll={false} href={href(previous)} aria-label="Previous month">
          <ChevronLeft size={18} />
        </Link>
      )}
      <Input
        aria-label="Performance month"
        type="month"
        className="w-44 min-w-0 max-w-full bg-white"
        key={month}
        defaultValue={month}
        min="0001-01"
        max={current}
        onChange={(event) => {
          const { value, validity } = event.currentTarget;
          if (value && validity.valid)
            router.push(href(encodeURIComponent(value)), { scroll: false });
        }}
        onBlur={(event) => {
          if (!event.target.value || !event.target.validity.valid) event.target.value = month;
        }}
      />
      {next ? (
        <Link className={arrow} scroll={false} href={href(next)} aria-label="Next month">
          <ChevronRight size={18} />
        </Link>
      ) : (
        <button disabled aria-label="Next month" className="p-2 text-slate-400">
          <ChevronRight size={18} />
        </button>
      )}
      {month !== current && (
        <Link
          className="rounded text-sm font-medium text-primary hover:underline focus-visible:ring-2"
          scroll={false}
          href={href(current)}
        >
          This month
        </Link>
      )}
    </div>
  );
}
