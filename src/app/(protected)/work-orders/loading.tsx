import { Skeleton } from '@/components/ui/skeleton';

export default function LoadingWorkOrders() {
  return (
    <div role="status" className="space-y-6">
      <span className="sr-only">Loading work orders…</span>
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-96 w-full" />
    </div>
  );
}
