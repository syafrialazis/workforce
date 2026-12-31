import { expect, vi } from 'vitest';
import type { PrismaClient, Role } from '@/generated/prisma/client';
import { testOnProviders } from '@/lib/test-providers';
import { readSession } from './session';

let db: PrismaClient;
let token: Parameters<typeof readSession>[1] | null;
vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({
  get db() {
    return db;
  },
}));
vi.mock('next-auth', () => ({ getServerSession: () => (token ? readSession(db, token) : null) }));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));

testOnProviders(
  'limits account, order and export access to authorized sessions',
  async (client) => {
    db = client;
    token = null;
    const origin = 'https://example.org';
    vi.stubEnv('NEXTAUTH_URL', origin);
    vi.stubEnv('NEXTAUTH_SECRET', 'a'.repeat(64));
    vi.stubEnv('LOGIN_THROTTLE_SECRET', 'b'.repeat(64));
    // Load the real authorization checks after setting the isolated auth configuration.
    const { listUsers } = await import('@/lib/users/queries');
    const { myWorkDetails, availableWorkDetails } = await import('@/lib/work-orders/queries');
    const register = await import('@/lib/work-orders/register');
    const { POST } = await import('@/app/api/work-orders/export/route');
    const title = 'Private meter inspection';
    const download = (source = origin) =>
      POST(
        new Request(origin + '/api/work-orders/export', {
          method: 'POST',
          headers: { origin: source, 'content-type': 'application/json' },
          body: JSON.stringify({ format: 'register', search: title }),
        }),
      );
    async function denied(message = 'Administrator access required.') {
      const response = await download();
      expect(response.status).toBe(403);
      expect(response.headers.get('cache-control')).toContain('no-store');
      expect(response.headers.has('content-disposition')).toBe(false);
      expect(response.headers.has('x-export-count')).toBe(false);
      expect(await response.json()).toEqual({ error: message });
    }
    async function account(name: string, role: Role, mustChangePassword = false) {
      const user = await db.user.create({
        data: {
          name,
          role,
          email: name + '@privacy.invalid',
          passwordHash: 'private-test-hash',
          mustChangePassword,
        },
      });
      return { sub: user.id, version: user.sessionVersion, started: Date.now(), purpose: 'NORMAL' };
    }
    const admin = await account('owner', 'ADMIN');
    const worker = await account('assigned', 'WORKER');
    const other = await account('other', 'WORKER');
    const reviewer = await account('review', 'REVIEWER');
    const restricted = await account('restricted', 'ADMIN', true);
    const attribution = { createdBy: admin.sub, updatedBy: admin.sub };
    const version = await db.workOrderTemplateVersion.create({
      data: {
        template: { create: { ...attribution, publishedNameKey: 'privacy check' } },
        publisher: { connect: { id: admin.sub } },
        name: 'Privacy check',
        version: 1,
        definition: { fields: [] },
      },
    });
    const now = new Date();
    const { id } = await db.workOrder.create({
      data: {
        ...attribution,
        title,
        referenceNumber: 'WO-202510-650001',
        templateVersionId: version.id,
        status: 'PUBLISHED',
        publishedAt: now,
        firstPublishedAt: now,
        assignedToId: worker.sub,
        claimedAt: now,
        instructions: 'Private directions',
        latitude: 0,
        longitude: 0,
      },
    });
    await denied();
    await expect(listUsers({})).rejects.toThrow('/login');
    token = { ...admin, started: Date.now() - 7200000 };
    await denied();
    token = { ...restricted, purpose: 'PASSWORD_CHANGE', credentialExpiry: Date.now() + 60000 };
    await denied();
    await expect(listUsers({})).rejects.toThrow('/change-password');
    for (const session of [worker, other, reviewer]) {
      token = session;
      await denied();
      await expect(listUsers({})).rejects.toThrow('/dashboard');
    }
    await expect(myWorkDetails(id)).rejects.toThrow('/dashboard');
    token = other;
    expect(await myWorkDetails(id)).toBeNull();
    expect(await availableWorkDetails(id)).toBeNull();
    token = worker;
    expect(await myWorkDetails(id)).toMatchObject({
      id,
      title,
      instructions: 'Private directions',
    });
    token = admin;
    const directory = await listUsers({ search: '@privacy.invalid' });
    expect(directory.total).toBe(5);
    expect(JSON.stringify(directory)).not.toMatch(
      /private-test-hash|passwordHash|activationTokenHash/,
    );
    expect((await download('https://other.invalid')).status).toBe(403);
    const allowed = await download();
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('x-export-count')).toBe('1');
    expect(allowed.headers.get('cache-control')).toBe('private, no-store');

    // Revoke after the real workbook has been generated, before the route releases it.
    const generate = register.exportRegister;
    const spy = vi.spyOn(register, 'exportRegister').mockImplementationOnce(async (...args) => {
      const workbook = await generate(...args);
      await db.user.update({ where: { id: admin.sub }, data: { isActive: false } });
      return workbook;
    });
    try {
      await denied('Please sign in again.');
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
    await db.user.update({ where: { id: admin.sub }, data: { isActive: true } });
    await denied();
    await expect(listUsers({})).rejects.toThrow('/login');
  },
);
