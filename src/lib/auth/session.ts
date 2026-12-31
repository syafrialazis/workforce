import type { PrismaClient, Role } from '@/generated/prisma/client';
import type { JWT } from 'next-auth/jwt';
export const lifetime = 7200;
export function allowed(role: Role, roles: readonly Role[]) {
  return roles.includes(role);
}

export function administratorWhere(actor: { id: string; version: number }) {
  return {
    id: actor.id,
    sessionVersion: actor.version,
    role: 'ADMIN' as const,
    isActive: true,
    mustChangePassword: false,
    temporaryPasswordExpiresAt: null,
    activationTokenHash: null,
    activationExpiresAt: null,
  };
}

// Recheck the original grant inside a write or after generating a sensitive download.
export async function isCurrentAdministrator(
  db: Pick<PrismaClient, 'user'>,
  actor: { id: string; version: number; deadline: number },
) {
  const user = await db.user.findFirst({
    where: administratorWhere(actor),
    select: { id: true },
  });
  return user !== null && Date.now() < actor.deadline;
}

export async function readSession(db: PrismaClient, token: JWT, at?: number) {
  const now = at ?? Date.now();
  const { sub, version, started } = token;
  if (
    typeof sub !== 'string' ||
    !sub ||
    typeof started !== 'number' ||
    !Number.isSafeInteger(started) ||
    now < started ||
    now - started >= lifetime * 1000 ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 0
  )
    return null;
  // Older two-hour tokens lack a purpose. They still require permanent credentials.
  const purpose = token.purpose === undefined ? 'NORMAL' : token.purpose;
  if (purpose !== 'PASSWORD_CHANGE' && purpose !== 'NORMAL') return null;
  const restricted = purpose === 'PASSWORD_CHANGE';
  let deadline = started + lifetime * 1000;
  if (restricted) {
    const expiry = token.credentialExpiry;
    if (typeof expiry !== 'number' || !Number.isSafeInteger(expiry)) return null;
    deadline = Math.min(started + 15 * 60 * 1000, expiry);
    if (now >= deadline) return null;
  }
  const user = await db.user.findFirst({
    where: {
      id: sub,
      isActive: true,
      sessionVersion: version,
      mustChangePassword: restricted,
      temporaryPasswordExpiresAt: null,
      activationTokenHash: null,
      activationExpiresAt: null,
    },
    select: { id: true, name: true, email: true, role: true },
  });
  // A database wait can cross the original session or credential deadline.
  if (!user || (at ?? Date.now()) >= deadline) return null;
  const expires = new Date(deadline).toISOString();
  if (restricted)
    return {
      purpose: 'PASSWORD_CHANGE' as const,
      id: sub,
      version,
      deadline,
      expires,
      user: undefined,
    };
  return { purpose: 'NORMAL' as const, user, version, deadline, expires };
}
