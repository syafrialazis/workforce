import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { vi } from 'vitest';
import type { Prisma, Role } from '@/generated/prisma/client';
import { newAccount } from '@/lib/users/validation';
import { permanentPassword } from '@/lib/auth/validation';
import { hashPassword } from '@/lib/auth/password';
import { publishSchema, templateNameKey } from '@/lib/templates/validation';
import {
  claimReview,
  claimWorkOrder,
  executeWorkOrder,
  manageWorkOrder,
} from '@/lib/work-orders/mutations';
import { saveReviewDraft, finalizeReview } from '@/lib/work-orders/review-drafts';
import { changeAssignment, approveAssignmentRequest } from '@/lib/work-orders/assignments';
import {
  createAssignmentRequest,
  rejectAssignmentRequest,
  withdrawAssignmentRequest,
} from '@/lib/work-orders/assignment-requests';
import { cancelWorkOrder } from '@/lib/work-orders/cancellation';
import { readEvidence } from '@/lib/work-orders/evidence-storage';
import { evidenceType } from '@/lib/work-orders/evidence-format';
import { profiles, type Profile, type plan } from './plan';

export const actors = { ADMIN: '', WORKER: '', REVIEWER: '', assignee: 'WORKER' as Role };
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const file = {
  type: 'file',
  allowedTypes: ['png'],
  maxSizeBytes: 1048576,
  required: false,
  label: 'Inspection photo',
} as const;
const assets = [
  'Pump',
  'Cooling fan',
  'Supply panel',
  'Water meter',
  'Backup generator',
  'Valve',
  'Boiler',
  'Filter',
  'Drain',
  'Battery',
  'Conveyor',
  'Sensor',
];
const reason = 'Shift handover';
type Tx = Prisma.TransactionClient;
async function attach(tx: Tx, id: string, fieldId: string, dir: string) {
  const order = await tx.workOrder.findFirstOrThrow({
    where: { id, executionStatus: 'IN_PROGRESS', assignedToId: actors.WORKER },
  });
  const originalName = 'synthetic-inspection.png';
  const mediaType = evidenceType(
    { ...file, id: fieldId, allowedTypes: ['png'] },
    originalName,
    'image/png',
    png,
  );
  assert(mediaType);
  const info = {
    id: randomUUID(),
    sha256: createHash('sha256').update(png).digest('hex'),
    sizeBytes: png.length,
  };
  appendFileSync(join(dir, 'files.jsonl'), JSON.stringify(info) + '\n');
  writeFileSync(join(process.env.EVIDENCE_ROOT!, info.id), png, {
    flag: 'wx',
    mode: 0o600,
    flush: true,
  });
  await readEvidence(info);
  const now = new Date();
  const revision = order.revision + 1;
  await tx.workOrder.update({
    where: { id, revision: order.revision },
    data: { revision, updatedBy: actors.WORKER },
  });
  await tx.workOrderEvidence.create({
    data: {
      ...info,
      originalName,
      mediaType,
      workOrderId: id,
      fieldId,
      uploadedBy: actors.WORKER,
      uploadedAt: now,
    },
  });
  await tx.workOrderHistory.create({
    data: {
      event: 'EVIDENCE_ADDED',
      workOrderId: id,
      fieldId,
      revision,
      referenceNumber: order.referenceNumber,
      templateVersionId: order.templateVersionId,
      actorId: actors.WORKER,
      createdAt: now,
    },
  });
}
export async function generate(
  tx: Tx,
  profile: Profile,
  schedule: ReturnType<typeof plan>,
  dir: string,
  save: typeof saveAccounts,
) {
  const p = profiles[profile],
    fixed = profile === 'verification';
  const users = { ADMIN: [] as string[], WORKER: [] as string[], REVIEWER: [] as string[] };
  const credentials: Record<string, string> = {};
  const createdAt = new Date(schedule.start);
  for (const role of ['ADMIN', 'WORKER', 'REVIEWER'] as const) {
    const count = role === 'ADMIN' ? p.admins : role === 'WORKER' ? p.workers : p.reviewers;
    for (let i = 0; i < count; i++) {
      const id = randomUUID(),
        email = 'wfm.' + profile + '.' + role.toLowerCase() + (i + 1) + '@example.org';
      const isActive = fixed || role === 'ADMIN' || i < count - (role === 'WORKER' ? 2 : 1);
      const password = permanentPassword.parse(randomBytes(20).toString('hex') + '!Aa7');
      if (isActive) credentials[email] = password;
      const account = newAccount('@example.org').parse({
        name: 'Demo ' + role.toLowerCase() + ' ' + (i + 1),
        email,
        role,
      });
      await tx.user.create({
        data: {
          id,
          isActive,
          ...account,
          createdBy: users.ADMIN[0],
          createdAt,
          updatedAt: createdAt,
          passwordChangedAt: createdAt,
          passwordHash: await hashPassword(password),
        },
      });
      users[role].push(id);
    }
  }
  save(credentials, dir);
  const admin = (actors.ADMIN = users.ADMIN[0]!);
  const events: { time: number; run: () => Promise<void> }[] = [];
  const templates = Array.from({ length: p.templates }, (_, i) => {
    const templateId = randomUUID(),
      name = 'WFM ' + profile + ' ' + assets[i] + ' inspection';
    const fields = ['input', 'checkbox', 'select', 'radio', 'textarea'].map((type, j) => ({
      type,
      id: randomUUID(),
      required: j < 2,
      label: ['Asset tag', 'Area safe', 'Condition', 'Access', 'Notes'][j],
      ...(['select', 'radio'].includes(type)
        ? {
            options: (j === 2 ? ['Good', 'Serviced'] : ['Indoor', 'Outdoor']).map((label) => ({
              id: randomUUID(),
              label,
            })),
          }
        : {}),
    }));
    const photo = { ...file, id: randomUUID() };
    const current = { templateId, templateVersionId: '', name, photo, fields };
    for (let version = 1; version <= (i < p.upgrades ? 2 : 1); version++) {
      const time =
        version === 1 ? schedule.start + 60000 : Math.floor((schedule.start + schedule.end) / 2);
      events.push({
        time,
        run: async () => {
          const publishedAt = new Date(time);
          const { definition } = publishSchema.parse({
            name,
            definition: {
              schemaVersion: 1,
              fields: [
                ...fields,
                photo,
                ...(version === 2
                  ? [{ type: 'input', id: randomUUID(), label: 'Service code', required: false }]
                  : []),
              ],
            },
          });
          const id = (current.templateVersionId = randomUUID());
          const versions = {
            create: { id, name, version, publishedBy: admin, publishedAt, definition },
          };
          if (version === 1)
            await tx.workOrderTemplate.create({
              data: {
                id: templateId,
                publishedNameKey: templateNameKey(name),
                createdAt: publishedAt,
                updatedAt: publishedAt,
                createdBy: admin,
                updatedBy: admin,
                versions,
              },
            });
          else
            await tx.workOrderTemplate.update({
              where: { id: templateId },
              data: { revision: 1, updatedAt: publishedAt, versions },
            });
        },
      });
    }
    return current;
  });
  for (const [i, o] of schedule.orders.entries()) {
    const template = templates[i % templates.length]!;
    const content = {
      templateId: template.templateId,
      templateVersionId: '',
      title: template.name + ' ' + (i + 1),
      priority: ['NORMAL', 'HIGH', 'LOW', 'URGENT'][i % 4],
      instructions: 'Inspect seals and record the asset tag.',
      targetAsset: 'Unit ' + (i + 1),
      location: 'Jakarta training depot ' + ((i % 9) + 1),
      ...(i % 4 ? { latitude: -6.2 + (i % 41) / 1000, longitude: 106.82 + (i % 23) / 1000 } : {}),
      dueDate: o.due,
    };
    let id = '',
      requestId = '',
      worker = o.worker,
      reviewer = o.reviewer;
    const draft = o.steps[0]?.[0] === 'draft';
    events.push({
      time: o.at,
      run: async () => {
        actors.ADMIN = users.ADMIN[i % p.admins]!;
        content.templateVersionId = template.templateVersionId;
        const result = await manageWorkOrder({
          action: draft ? 'create' : 'createAndPublish',
          content,
          creationRequestId: randomUUID(),
        });
        if (!result.ok || !('id' in result))
          throw Error('Create failed ' + i + ' ' + JSON.stringify(result));
        id = result.id;
      },
    });
    for (const [action, time] of o.steps) {
      if (action === 'draft') continue;
      events.push({
        time,
        run: async () => {
          actors.ADMIN = admin;
          if (action === 'next') worker = (o.worker + 1) % (p.workers - 2);
          if (action === 'claim') worker = o.worker;
          if (action === 'otherReview') reviewer = (reviewer + 1) % (fixed ? 3 : p.reviewers - 1);
          actors.WORKER = users.WORKER[worker]!;
          actors.REVIEWER = users.REVIEWER[reviewer]!;
          const {
            revision,
            submissionNumber: number,
            executionStatus,
          } = await tx.workOrder.findUniqueOrThrow({ where: { id } });
          const address = { id, revision };
          const check = (r: { ok: boolean }) => {
            if (!r.ok) throw Error(i + ' ' + action + ' ' + JSON.stringify(r));
          };
          async function run(service: (input: unknown) => Promise<{ ok: boolean }>, input: object) {
            const result = await service(input);
            check(
              'warning' in result && result.warning
                ? await service({ ...input, acknowledgement: result.warning })
                : result,
            );
          }
          switch (action) {
            case 'unpublish':
            case 'publish':
              return check(
                await manageWorkOrder({
                  ...address,
                  action,
                  ...(action === 'publish' ? { content } : {}),
                }),
              );
            case 'claim':
            case 'next':
              return run(claimWorkOrder, address);
            case 'review':
            case 'otherReview':
              return run(claimReview, address);
            case 'start':
            case 'route':
              check(
                await executeWorkOrder({
                  ...address,
                  action: action === 'route' ? 'enRoute' : 'start',
                }),
              );
              if (
                o.file &&
                action === 'start' &&
                !o.steps.some(([step, later]) => step === 'start' && later > time)
              )
                await attach(tx, id, template.photo.id, dir);
              return;
            case 'save':
            case 'submit':
            case 'resubmit': {
              const responses = Object.fromEntries(
                template.fields.map((f) => [
                  f.id,
                  f.options
                    ? f.options[i % 2]!.id
                    : f.type === 'checkbox'
                      ? true
                      : f.type === 'input'
                        ? 'Unit ' + (i + 1)
                        : 'Inspection ' + (number + 1) + ' complete',
                ]),
              );
              return check(
                await executeWorkOrder({
                  ...address,
                  action: action === 'save' ? 'saveDraft' : action,
                  responses,
                }),
              );
            }
            case 'draftReview':
            case 'approve':
            case 'revise': {
              const submission = await tx.workOrderSubmission.findFirstOrThrow({
                where: { workOrderId: id, number },
              });
              const content = {
                decision:
                  action === 'approve'
                    ? 'APPROVE'
                    : action === 'revise'
                      ? 'REQUEST_REVISION'
                      : null,
                remarks: action === 'approve' ? 'Inspection accepted' : 'Confirm the asset tag',
                fieldComments:
                  action === 'revise'
                    ? { [template.fields[0]!.id]: 'Check against the service label' }
                    : {},
              };
              return check(
                await (action === 'draftReview' ? saveReviewDraft : finalizeReview)({
                  ...address,
                  number,
                  submissionId: submission.id,
                  content,
                }),
              );
            }
            case 'cancel':
              return check(
                await cancelWorkOrder({
                  ...address,
                  pendingIds: requestId ? [requestId] : [],
                  confirmed: true,
                  reason: 'Asset retired',
                }),
              );
            case 'reject':
              return check(await rejectAssignmentRequest({ requestId, reason }));
            case 'withdraw':
              actors.assignee = 'WORKER';
              return check(await withdrawAssignmentRequest({ requestId, reason }));
            case 'grant':
              return run(approveAssignmentRequest, { requestId, revision, reason });
            case 'release':
            case 'releaseReview':
            case 'replaceReview':
            case 'replace':
            case 'request':
            case 'nominate': {
              const role = (actors.assignee =
                action === 'releaseReview' || executionStatus === 'UNDER_REVIEW'
                  ? 'REVIEWER'
                  : 'WORKER');
              const { id: assignmentId } = await tx.workOrderAssignment.findFirstOrThrow({
                where: { workOrderId: id, role, endedAt: null },
              });
              if (action === 'request' || action === 'nominate') {
                const result = await createAssignmentRequest({
                  assignmentId,
                  creationRequestId: randomUUID(),
                  reason,
                  ...(action === 'nominate'
                    ? {
                        type: 'REASSIGNMENT',
                        nominatedUserId:
                          users[role][
                            role === 'WORKER'
                              ? (worker + 1) % (p.workers - 2)
                              : (reviewer + 1) % (p.reviewers - 1)
                          ],
                      }
                    : { type: 'RELEASE' }),
                });
                if (!result.ok) throw Error(result.message);
                requestId = result.requestId;
                return;
              }
              if (action === 'replaceReview') reviewer = (reviewer + 1) % (p.reviewers - 1);
              if (action === 'replace') worker = (worker + 1) % (p.workers - 2);
              return run(changeAssignment, {
                ...address,
                assignmentId,
                reason,
                ...(action.startsWith('replace')
                  ? {
                      action: 'reassign',
                      replacementId: users[role][role === 'WORKER' ? worker : reviewer],
                    }
                  : { action: 'release' }),
              });
            }
            default:
              throw Error(action);
          }
        },
      });
    }
  }
  for (const event of events.sort((a, b) => a.time - b.time)) {
    vi.setSystemTime(event.time);
    await event.run();
  }
  return users;
}

export function saveAccounts(credentials: Record<string, string>, dir: string) {
  const encrypted = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '[Console]::In.ReadToEnd() | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString',
    ],
    { input: JSON.stringify(credentials), encoding: 'utf8', windowsHide: true },
  );
  if (encrypted.status !== 0 || !/^01000000[\da-f]+$/i.test(encrypted.stdout.trim()))
    throw Error('Credential encryption failed');
  writeFileSync(join(dir, 'accounts.dpapi'), encrypted.stdout.trim(), { flag: 'wx', mode: 0o600 });
}
