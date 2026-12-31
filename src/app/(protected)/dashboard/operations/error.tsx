'use client';
import { Button } from '@/components/ui/button';
export default function DashboardError({ reset }: { reset: () => void }) {
  return (
    <div role="alert" className="space-y-4">
      <p>Could not load the dashboard.</p>
      <Button onClick={reset}>Retry</Button>
    </div>
  );
}
