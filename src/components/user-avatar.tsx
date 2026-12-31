import { cn } from '@/lib/utils';
export function UserAvatar({ name, className }: { name: string; className?: string }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toUpperCase();
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-10 shrink-0 place-items-center rounded-full bg-blue-100 text-sm font-semibold text-blue-800',
        className,
      )}
    >
      {initials}
    </span>
  );
}
