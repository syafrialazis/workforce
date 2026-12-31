import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';
export function Button({
  className,
  variant,
  size,
  ...props
}: ComponentProps<'button'> & { variant?: 'ghost'; size?: 'icon' }) {
  return (
    <button
      data-slot="button"
      className={cn(
        'inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 disabled:pointer-events-none disabled:opacity-65',
        variant === 'ghost' &&
          'bg-transparent text-slate-600 shadow-none hover:bg-blue-50 hover:text-primary',
        size === 'icon' && 'size-9 p-0',
        className,
      )}
      {...props}
    />
  );
}
