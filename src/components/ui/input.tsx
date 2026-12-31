import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';
export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      data-slot="input"
      className={cn(
        'h-13 w-full rounded-xl border border-slate-300 bg-white px-4 text-base placeholder:text-slate-500 focus:border-primary focus:ring-3 focus:ring-blue-100 focus:outline-none',
        className,
      )}
      {...props}
    />
  );
}
