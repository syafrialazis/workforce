'use client';
import { Button } from '@/components/ui/button';
export default function WorkError({ retry }: { retry: () => void }) {
  return (
    <div
      role="alert"
      className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-xs"
    >
      <p>Unable to load work orders.</p>
      <Button onClick={() => retry()}>Try again</Button>
    </div>
  );
}
