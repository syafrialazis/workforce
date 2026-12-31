import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';
export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      className={cn(
        'min-h-24 w-full rounded-xl border border-slate-300 bg-white px-4 py-3 placeholder:text-slate-500 focus:border-primary focus:ring-3 focus:ring-blue-100 focus:outline-none',
        className,
      )}
      {...props}
    />
  );
}
