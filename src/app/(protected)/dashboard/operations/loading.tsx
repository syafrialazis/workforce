import { Skeleton } from '@/components/ui/skeleton';
export default function Loading() {
  return (
    <div role="status" className="space-y-6">
      <span className="sr-only">Loading dashboard</span>
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-32" />
      <Skeleton className="h-80" />
    </div>
  );
}
