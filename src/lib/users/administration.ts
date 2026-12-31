import 'server-only';
import { z } from 'zod';
import { Prisma } from '@/generated/prisma/client';
import { db } from '@/lib/db';
import { administratorWrite } from '@/lib/auth/administrator-write';
import { administratorWhere } from '@/lib/auth/session';
import { requireAdministrator } from '@/lib/auth/authorization';
import { configuredEmailDomain } from '@/lib/operational-settings';
import { newAccount } from './validation';
import { matchesUpdatedAt, revisionOf } from './issuance';
import { verifyAdministrator } from './mutations';

const reference = { id: z.uuid(), revision: z.string().min(1).max(64) };
const assignmentPage = z.strictObject({
  id: reference.id,
  page: z.int().min(1).max(1000000),
  limit: z.literal([10, 25, 50]).default(10),
});

// Open periods include workers awaiting review and reviewers awaiting a revision.
// A terminal order with an unexpectedly open period must fail closed.
export async function outstandingAssignments(input: unknown) {
  const actor = await requireAdministrator();
  const { id, page, limit } = assignmentPage.parse(input);
  const where = { userId: id, endedAt: null };
  return db.$transaction(async (tx) => {
    const total = await tx.workOrderAssignment.count({ where });
    const pages = Math.max(1, Math.ceil(total / limit));
    const current = Math.min(page, pages);
    const rows = await tx.workOrderAssignment.findMany({
      where,
      orderBy: [{ assignedAt: 'asc' }, { id: 'asc' }],
      skip: (current - 1) * limit,
      take: limit,
      select: {
        id: true,
        role: true,
        workOrder: {
          select: {
            id: true,
            referenceNumber: true,
            executionStatus: true,
            cancelledAt: true,
            priority: true,
            dueDate: true,
          },
        },
      },
    });
    if (Date.now() >= actor.deadline) throw new Error('Session expired.');
    return { rows, total, page: current, pages };
  });
}
const schema = z.union([
  newAccount('').extend(reference),
  z.strictObject({ ...reference, action: z.literal('deactivate') }),
]);
const conflict = {
  ok: false,
  message: 'The account changed. Refresh the directory and review the latest details.',
} as const;
export async function administer(input: unknown, password?: string) {
  const actor = await requireAdministrator();
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, message: 'Check the account details.' } as const;
  const data = parsed.data;
  try {
    const user = await db.user.findUnique({
      where: { id: data.id },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        updatedAt: true,
        temporaryPasswordExpiresAt: true,
        sessionVersion: true,
      },
    });
    if (!user || revisionOf(user) !== data.revision) return conflict;
    const deactivate = 'action' in data;
    const { email, name, role } = deactivate ? user : data;
    const emailChanged = email !== user.email;
    const roleChanged = role !== user.role;
    if (deactivate && !user.isActive) return conflict;
    if (user.id === actor.id && (emailChanged || roleChanged || deactivate)) return conflict;
    if (!deactivate && !emailChanged && !roleChanged && name === user.name)
      return { ok: false, message: 'No changes to save.' } as const;
    if (emailChanged && !newAccount(configuredEmailDomain()).shape.email.safeParse(email).success)
      return { ok: false, message: 'Use an email address in the configured domain.' } as const;
    if (
      emailChanged ||
      ((roleChanged || deactivate) && (user.role === 'ADMIN' || role === 'ADMIN'))
    ) {
      const current = await db.user.findFirst({
        where: administratorWhere(actor),
        select: { email: true, passwordHash: true },
      });
      const secret = process.env.LOGIN_THROTTLE_SECRET;
      if (
        !current ||
        !secret ||
        !(await verifyAdministrator(current.passwordHash, current.email, password, secret))
      )
        return {
          ok: false,
          message: 'Unable to verify your password. Check it or try again later.',
        } as const;
    }
    // Any access reduction targets someone else. Rechecking the distinct, permanent
    // administrator in this transaction guarantees at least one remains.
    return await administratorWrite(db, actor, conflict, async (tx) => {
      if (!(await matchesUpdatedAt(tx, user.id, user.updatedAt)) || Date.now() >= actor.deadline)
        return conflict;
      const guardAssignments = deactivate || roleChanged;
      const changed = await tx.user.updateMany({
        where: {
          id: user.id,
          sessionVersion: user.sessionVersion,
          isActive: user.isActive,
          ...(guardAssignments && { workOrderAssignmentUser: { none: { endedAt: null } } }),
        },
        data: {
          name,
          email,
          role,
          ...(deactivate ? { isActive: false } : {}),
          ...(deactivate || emailChanged || roleChanged
            ? {
                temporaryPasswordExpiresAt: null,
                activationTokenHash: null,
                activationExpiresAt: null,
              }
            : {}),
          ...(emailChanged ? { sessionVersion: { increment: 1 } } : {}),
          updatedAt: new Date(Math.max(Date.now(), user.updatedAt.getTime() + 1)),
          updatedBy: actor.id,
        },
      });
      if (changed.count === 1) return { ok: true } as const;
      if (
        guardAssignments &&
        (await tx.workOrderAssignment.findFirst({
          where: { userId: user.id, endedAt: null },
          select: { id: true },
        }))
      )
        return {
          ok: false,
          blocked: true,
          message: 'Resolve outstanding assignments first.',
        } as const;
      return conflict;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      return {
        ok: false,
        message: 'An account with this email address already exists.',
        field: 'email',
      } as const;
    return {
      ok: false,
      message: 'Unable to save changes. Refresh the directory before retrying.',
    } as const;
  }
}
