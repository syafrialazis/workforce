import { useEffect, useState, type ComponentProps } from 'react';
import { Button } from '@/components/ui/button';
import { TablePagination } from '@/components/ui/table-controls';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { roleLabels } from '@/lib/users/validation';
import {
  dueDateLabel,
  executionLabel,
  PriorityBadge,
} from '../../work-orders/_components/work-order-display';
import { fetchOutstandingAssignments } from '../actions';
import { AccountConfirmation } from './account-confirmation';

type Summary = Awaited<ReturnType<typeof fetchOutstandingAssignments>>;

export function AssignmentConfirmation({
  userId,
  submit,
  ...props
}: Omit<ComponentProps<typeof AccountConfirmation>, 'submit'> & {
  userId?: string;
  submit: (password?: string) => Promise<'blocked' | void>;
}) {
  const [request, setRequest] = useState({ page: 1, limit: 10 });
  const [summary, setSummary] = useState<Summary | null | undefined>();
  useEffect(() => {
    if (!userId) return;
    let current = true;
    fetchOutstandingAssignments({ id: userId, ...request }).then(
      (result) => {
        if (current) setSummary(result);
      },
      () => {
        if (current) setSummary(null);
      },
    );
    return () => {
      current = false;
    };
  }, [userId, request]);

  function load(page: number, limit = request.limit) {
    setSummary(undefined);
    setRequest({ page, limit });
  }
  const blocked = !!userId && summary?.total !== 0;
  return (
    <AccountConfirmation
      {...props}
      blocked={blocked}
      submit={async (password) => {
        if ((await submit(password)) === 'blocked') load(1);
      }}
    >
      {blocked &&
        (summary === undefined ? (
          <p role="status">Checking assignments…</p>
        ) : (
          <div className="space-y-3 text-sm">
            {summary ? (
              <>
                <div className="rounded-lg bg-red-100 p-3 text-slate-800" role="status">
                  <strong>Outstanding orders ({summary.total})</strong>
                  <p>
                    Outstanding orders must be resolved before deactivation. Please release,
                    reassign, or cancel associated work orders.
                  </p>
                </div>
                <div className="max-h-[40dvh] overflow-auto rounded-xl border border-slate-200 bg-white shadow-xs">
                  <Table aria-label="Outstanding assignments">
                    <TableHeader className="bg-slate-50">
                      <TableRow className="border-y border-slate-200">
                        <TableHead className="h-11 px-4 text-xs font-semibold text-slate-600">
                          Work order
                        </TableHead>
                        <TableHead className="h-11 px-4 text-xs font-semibold text-slate-600">
                          Status
                        </TableHead>
                        <TableHead className="h-11 px-4 text-xs font-semibold text-slate-600">
                          Priority
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {summary.rows.map(({ id, role, workOrder: order }) => (
                        <TableRow key={id} className="border-slate-100 hover:bg-blue-50/50">
                          <TableCell className="px-4 py-3">
                            <a
                              className="font-medium text-primary hover:underline"
                              href={'/work-orders?order=' + order.id}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={order.referenceNumber + ' (opens in new tab)'}
                            >
                              {order.referenceNumber}
                            </a>
                            <p className="text-slate-600">{roleLabels[role]}</p>
                          </TableCell>
                          <TableCell className="px-4 py-3">
                            {order.cancelledAt || order.executionStatus === 'COMPLETED'
                              ? 'Check assignment'
                              : executionLabel(order.executionStatus)}
                            {order.dueDate && (
                              <p className="text-slate-600">Due {dueDateLabel(order.dueDate)}</p>
                            )}
                          </TableCell>
                          <TableCell className="px-4 py-3">
                            <PriorityBadge priority={order.priority} />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {summary.total > 10 && (
                  <TablePagination
                    label="Assignment pages"
                    page={summary.page}
                    pages={summary.pages}
                    limit={request.limit}
                    disablePaging={false}
                    onPage={load}
                    onLimit={(limit) => load(1, limit)}
                  >
                    {summary.total} assignments
                  </TablePagination>
                )}
              </>
            ) : (
              <p role="alert">Unable to check assignments.</p>
            )}
            <Button type="button" variant="ghost" onClick={() => load(1)}>
              Check again
            </Button>
          </div>
        ))}
    </AccountConfirmation>
  );
}
