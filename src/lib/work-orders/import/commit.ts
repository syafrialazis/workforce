import 'server-only';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Prisma } from '@/generated/prisma/client';
import type { requireAdministrator } from '@/lib/auth/authorization';
import { authEnvironment } from '@/lib/auth/environment';
import { db } from '@/lib/db';
import { WorkbookError } from '@/lib/import/archive';
import { insertOrder, writeOrder } from '../mutations';
import { validateOrders } from './preview';
import { parseOrders } from './workbook';
import { workbookRowLimit } from '../validation';

type Actor = Awaited<ReturnType<typeof requireAdministrator>>;
const ticket = z.strictObject({
  action: z.enum(['draft', 'publish']).default('draft'),
  id: z.uuid(),
  count: z.int().min(1).max(workbookRowLimit),
  expires: z.int(),
  digest: z.hash('sha256'),
  binding: z.hash('sha256'),
});
type Ticket = z.infer<typeof ticket>;
function sign(actor: Actor, payload: string) {
  return createHmac('sha256', authEnvironment.parse(process.env).NEXTAUTH_SECRET)
    .update('work-order-import:' + actor.id + ':' + payload)
    .digest();
}
function verify(actor: Actor, token: string): Ticket {
  const [payload, mac, extra] = token.split('.');
  if (payload && mac && extra === undefined && token.length < 1024) {
    const bytes = Buffer.from(mac, 'base64url');
    if (bytes.length === 32 && timingSafeEqual(bytes, sign(actor, payload)))
      return ticket.parse(JSON.parse(Buffer.from(payload, 'base64url').toString()));
  }
  throw new WorkbookError('Invalid import confirmation. Check your account and preview again.');
}
const digest = (file: Buffer) => createHash('sha256').update(file).digest('hex');
export async function preview(actor: Actor, file: Buffer) {
  const { records, binding } = await validateOrders(db, await parseOrders(file));
  const rows = records.map((r) => r.view);
  if (rows.some((r) => r.errors.length)) return { rows, token: null, publishToken: null };
  const operation = {
    id: randomUUID(),
    count: rows.length,
    digest: digest(file),
    binding,
    expires: Math.min(actor.deadline, Date.now() + 900000),
  };
  function issue(action: Ticket['action']) {
    const payload = Buffer.from(JSON.stringify({ ...operation, action })).toString('base64url');
    return payload + '.' + sign(actor, payload).toString('base64url');
  }
  return { rows, token: issue('draft'), publishToken: issue('publish') };
}

async function receipts(tx: Prisma.TransactionClient, actor: Actor, op: Ticket) {
  const prefix = 'xlsx:' + op.id + ':';
  const events = await tx.workOrderHistory.findMany({
    where: { actorId: actor.id, event: 'CREATED', creationRequestId: { startsWith: prefix } },
    select: {
      creationRequestId: true,
      referenceNumber: true,
      workOrderId: true,
      templateVersion: { select: { name: true, version: true } },
      workOrder: { select: { title: true } },
    },
  });
  if (events.length && events.length !== op.count) throw new Error('Incomplete import history');
  // Pre-publication tickets and receipts only supported drafts.
  const committed: Ticket['action'] = events[0]?.creationRequestId?.startsWith(prefix + 'publish:')
    ? 'publish'
    : 'draft';
  return events
    .map((e) => ({
      row: Number(e.creationRequestId!.split(':').at(-1)),
      action: committed,
      reference: e.referenceNumber,
      id: e.workOrderId,
      title: e.workOrder?.title,
      template: e.templateVersion?.name,
      version: e.templateVersion?.version,
    }))
    .sort((a, b) => a.row - b.row);
}
export type Receipt = Awaited<ReturnType<typeof receipts>>[number];
export async function confirm(actor: Actor, token: string, file?: Buffer, action?: string) {
  const op = verify(actor, token);
  if (action !== undefined && action !== op.action)
    throw new WorkbookError('Please select a valid import action.');
  if (!file) return { ok: true as const, results: await receipts(db, actor, op) };
  if (digest(file) !== op.digest) throw new WorkbookError('Workbook changed. Preview again.');
  const rows = await parseOrders(file);
  let allocationError: string | undefined;
  const result = await writeOrder(
    actor,
    'ADMIN',
    async (tx) => {
      const previous = await receipts(tx, actor, op);
      if (previous.length && previous[0]?.action !== op.action)
        return {
          ok: false as const,
          message:
            'This workbook was already imported with a different action. Please check the result.',
        };
      if (previous.length) return { ok: true as const, results: previous };
      if (Date.now() >= op.expires)
        return {
          ok: false as const,
          refreshPreview: true,
          message: 'Preview expired. Preview the workbook again.',
        };
      const { records, binding } = await validateOrders(tx, rows);
      if (
        records.length !== op.count ||
        binding !== op.binding ||
        records.some((r) => r.view.errors.length || !r.content)
      )
        return {
          ok: false as const,
          refreshPreview: true,
          message:
            'The template has changed. Please refresh the page and preview the workbook again.',
        };
      const now = new Date();
      for (const { content, view } of records) {
        const result = await insertOrder(
          tx,
          actor,
          content!,
          'xlsx:' + op.id + ':' + op.action + ':' + view.row,
          now,
          op.action === 'publish',
        );
        if (!result.ok) {
          allocationError = result.message;
          throw new Error(result.message);
        }
      }
      return { ok: true as const, results: await receipts(tx, actor, op) };
    },
    'Import could not be completed. Check the result before retrying.',
  );
  if (!result.ok && allocationError)
    return {
      ok: false as const,
      message:
        allocationError +
        (op.action === 'publish' ? ' No work orders were published.' : ' No drafts were created.'),
      refreshPreview: true,
    };
  return result;
}
