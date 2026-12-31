import 'server-only';
import { z } from 'zod';
import { db } from '@/lib/db';
import { isCurrentAdministrator } from '@/lib/auth/session';
import { dateFormatter, dueDateLabel } from '@/lib/date';
import { applicationTimeZone } from '@/lib/operational-settings';
import { approvedSubmission, evidenceFields, validatedForm, snapshotFields } from '../submissions';

import { readEvidence } from '../evidence-storage';
import { evidenceType } from '../evidence-format';
import { ReportError, checkLimits, type Report } from './model';

type Actor = { id: string; version: number; deadline: number };
export async function checkAdmin(actor: Actor) {
  if (!(await isCurrentAdministrator(db, actor)))
    throw new ReportError('Administrator access required. Sign in again.', 403);
}
const invalid = () => new ReportError('The approved submission could not be verified.');
const person = { select: { name: true } };
export async function reportData(id: string, actor: Actor, check: () => void): Promise<Report> {
  await checkAdmin(actor);
  const { order, s } = await db.$transaction(async (tx) => {
    const order = await tx.workOrder.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        cancelledAt: true,
        executionStatus: true,
        completedAt: true,
        submissionNumber: true,
        templateVersionId: true,
        referenceNumber: true,
        title: true,
        priority: true,
        location: true,
        targetAsset: true,
        longitude: true,
        latitude: true,
        dueDate: true,
        instructions: true,
        publishedAt: true,
        assignments: { select: { role: true, userId: true, startedAt: true } },
      },
    });
    if (!order) throw new ReportError('Work order unavailable.', 404);
    const where = approvedSubmission(order);
    if (!where) throw new ReportError('Only completed work orders can be downloaded.', 409);
    const s = await tx.workOrderSubmission.findFirst({
      where,
      select: {
        ...snapshotFields,
        number: true,
        submittedBy: true,
        worker: person,
        review: {
          select: {
            finalizedAt: true,
            finalizedById: true,
            finalizedBy: person,
            fieldComments: true,
            remarks: true,
          },
        },
        evidence: {
          select: {
            fieldId: true,
            evidence: {
              select: {
                ...evidenceFields,
                workOrderId: true,
                sha256: true,
                uploader: person,
              },
            },
          },
        },
      },
    });
    if (!s) throw invalid();
    return { order, s };
  });
  const review = s.review;
  if (
    !review?.finalizedBy ||
    !order.completedAt ||
    review.finalizedAt?.getTime() !== order.completedAt.getTime() ||
    !/^WO-\d{6}-\d{6}$/.test(order.referenceNumber)
  )
    throw invalid();
  const evidence = s.evidence.map((link) => {
    if (link.fieldId !== link.evidence.fieldId || link.evidence.workOrderId !== id) throw invalid();
    return link.evidence;
  });
  checkLimits(evidence.map((e) => e.sizeBytes));
  const { templateVersion: t, responses } = (() => {
    try {
      return validatedForm({ ...s, evidence }, 'submission');
    } catch {
      throw invalid();
    }
  })();
  const comments = z.record(z.uuid(), z.string().max(2000)).safeParse(review.fieldComments);
  if (
    !comments.success ||
    Object.keys(comments.data).some((k) => !t.definition.fields.some((f) => f.id === k))
  )
    throw invalid();
  const zone = applicationTimeZone();
  const fmt = dateFormatter(zone);
  const date = (d: Date | null) => (d ? fmt.format(d) : 'Not recorded');
  const workers = order.assignments.filter((a) => a.role === 'WORKER');
  const starts = workers.flatMap((a) => (a.startedAt ? [a.startedAt.getTime()] : []));
  const notes: string[] = [];
  if (workers.some((a) => a.userId !== s.submittedBy))
    notes.push('Responses or evidence may have been retained from earlier worker assignments.');
  if (order.assignments.some((a) => a.role === 'REVIEWER' && a.userId !== review.finalizedById))
    notes.push('Review feedback may include contributions from earlier reviewers.');
  const files: Report['files'] = [];
  const answers: Report['responses'] = [];
  for (const field of t.definition.fields) {
    const { label, id: fieldId } = field;
    const value = responses[fieldId];
    let answer = 'Not answered';
    let ref: string | undefined;
    if (field.type === 'file') {
      answer = 'No file submitted';
      const file = evidence.find((e) => e.fieldId === fieldId);
      if (file) {
        check();
        const bytes = await readEvidence(file).catch(() => {
          throw new ReportError(
            'Supporting evidence is missing, inaccessible or failed verification.',
            503,
          );
        });
        if (evidenceType(field, file.originalName, file.mediaType, bytes) !== file.mediaType)
          throw invalid();
        ref = 'E' + String(files.length + 1).padStart(2, '0');
        answer = file.originalName;
        files.push({
          ref,
          label,
          name: answer,
          mime: file.mediaType,
          bytes: new Uint8Array(bytes),
          uploaded: file.uploader.name + ' | ' + date(file.uploadedAt),
        });
      }
    } else if (typeof value === 'boolean') answer = value ? 'Yes' : 'No';
    else if (typeof value === 'string' && value.trim()) {
      if ('options' in field) {
        const option = field.options.find((o) => o.id === value);
        if (!option) throw invalid();
        answer = option.label;
      } else answer = value;
    }
    answers.push({ label, answer, comment: comments.data[fieldId] ?? '', ref });
  }
  if (files.length !== evidence.length) throw invalid();
  return {
    reference: order.referenceNumber,
    title: order.title,
    number: s.number,
    completed: date(order.completedAt),
    generated: date(new Date()) + ' | ' + zone,
    instructions: order.instructions ?? '',
    remarks: review.remarks ?? '',
    notes,
    details: [
      ['Target asset', order.targetAsset ?? '—'],
      ['Location', order.location ?? '—'],
      ['Priority', order.priority[0] + order.priority.slice(1).toLowerCase()],
      ['Template', t.name + ' v' + t.version],
      ['Deadline', dueDateLabel(order.dueDate)],
      [
        'Coordinates',
        order.latitude !== null && order.longitude !== null
          ? order.latitude + ', ' + order.longitude
          : '—',
      ],
    ],
    execution: [
      ['Published', date(order.publishedAt)],
      ['Execution started', starts.length ? date(new Date(Math.min(...starts))) : 'Not recorded'],
      ['Submitted', date(s.submittedAt)],
      ['Submitted by', s.worker.name],
      ['Approved by', review.finalizedBy.name],
      ['Final decision', 'Approved'],
    ],
    responses: answers,
    files,
  };
}
