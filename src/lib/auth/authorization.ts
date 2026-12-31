import 'server-only';
import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import type { Role } from '@/generated/prisma/client';
import { options, serverSession } from './config';
import { allowed } from './session';

import { cache } from 'react';
// Only the server-side callback receives the restricted grant's version and ID.
const currentSession = cache(() =>
  getServerSession({ ...options, callbacks: { ...options.callbacks, session: serverSession } }),
);
export async function getCurrentUser() {
  const session = await currentSession();
  if (session?.purpose === 'PASSWORD_CHANGE') redirect('/change-password');
  return session?.user ?? null;
}
export async function requirePasswordChange() {
  const session = await currentSession();
  if (!session) redirect('/login');
  if (session.purpose !== 'PASSWORD_CHANGE') redirect('/dashboard');
  return { ...session, remainingMs: Math.max(0, session.deadline - Date.now()) };
}
async function normalSession() {
  const session = await currentSession();
  if (!session) redirect('/login');
  if (session.purpose === 'PASSWORD_CHANGE') redirect('/change-password');
  return session;
}
export async function requireUser() {
  const session = await normalSession();
  return { user: session.user, remainingMs: Math.max(0, session.deadline - Date.now()) };
}
export async function requireRole(roles: readonly Role[]) {
  const { user } = await requireUser();
  if (!allowed(user.role, roles)) redirect('/dashboard');
  return user;
}

// Keep the authenticated version server-side for authorization at commit time.
export async function requireAdministrator() {
  const session = await normalSession();
  if (!allowed(session.user.role, ['ADMIN'])) redirect('/dashboard');
  return { id: session.user.id, version: session.version, deadline: session.deadline };
}

export async function requireWorker() {
  const session = await normalSession();
  if (!allowed(session.user.role, ['WORKER'])) redirect('/dashboard');
  return { id: session.user.id, version: session.version, deadline: session.deadline };
}

export async function requireReviewer() {
  const session = await normalSession();
  if (!allowed(session.user.role, ['REVIEWER'])) redirect('/dashboard');
  return { id: session.user.id, version: session.version, deadline: session.deadline };
}

export async function requireAssignee() {
  const session = await normalSession();
  const { id, role } = session.user;
  if (role !== 'WORKER' && role !== 'REVIEWER') redirect('/dashboard');
  return { id, role, version: session.version, deadline: session.deadline };
}

// Binary routes must return an HTTP error instead of redirecting to an HTML page.
export async function evidenceActor(role: 'WORKER' | 'REVIEWER' | 'ADMIN' = 'WORKER') {
  const session = await currentSession();
  if (
    !session ||
    session.purpose !== 'NORMAL' ||
    session.user.role !== role ||
    Date.now() >= session.deadline
  )
    return null;
  return { id: session.user.id, version: session.version, deadline: session.deadline };
}
