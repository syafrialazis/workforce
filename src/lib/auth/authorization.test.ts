import { historicalPerformance } from '@/lib/dashboard/history';
import Dashboard from '@/app/(protected)/dashboard/page';
import { overview } from '@/lib/dashboard/queries';
import { it, expect, vi } from 'vitest';
import { getServerSession } from 'next-auth';
import {
  requirePasswordChange,
  requireUser,
  getCurrentUser,
  evidenceActor,
  requireAdministrator,
  requireWorker,
  requireReviewer,
  requireAssignee,
} from './authorization';
import { listUsers, userDetails, userSummary } from '@/lib/users/queries';
import { administer } from '@/lib/users/administration';
import { issueCredential } from '@/lib/users/mutations';

vi.mock('server-only', () => ({}));
vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('./config', () => ({ options: {}, serverSession: vi.fn() }));
vi.mock('@/lib/db', () => ({ db: {} }));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));

const roleGuards = {
  ADMIN: requireAdministrator,
  WORKER: requireWorker,
  REVIEWER: requireReviewer,
};

it.each(['ADMIN', 'WORKER', 'REVIEWER'] as const)(
  'passes the original %s grant only to eligible role and assignment guards',
  async (role) => {
    const grant = { id: 'actor', version: 7, deadline: Date.now() + 60000 };
    vi.mocked(getServerSession).mockResolvedValue({
      purpose: 'NORMAL',
      deadline: grant.deadline,
      version: grant.version,
      expires: new Date(grant.deadline).toISOString(),
      user: { role, id: grant.id, email: 'actor@example.org', name: 'Actor' },
    });
    for (const [required, guard] of Object.entries(roleGuards)) {
      if (required === role) await expect(guard()).resolves.toEqual(grant);
      else await expect(guard()).rejects.toThrow(/^\/dashboard$/);
    }
    if (role === 'ADMIN') await expect(requireAssignee()).rejects.toThrow(/^\/dashboard$/);
    else await expect(requireAssignee()).resolves.toEqual({ ...grant, role });
  },
);

it('requires sign-in before granting a role or assignment identity', async () => {
  vi.mocked(getServerSession).mockResolvedValue(null);
  for (const guard of [...Object.values(roleGuards), requireAssignee]) {
    await expect(guard()).rejects.toThrow(/^\/login$/);
  }
});

it.each([
  ['ADMIN', '/dashboard/operations'],
  ['WORKER', '/my-work'],
  ['REVIEWER', '/my-reviews'],
] as const)('lands %s on its own protected page', async (role, path) => {
  vi.mocked(getServerSession).mockResolvedValue({
    purpose: 'NORMAL',
    deadline: Date.now() + 60000,
    expires: '',
    version: 1,
    user: { role, id: 'test', email: 'test@example.org', name: 'Test' },
  });
  if (role !== 'ADMIN')
    await expect(historicalPerformance('2026-12')).rejects.toThrow('/dashboard');
  await expect(Dashboard()).rejects.toThrow(path);
  if (role !== 'ADMIN') await expect(overview()).rejects.toThrow(/^\/dashboard$/);
});

it('limits binary evidence routes to normal, unexpired worker sessions', async () => {
  const session = vi.mocked(getServerSession);
  session.mockResolvedValue(null);
  expect(await evidenceActor()).toBeNull();
  const deadline = Date.now() + 60000;
  for (const role of ['REVIEWER', 'ADMIN', 'WORKER'] as const) {
    const user = { role, id: 'test', email: 'worker@example.org', name: 'Worker' };
    session.mockResolvedValue({ purpose: 'NORMAL', deadline, expires: '', user, version: 3 });
    expect(await evidenceActor()).toEqual(
      role === 'WORKER' ? { id: 'test', deadline, version: 3 } : null,
    );
    expect(await evidenceActor('REVIEWER')).toEqual(
      role === 'REVIEWER' ? { id: 'test', deadline, version: 3 } : null,
    );
    expect(await evidenceActor('ADMIN')).toEqual(
      role === 'ADMIN' ? { id: 'test', deadline, version: 3 } : null,
    );
    session.mockResolvedValue({ purpose: 'NORMAL', deadline: 0, expires: '', user });
    expect(await evidenceActor()).toBeNull();
    expect(await evidenceActor('REVIEWER')).toBeNull();
    expect(await evidenceActor('ADMIN')).toBeNull();
  }
});

it('denies every directory query and normal identity lookup during mandatory change', async () => {
  vi.mocked(getServerSession).mockResolvedValue({
    purpose: 'PASSWORD_CHANGE',
    deadline: Date.now() + 900000,
    expires: '',
    user: { role: 'ADMIN', id: 'test', email: 'test@example.org', name: 'Test' },
  });
  expect(await evidenceActor()).toBeNull();
  expect(await evidenceActor('ADMIN')).toBeNull();
  expect(await evidenceActor('REVIEWER')).toBeNull();
  for (const call of [
    ...Object.values(roleGuards),
    requireAssignee,
    () => administer({}),
    getCurrentUser,
    requireUser,
    userSummary,
    () => listUsers({}),
    () => userDetails('test'),
    () => issueCredential({ kind: 'create', input: {} }, undefined),
    ...(['activate', 'reset'] as const).map(
      (kind) => () => issueCredential({ kind, input: {} }, undefined),
    ),
    () => issueCredential({ kind: 'reissue', input: {} }, undefined),
  ]) {
    await expect(call()).rejects.toThrow('/change-password');
  }
});
it('blocks anonymous and non-admin issuance before processing input', async () => {
  for (const kind of ['create', 'reissue', 'activate', 'reset'] as const) {
    const issue = () => issueCredential({ kind, input: {} }, undefined);
    vi.mocked(getServerSession).mockResolvedValue(null);
    await expect(issue()).rejects.toThrow('/login');
    await expect(administer({})).rejects.toThrow('/login');
    for (const role of ['WORKER', 'REVIEWER'] as const) {
      vi.mocked(getServerSession).mockResolvedValue({
        purpose: 'NORMAL',
        deadline: Date.now() + 60000,
        expires: '',
        user: { role, id: 'test', email: 'test@example.org', name: 'Test' },
      });
      await expect(issue()).rejects.toThrow(/^\/dashboard$/);
      await expect(administer({})).rejects.toThrow(/^\/dashboard$/);
    }
  }
});
it('rejects anonymous and normal sessions at the password change guard', async () => {
  vi.mocked(getServerSession).mockResolvedValue(null);
  await expect(requirePasswordChange()).rejects.toThrow('/login');
  vi.mocked(getServerSession).mockResolvedValue({
    purpose: 'NORMAL',
    deadline: Date.now() + 1000,
    expires: '',
  });
  await expect(requirePasswordChange()).rejects.toThrow(/^\/dashboard$/);
});
