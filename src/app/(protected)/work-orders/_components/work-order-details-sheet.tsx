import type { MapConfig } from '@/lib/maps/config';
import { CoordinateMap } from '@/components/maps/coordinate-map';
import { useState, useEffect } from 'react';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
  SheetClose,
} from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/date';
import { PreviewButton } from '../../templates/_components/template-preview';
import { fetchWorkOrder } from '../actions';
import { SubmissionHistory } from './submission-history';
import { DownloadReport } from './download-report';
import { DecisionDialog } from '../../assignment-requests/decision-dialog';
import {
  DetailRows,
  AmendmentChanges,
  dueDateLabel,
  StatusBadge,
  PriorityBadge,
  executionLabel,
} from './work-order-display';

type Details = NonNullable<Awaited<ReturnType<typeof fetchWorkOrder>>>;
const events = {
  AMENDED: 'Amended',
  CANCELLED: 'Cancelled',
  ASSIGNMENT_REQUESTED: 'Assignment change requested',
  ASSIGNMENT_REQUEST_WITHDRAWN: 'Assignment request withdrawn',
  ASSIGNMENT_REQUEST_APPROVED: 'Assignment request approved',
  ASSIGNMENT_REQUEST_REJECTED: 'Assignment request rejected',
  ASSIGNMENT_REQUEST_INVALIDATED: 'Assignment request invalidated',
  ASSIGNMENT_RELEASED: 'Assignment released',
  ASSIGNMENT_REASSIGNED: 'Assignment reassigned',
  REVIEW_CLAIMED: 'Review claimed',
  REVIEW_DRAFT_SAVED: 'Review draft saved',
  REVISION_REQUESTED: 'Revision requested',
  RESUBMITTED_FOR_REVIEW: 'Resubmitted for review',
  REVIEW_APPROVED: 'Review approved and work order completed',
  EN_ROUTE: 'Departure recorded',
  WORK_STARTED: 'Work started',
  RESPONSES_SAVED: 'Draft responses saved',
  EVIDENCE_ADDED: 'Evidence added',
  EVIDENCE_REPLACED: 'Evidence replaced',
  EVIDENCE_REMOVED: 'Evidence removed',
  SUBMITTED_FOR_REVIEW: 'Submitted for review',
  CREATED: 'Created',
  UPDATED: 'Updated',
  TEMPLATE_CHANGED: 'Template changed',
  PUBLISHED: 'Published',
  UNPUBLISHED: 'Unpublished',
  CLAIMED: 'Claimed',
  WORKLOAD_THRESHOLD_EXCEEDED: 'Recommended workload exceeded',
  DELETED: 'Deleted',
};

