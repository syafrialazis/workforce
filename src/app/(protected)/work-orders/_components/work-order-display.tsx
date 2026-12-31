import { Badge } from '@/components/ui/badge';
import { amendmentLabels, type amendmentDetails } from '@/lib/work-orders/validation';
import type { z } from 'zod';
import type {
  WorkOrderExecutionStatus,
  WorkOrderPriority,
  WorkOrderStatus,
} from '@/generated/prisma/enums';

export const executionColors = {
  ASSIGNED: 'bg-blue-50 text-blue-700',
  EN_ROUTE: 'bg-cyan-50 text-cyan-700',
  IN_PROGRESS: 'bg-indigo-50 text-indigo-700',
  AWAITING_REVIEW: 'bg-amber-50 text-amber-800',
  UNDER_REVIEW: 'bg-purple-50 text-purple-700',
  REVISION_REQUESTED: 'bg-orange-50 text-orange-700',
  COMPLETED: 'bg-emerald-50 text-emerald-700',
};
export const executionStatuses = {
  ASSIGNED: 'Assigned',
  EN_ROUTE: 'En Route',
  IN_PROGRESS: 'In Progress',
  AWAITING_REVIEW: 'Awaiting Review',
  UNDER_REVIEW: 'Under Review',
  REVISION_REQUESTED: 'Revision Requested',
};

export function executionLabel(status: WorkOrderExecutionStatus | null) {
  if (status === 'COMPLETED') return 'Completed';
  return executionStatuses[status ?? 'ASSIGNED'];
}

export const priorities = { LOW: 'Low', NORMAL: 'Normal', HIGH: 'High', URGENT: 'Urgent' };

export function AmendmentChanges({ changes }: z.infer<typeof amendmentDetails>) {
  if (!changes.length) return <span>Change details unavailable.</span>;
  return changes.map(({ field, before, after }) => (
    <span key={field} className="mt-2 block whitespace-pre-wrap wrap-anywhere">
      <strong>{amendmentLabels[field]}</strong>
      <span className="block text-slate-600">From {before ?? '—'}</span>
      <span className="block text-slate-900">To {after ?? '—'}</span>
    </span>
  ));
}
export const statuses = { DRAFT: 'Draft', PUBLISHED: 'Published', CANCELLED: 'Cancelled' };

export function StatusBadge({
  status,
  className,
}: {
  status: WorkOrderStatus | 'CANCELLED';
  className?: string;
}) {
  if (status === 'CANCELLED')
    return <Badge className="bg-slate-100 text-slate-700">Cancelled</Badge>;
  return status === 'DRAFT' ? (
    <Badge className={className ?? 'bg-blue-50 text-primary'}>{statuses[status]}</Badge>
  ) : (
    <Badge variant="outline" className={className}>
      {statuses[status]}
    </Badge>
  );
}

export function VersionBadge({ version }: { version: string }) {
  return (
    <Badge variant="outline" className="ms-1">
      {version}
    </Badge>
  );
}

export function PriorityBadge({ priority }: { priority: WorkOrderPriority }) {
  const colors = {
    LOW: 'bg-slate-100 text-slate-600',
    NORMAL: 'bg-blue-50 text-primary',
    HIGH: 'bg-amber-50 text-amber-800',
    URGENT: 'bg-red-50 text-red-700',
  };
  return <Badge className={colors[priority]}>{priorities[priority]}</Badge>;
}

export { dueDateLabel } from '@/lib/date';

export function DetailRows({ rows }: { rows: string[][] }) {
  return (
    <dl className="divide-y">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4 py-4">
          <dt className="shrink-0 text-slate-500">{label}</dt>
          <dd className="min-w-0 text-right font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function WorkloadSummary({
  active,
  recommended,
  unit,
}: {
  active: number;
  recommended: number;
  unit: 'work order' | 'review';
}) {
  return (
    <p className="mt-2 text-sm text-slate-600" aria-live="polite">
      <span className="font-semibold text-primary">
        {active} active {unit}
        {active === 1 ? '' : 's'}
      </span>{' '}
      · Recommended workload: {recommended}
      {active > recommended && (
        <Badge className="ms-2 bg-blue-50 text-primary">Above recommendation</Badge>
      )}
    </p>
  );
}
