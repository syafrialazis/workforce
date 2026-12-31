import { Skeleton } from '@/components/ui/skeleton';
export default function LoadingUsers() {
  return (
    <div role="status" className="space-y-6">
      <span className="sr-only">Loading accounts…</span>
      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {[1, 2, 3, 4].map((n) => (
          <Skeleton key={n} className="h-28" />
        ))}
      </div>
      <Skeleton className="h-96 w-full" />
    </div>
  );
}