export function WorkOrderDetailsSheet({
  id,
  mapConfig,
  zone,
  close,
  restoreFocus,
  cancel,
  unpublish,
  refresh,
}: {
  id: string;
  mapConfig?: MapConfig | null;
  zone: string;
  close: () => void;
  refresh: () => void;
  restoreFocus: () => void;
  cancel: (order: Details, button: HTMLButtonElement) => void;
  unpublish: (order: Details, button: HTMLButtonElement) => void;
}) {
  const [order, setOrder] = useState<Details | null>();
  useEffect(() => {
    let current = true;
    fetchWorkOrder(id).then(
      (value) => {
        if (current) setOrder(value);
      },
      () => {
        if (current) setOrder(null);
      },
    );
    return () => {
      current = false;
    };
  }, [id]);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent
        className="w-full gap-0 sm:max-w-[480px]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <SheetHeader className="border-b p-6">
          <SheetTitle className="text-xl">Work order details</SheetTitle>
          <SheetDescription>
            {order?.referenceNumber ?? 'Work order information and history'}
          </SheetDescription>
        </SheetHeader>
        {order ? (
          <DetailsBody
            order={order}
            zone={zone}
            mapConfig={mapConfig}
            changed={() => {
              close();
              refresh();
            }}
          />
        ) : (
          <p role="status" className="px-6 py-5">
            {order === undefined
              ? 'Loading work order details…'
              : 'Work order unavailable. Close this panel and refresh the list.'}
          </p>
        )}
        {!order?.cancelledAt && order?.status === 'PUBLISHED' && (
          <SheetFooter className="flex-row flex-wrap justify-end border-t p-5">
            <SheetClose asChild>
              <Button variant="ghost">Close</Button>
            </SheetClose>
            {order.id === id && order.reportAvailable && (
              <DownloadReport key={id} id={id} reference={order.referenceNumber} />
            )}
            {!order.completedAt && (
              <Button
                variant="ghost"
                className="text-red-700 hover:text-red-800"
                onClick={(e) => cancel(order, e.currentTarget)}
              >
                Cancel work order
              </Button>
            )}
            {order.assignedToId === null && !order.previouslyAssigned && (
              <Button onClick={(event) => unpublish(order, event.currentTarget)}>Unpublish</Button>
            )}
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}

export function DetailsBody({
  changed,
  order,
  zone,
  mapConfig,
}: {
  order: Details;
  changed?: () => void;
  zone: string;
  mapConfig?: MapConfig | null;
}) {
  const version = order.templateVersion;
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5 text-sm wrap-anywhere">
      <div>
        <h3 className="text-base font-semibold">{order.title}</h3>
        <div className="mt-2 flex flex-wrap gap-2">
          <StatusBadge status={order.cancelledAt ? 'CANCELLED' : order.status} />
          <PriorityBadge priority={order.priority} />
        </div>
      </div>
      <div>
        <h3 className="mb-2 font-semibold">Instructions</h3>
        <p className="whitespace-pre-wrap text-slate-600">
          {order.instructions ?? 'No instructions provided.'}
        </p>
        <h3 className="mt-5 font-semibold">General Information</h3>
        <DetailRows
          rows={[
            ['Target asset', order.targetAsset ?? '—'],
            ['Location', order.location ?? '—'],
            ...(order.latitude != null && order.longitude != null
              ? [['Coordinates', order.latitude.toFixed(6) + ', ' + order.longitude.toFixed(6)]]
              : []),
            ['Due date', dueDateLabel(order.dueDate)],
            ...(order.assignedTo || order.previouslyAssigned
              ? [
                  [
                    order.cancelledAt ? 'Final worker' : 'Assigned to',
                    order.assignedTo?.name ?? 'Unassigned',
                  ],
                  ...(order.executionStatus || order.assignedTo
                    ? [
                        [
                          order.cancelledAt ? 'At cancellation' : 'Execution status',
                          executionLabel(order.executionStatus),
                        ],
                      ]
                    : []),
                  ...(order.claimedAt ? [['Claimed on', formatDate(order.claimedAt, zone)]] : []),
                  ...(order.enRouteAt ? [['Departed on', formatDate(order.enRouteAt, zone)]] : []),
                  ...(order.startedAt ? [['Started on', formatDate(order.startedAt, zone)]] : []),
                  ...(order.draftSavedAt
                    ? [['Last draft saved', formatDate(order.draftSavedAt, zone)]]
                    : []),
                  ...(order.submittedAt
                    ? [['Submitted on', formatDate(order.submittedAt, zone)]]
                    : []),
                  ...(order.reviewer
                    ? [[order.cancelledAt ? 'Final reviewer' : 'Reviewer', order.reviewer.name]]
                    : []),
                  ...(order.reviewerClaimedAt
                    ? [['Review claimed', formatDate(order.reviewerClaimedAt, zone)]]
                    : []),
                  ...(order.completedAt
                    ? [['Completed on', formatDate(order.completedAt, zone)]]
                    : []),
                ]
              : []),
          ]}
        />
        {!order.cancelledAt && order.assignedTo && (
          <p className="mt-2 text-slate-600">Assigned work orders cannot be unpublished.</p>
        )}
        {!order.cancelledAt && !order.assignedTo && order.previouslyAssigned && (
          <p className="mt-2 text-slate-600">
            Previously assigned work orders cannot be unpublished.
          </p>
        )}
        {mapConfig && order.latitude != null && order.longitude != null && (
          <CoordinateMap config={mapConfig} latitude={order.latitude} longitude={order.longitude} />
        )}
      </div>
      {!!order.assignments.length && (
        <section className="space-y-3">
          <h3 className="font-semibold">Assignment history</h3>
          {order.assignments.map((period) => {
            const pending = period.requests[0];
            const target = {
              id: order.id,
              referenceNumber: order.referenceNumber,
              revision: order.revision,
              role: period.role,
              owner: period.user.name,
              assignmentId: period.id,
              pendingId: pending?.id,
              restart:
                order.executionStatus === 'EN_ROUTE' || order.executionStatus === 'IN_PROGRESS',
            };
            return (
              <div key={period.id} className="space-y-2 rounded-lg border border-slate-200 p-3">
                <p className="font-semibold">
                  {period.role === 'WORKER' ? 'Worker' : 'Reviewer'} · {period.user.name}
                </p>
                <p>
                  Assigned by {period.assignedBy.name} on {formatDate(period.assignedAt, zone)}
                </p>
                {period.enRouteAt && <p>Departed {formatDate(period.enRouteAt, zone)}</p>}
                {period.startedAt && <p>Started {formatDate(period.startedAt, zone)}</p>}
                {period.endedAt && period.endReason && (
                  <p className="text-slate-600">
                    {
                      {
                        CANCELLED: 'Cancelled',
                        RELEASED: 'Released',
                        REASSIGNED: 'Reassigned',
                        COMPLETED: 'Completed',
                      }[period.endReason]
                    }{' '}
                    by {period.endedBy?.name} on {formatDate(period.endedAt, zone)}
                  </p>
                )}
                {pending && (
                  <p className="rounded-lg bg-blue-50 p-3 whitespace-pre-wrap">
                    {pending.type === 'RELEASE' ? 'Release' : 'Reassignment'} pending ·{' '}
                    {pending.reason}
                  </p>
                )}
                {!period.endedAt && changed && (
                  <div className="flex flex-wrap justify-end gap-2">
                    <DecisionDialog action="release" target={target} changed={changed} />
                    <DecisionDialog action="reassign" target={target} changed={changed} />
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}
      <div>
        <h3 className="mb-2 font-semibold">Work order template</h3>
        <p>
          {version.name} · Version {version.version}
        </p>
        <p className="mt-1 text-slate-600">Published {formatDate(version.publishedAt, zone)}</p>
        <p className="mt-1 text-slate-600">
          {!order.templateActive
            ? 'This template is inactive.'
            : order.templateCurrent
              ? 'Latest published version'
              : order.latestVersion
                ? 'Latest published version is v' + order.latestVersion.version + '.'
                : 'No eligible version is available.'}
        </p>
        {version.fieldCount === null ? (
          <p role="alert" className="mt-1 text-red-700">
            This template version cannot be previewed.
          </p>
        ) : (
          <p className="mt-1 text-slate-600">
            {version.fieldCount} {version.fieldCount === 1 ? 'field' : 'fields'} ·{' '}
            {version.requiredCount} required ·{' '}
            <PreviewButton
              source={{ id: version.id, version: version.version }}
              inline
              restoreFocus
            />
          </p>
        )}
      </div>
      <div>
        <h3 className="font-semibold">Administrative information</h3>
        <DetailRows
          rows={[
            ['Created', formatDate(order.createdAt, zone)],
            ['Created by', order.creator.name],
            ...(order.publishedAt ? [['Published', formatDate(order.publishedAt, zone)]] : []),
            ...(order.cancelledAt ? [['Cancelled', formatDate(order.cancelledAt, zone)]] : []),
            ['Last modified', formatDate(order.updatedAt, zone)],
            ['Modified by', order.updater.name],
          ]}
        />
      </div>
      <div>
        <h3 className="mb-2 font-semibold">History</h3>
        {!order.history.length && <p className="text-slate-600">No recorded activity.</p>}
        <ol className="space-y-3">
          {order.history.map((entry) => (
            <li key={entry.id}>
              <p>
                {entry.event === 'WORKLOAD_THRESHOLD_EXCEEDED' ? (
                  <>
                    {entry.assignment?.user.name ?? entry.actor.name} exceeded the recommended
                    workload ({entry.activeWorkload} active, {entry.recommendedWorkload}{' '}
                    recommended)
                    {entry.assignment && <> · Acknowledged by {entry.actor.name}</>}
                  </>
                ) : (
                  <>
                    {events[entry.event]} by {entry.actor.name}
                  </>
                )}
              </p>
              {entry.assignment && (
                <p className="text-slate-600">
                  {entry.assignment.role === 'WORKER' ? 'Worker' : 'Reviewer'} ·{' '}
                  {entry.assignment.user.name}
                </p>
              )}
              {'changes' in entry && <AmendmentChanges changes={entry.changes} />}
              {entry.administrativeReason && (
                <p className="whitespace-pre-wrap wrap-anywhere">{entry.administrativeReason}</p>
              )}
              {entry.assignmentReason && (
                <p className="whitespace-pre-wrap">{entry.assignmentReason}</p>
              )}
              {entry.previousVersion && (
                <p className="text-slate-600">
                  From {entry.previousVersion.name} v{entry.previousVersion.version}
                </p>
              )}
              {entry.templateVersion &&
                (entry.event === 'PUBLISHED' || entry.event === 'TEMPLATE_CHANGED') && (
                  <p className="text-slate-600">
                    {entry.templateVersion.name} v{entry.templateVersion.version}
                  </p>
                )}
              <p className="text-slate-500">
                {formatDate(entry.createdAt, zone)} · {zone}
              </p>
              {entry.submission &&
                (entry.event === 'SUBMITTED_FOR_REVIEW' ||
                entry.event === 'RESUBMITTED_FOR_REVIEW' ? (
                  <SubmissionHistory
                    id={order.id}
                    number={entry.submission.number}
                    reference={order.referenceNumber}
                    zone={zone}
                  />
                ) : (
                  <p className="text-slate-600">Submission #{entry.submission.number}</p>
                ))}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
