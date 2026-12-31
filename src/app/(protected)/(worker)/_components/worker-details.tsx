import { useEffect, useState } from 'react';
import type { ClaimTarget } from '../../work-orders/_components/claim-confirmation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { AssignmentRequest } from '../../work-orders/_components/assignment-request';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
  SheetClose,
} from '@/components/ui/sheet';
import { formatDate } from '@/lib/date';
import { distanceLabel } from '@/lib/geo/distance';
import {
  PriorityBadge,
  dueDateLabel,
  executionLabel,
} from '../../work-orders/_components/work-order-display';
import { WorkForm } from './work-form';
import { DiscardChangesDialog } from '@/components/ui/discard-changes-dialog';
import { useBeforeUnload } from '@/hooks/use-before-unload';
import { execute, loadExecution, inspectAvailable, inspectMine } from '../actions';
import type { MapConfig } from '@/lib/maps/config';
import { CoordinateMap } from '@/components/maps/coordinate-map';

type Details = NonNullable<Awaited<ReturnType<typeof inspectAvailable>>>;

export function WorkerDetails({
  id,
  distance,
  mapConfig,
  mine,
  zone,
  close,
  restore,
  refresh,
  confirm,
}: {
  id: string;
  distance?: number | null;
  mapConfig?: MapConfig | null;
  mine: boolean;
  zone: string;
  close: () => void;
  restore: () => void;
  refresh: () => void;
  confirm: (order: ClaimTarget) => void;
}) {
  const [order, setOrder] = useState<Details | null>();
  const [failed, setFailed] = useState(false);
  const [execution, setExecution] = useState<Awaited<ReturnType<typeof loadExecution>>>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);
  useBeforeUnload(dirty || busy);
  async function proceed(action: 'start' | 'enRoute' | 'open') {
    if (!order || busy) return;
    setBusy(true);
    try {
      if (action !== 'open') {
        const result = await execute({ id, revision: order.revision, action });
        if (!result.ok) {
          toast.error(result.message);
          return;
        }
        setOrder({ ...order, ...result });
        refresh();
        toast.success(action === 'start' ? 'Work started.' : 'Status updated to En Route.');
        if (action === 'enRoute') return;
      }
      const details = await loadExecution(id);
      if (details) setExecution(details);
      else toast.error('The work order is no longer available. Refresh My Work.');
    } catch {
      toast.error('Unable to load the latest work order. Refresh My Work and try again.');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let current = true;
    const inspect = mine ? inspectMine : inspectAvailable;
    inspect(id).then(
      (value) => {
        if (current) setOrder(value);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [id, mine]);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          if (dirty) {
            setDiscard(true);
            return;
          }
          close();
          if (order === null) refresh();
        }
      }}
    >
      <SheetContent
        showCloseButton={!busy}
        className={execution ? 'w-full gap-0 sm:max-w-2xl' : 'w-full gap-0 sm:max-w-[480px]'}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restore();
        }}
      >
        <SheetHeader className="border-b p-6">
          <SheetTitle className="text-xl wrap-anywhere">
            {execution ? execution.title : 'Work order details'}
          </SheetTitle>
          <SheetDescription>{order?.referenceNumber ?? 'Work order information'}</SheetDescription>
        </SheetHeader>
        {execution ? (
          <WorkForm
            initial={execution}
            zone={zone}
            busy={busy}
            setBusy={setBusy}
            setDirty={setDirty}
            refresh={refresh}
          />
        ) : (
          <>
            {order ? (
              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm wrap-anywhere">
                <div>
                  <h3 className="text-base font-semibold">{order.title}</h3>
                  <div className="mt-2">
                    <PriorityBadge priority={order.priority} />
                  </div>
                </div>
                <div>
                  <h3 className="mb-2 font-semibold">Instructions</h3>
                  <p className="whitespace-pre-wrap text-slate-600">
                    {order.instructions ?? 'No instructions provided.'}
                  </p>
                </div>
                {mine && (
                  <AssignmentRequest
                    id={id}
                    reference={order.referenceNumber}
                    zone={zone}
                    refresh={refresh}
                  />
                )}
                <dl className="divide-y">
                  {[
                    ['Target asset', order.targetAsset ?? '—'],
                    ['Location', order.location ?? '—'],
                    ...(distance !== undefined
                      ? [['Straight-line distance', distanceLabel(distance)]]
                      : []),
                    ...(order.latitude != null && order.longitude != null
                      ? [
                          [
                            'Coordinates',
                            order.latitude.toFixed(6) + ', ' + order.longitude.toFixed(6),
                          ],
                        ]
                      : []),
                    ['Due date', dueDateLabel(order.dueDate)],
                    [
                      'Template',
                      order.templateVersion.name + ' · Version ' + order.templateVersion.version,
                    ],
                    ...(!mine && order.executionStatus
                      ? [['Status', executionLabel(order.executionStatus)]]
                      : []),
                    ...(mine && order.claimedAt
                      ? [
                          ['Status', executionLabel(order.executionStatus)],
                          ...(order.submittedAt
                            ? [['Submitted on', formatDate(order.submittedAt, zone)]]
                            : []),
                          ['Claimed on', formatDate(order.claimedAt, zone)],
                        ]
                      : []),
                    ...(!mine && order.publishedAt
                      ? [['Published on', formatDate(order.publishedAt, zone)]]
                      : []),
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-4 py-4">
                      <dt className="shrink-0 text-slate-500">{label}</dt>
                      <dd className="min-w-0 text-right font-medium">{value}</dd>
                    </div>
                  ))}
                </dl>
                {mapConfig && order.latitude != null && order.longitude != null && (
                  <CoordinateMap
                    config={mapConfig}
                    latitude={order.latitude}
                    longitude={order.longitude}
                  />
                )}
              </div>
            ) : (
              <p role="status" className="flex-1 px-6 py-5">
                {failed
                  ? 'Unable to load details. Close and try again.'
                  : order === null
                    ? 'This work order is no longer available.'
                    : 'Loading work order details…'}
              </p>
            )}
            <SheetFooter className="flex-row flex-wrap justify-end border-t p-5">
              <SheetClose asChild>
                <Button disabled={busy} variant="ghost">
                  Close
                </Button>
              </SheetClose>
              {mine && order && (
                <>
                  {!order.executionStatus && (
                    <Button
                      disabled={busy}
                      variant="ghost"
                      className="border border-slate-300"
                      onClick={() => proceed('enRoute')}
                    >
                      Mark En Route
                    </Button>
                  )}
                  {order.executionStatus === 'IN_PROGRESS' ||
                  order.executionStatus === 'REVISION_REQUESTED' ||
                  order.executionStatus === 'AWAITING_REVIEW' ||
                  order.executionStatus === 'UNDER_REVIEW' ? (
                    <Button disabled={busy} onClick={() => proceed('open')}>
                      {busy
                        ? 'Loading…'
                        : order.executionStatus === 'REVISION_REQUESTED'
                          ? 'Revise Work'
                          : order.submittedAt
                            ? 'View Submission'
                            : 'Continue Work'}
                    </Button>
                  ) : (
                    <Button disabled={busy} onClick={() => proceed('start')}>
                      {busy ? 'Updating…' : 'Start Work'}
                    </Button>
                  )}
                </>
              )}
              {!mine && order && (
                <Button
                  onClick={(e) => {
                    confirm({ ...order, button: e.currentTarget });
                  }}
                >
                  Claim work order
                </Button>
              )}
            </SheetFooter>
          </>
        )}
        <DiscardChangesDialog
          open={discard}
          onCancel={() => setDiscard(false)}
          onDiscard={close}
          description="Your unsaved responses and file selections will be lost. Uploaded evidence will remain attached."
        />
      </SheetContent>
    </Sheet>
  );
}
