import type { Prisma, User } from '@/generated/prisma/client';

// SQLite stores both legacy Z and Prisma +00:00 dates as text. Compare instants
// inside the same write transaction as the conditional update on both providers.
export async function matchesUpdatedAt(tx: Prisma.TransactionClient, id: string, expected: Date) {
  const current = await tx.user.findUnique({ where: { id }, select: { updatedAt: true } });
  return current?.updatedAt.getTime() === expected.getTime();
}

// A consumed credential changes the expiry without changing updatedAt.
type State = Pick<
  User,
  'id' | 'isActive' | 'mustChangePassword' | 'updatedAt' | 'temporaryPasswordExpiresAt'
>;
export function reissueRevision(user: State, actorId: string) {
  if (user.id === actorId || !user.isActive || !user.mustChangePassword) return null;
  return revisionOf(user);
}
export function revisionOf(user: Pick<State, 'updatedAt' | 'temporaryPasswordExpiresAt'>) {
  return user.updatedAt.getTime() + ':' + (user.temporaryPasswordExpiresAt?.getTime() ?? 'used');
}
