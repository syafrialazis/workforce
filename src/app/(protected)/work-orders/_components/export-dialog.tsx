import { useState } from 'react';
import { Download, LoaderCircle } from 'lucide-react';
import { toast } from 'sonner';
import type { z } from 'zod';
import {
  registerRowLimit,
  workbookRowLimit,
  type exportSchema,
} from '@/lib/work-orders/validation';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';

export function ExportDialog({
  filters,
  count,
  disabled,
}: {
  filters: z.infer<typeof exportSchema>;
  count: number;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [format, setFormat] = useState('import');
  const limit = format === 'register' ? registerRowLimit : workbookRowLimit;
  const over = count > limit;
  async function download() {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      const { search, status, completedMonth, priority, sort, order } = filters;
      const response = await fetch('/api/work-orders/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ format, search, status, completedMonth, priority, sort, order }),
      });
      if (response.redirected || [401, 403].includes(response.status)) {
        setError('Please sign in again with an administrator account.');
        return;
      }
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setError(body?.error || 'The workbook could not be prepared. Please try again later.');
        return;
      }
      const name = response.headers
        .get('content-disposition')
        ?.match(/filename="(work-orders-(?:export|register)-\d{8}\.xlsx)"/)?.[1];
      if (!name) throw new Error();
      const link = document.createElement('a');
      link.download = name;
      link.href = URL.createObjectURL(await response.blob());
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      link.click();
      setOpen(false);
      const total = Number(response.headers.get('X-Export-Count'));
      const warnings = Number(response.headers.get('X-Export-Warnings'));
      toast.success(
        'Download started for ' + total + (total === 1 ? ' work order.' : ' work orders.'),
        {
          description:
            total !== count ? 'The matching count changed since the directory loaded.' : undefined,
        },
      );
      if (warnings)
        toast.warning(
          'Please check for unavailable templates. Affected work orders — ' + warnings + '.',
        );
    } catch {
      setError('Download failed. Please check your connection before retrying.');
    } finally {
      setPending(false);
    }
  }
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) {
          setError('');
          if (next) setFormat('import');
          setOpen(next);
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          disabled={disabled || !count}
          variant="ghost"
          className="h-10 rounded-lg border border-blue-200 px-4 text-sm text-primary"
        >
          <Download aria-hidden className="size-4" />
          Export work orders
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>Export work orders</AlertDialogTitle>
          <AlertDialogDescription>
            {count} {count === 1 ? 'work order matches' : 'work orders match'} your search and
            filters across all pages.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <fieldset disabled={pending} className="grid gap-2 text-left">
          <legend className="sr-only">Workbook format</legend>
          {[
            ['import', 'Import workbook', 'Reuse work order details to create new work orders.'],
            [
              'register',
              'Operational register',
              'Report on statuses, assignments and lifecycle dates. This workbook cannot be re-imported.',
            ],
          ].map(([value, label, help]) => (
            <label
              key={value}
              className="flex cursor-pointer items-start gap-3 rounded-lg border border-blue-100 p-3 text-sm has-checked:border-blue-400 has-checked:bg-blue-50"
            >
              <input
                type="radio"
                className="mt-1 accent-blue-600"
                name="format"
                value={value}
                checked={format === value}
                onChange={(e) => {
                  setFormat(e.target.value);
                  setError('');
                }}
              />
              <span>
                <strong className="block font-medium">{label}</strong>
                <span className="text-slate-600">{help}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <p className="text-sm text-slate-600">
          {over
            ? 'Export up to ' +
              limit.toLocaleString('en-US') +
              ' work orders at a time. Please narrow your search or filters.'
            : ''}
        </p>
        {error && (
          <p role="alert" className="wrap-anywhere text-sm text-red-700">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="ghost" disabled={pending}>
              {over ? 'Close' : 'Cancel'}
            </Button>
          </AlertDialogCancel>
          {!over && (
            <Button disabled={pending || disabled || !count} onClick={download}>
              {pending ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" aria-hidden />
                  Preparing workbook…
                </>
              ) : (
                'Export workbook'
              )}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
