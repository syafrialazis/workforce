import { afterAll, beforeAll, it, expect, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { POST } from '@/app/api/activation/[operation]/route';
import { testDatabase } from '@/lib/test-database';
import { authenticate } from './credentials';
import { listUsers, userDetails } from '@/lib/users/queries';
import * as smtp from '@/lib/email/smtp';
import { SMTPClient } from 'emailjs';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({
  get db() {
    return db;
  },
}));
vi.mock('./authorization', () => ({
  getCurrentUser: async () => actor,
  requireAdministrator: async () => actor,
  requireRole: async () => actor,
}));
const { db, close } = testDatabase();
const actor = { role: 'ADMIN', id: crypto.randomUUID(), version: 0, deadline: Date.now() + 600000 };
const origin = 'https://workforce.example.org';
const secret = randomBytes(32).toString('hex');
const input = { name: 'New account', email: 'invite@example.org', role: 'WORKER' };
beforeAll(async () => {
  vi.stubEnv('NEXTAUTH_URL', origin);
  vi.stubEnv('NEXTAUTH_SECRET', randomBytes(32).toString('hex'));
  vi.stubEnv('LOGIN_THROTTLE_SECRET', secret);
  vi.stubEnv('USER_EMAIL_DOMAIN', '');
  vi.stubEnv('SMTP_ENABLED', 'false');
  await db.user.create({
    data: {
      id: actor.id,
      name: 'Operator',
      role: 'ADMIN',
      email: 'admin@example.org',
      passwordHash: 'unused',
    },
  });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await close();
});
function post(operation: string, body: unknown, source = origin, type = 'application/json') {
  const request = new Request('https://internal.invalid/api/activation/' + operation, {
    method: 'POST',
    headers: { origin: source, 'Content-Type': type },
    body: JSON.stringify(body),
  });
  return POST(request, { params: Promise.resolve({ operation }) });
}
it('rejects foreign origins, non-JSON requests, oversized bodies and reset requests', async () => {
  expect((await post('issue', {}, 'https://untrusted.invalid')).status).toBe(403);
  expect((await post('complete', {}, '')).status).toBe(403);
  expect((await post('validate', {}, origin, 'text/plain')).status).toBe(415);
  expect((await post('complete', { token: 'x'.repeat(5000) })).status).toBe(413);
  expect((await post('issue', { kind: 'reset', input })).status).toBe(400);
  expect((await post('validate', { token: 'bad' })).status).toBe(400);
});
it('rejects non-admin issuance', async () => {
  try {
    for (const role of ['WORKER', 'REVIEWER']) {
      actor.role = role;
      expect((await post('issue', { kind: 'create', input })).status).toBe(403);
    }
  } finally {
    actor.role = 'ADMIN';
  }
});
it('uses configured origin, validates without consuming, rotates, completes and requires normal login', async () => {
  const response = await post('issue', { kind: 'create', input });
  expect(response.headers.get('cache-control')).toBe('no-store');
  const { delivery } = await response.json();
  expect(Object.keys(delivery).sort()).toEqual(['email', 'expires', 'link', 'name', 'role']);
  const url = new URL(delivery.link);
  expect(url.origin).toBe(origin);
  expect(url.pathname + url.search).toBe('/change-password?setup=1');
  const token = url.hash.slice(1);
  const list = await listUsers({ search: input.email });
  const id = list.rows[0]!.id;
  expect(list.setup[id]).toBe('Activation pending');
  const details = await userDetails(id);
  expect(details?.credentialStatus).toBe('Activation pending');
  expect(details).not.toHaveProperty('activationTokenHash');
  for (let i = 0; i < 2; i++)
    expect(await (await post('validate', { token })).json()).toBe('valid');
  const replacement = await post('issue', {
    kind: 'reissue',
    input: { id, revision: list.eligible[id] },
  });
  const fresh = new URL((await replacement.json()).delivery.link).hash.slice(1);
  expect(await (await post('validate', { token })).json()).toBe('invalid');
  const password = randomBytes(24).toString('hex');
  const complete = () => post('complete', { token: fresh, password, confirmation: password });
  expect(await (await complete()).json()).toBe('changed');
  expect(await (await complete()).json()).toBe('invalid');
  expect((await userDetails(id))?.credentialStatus).toBe('Established');
  expect((await authenticate(db, { email: input.email, password }, secret))?.purpose).toBe(
    'NORMAL',
  );
});
it('preserves an account on SMTP failure, rotates on retry and leaves the latest link usable at the limit', async () => {
  const email = 'smtp@example.org';
  const create = { kind: 'create', method: 'email', input: { ...input, email } };
  const transport = vi
    .spyOn(SMTPClient.prototype, 'sendAsync')
    .mockRejectedValueOnce(new Error('timeout'))
    .mockImplementation(async (mail) => mail);
  const settings = vi.spyOn(smtp, 'emailConfig');
  try {
    expect(await (await post('issue', create)).json()).toMatchObject({ ok: false });
    expect(await db.user.count({ where: { email } })).toBe(0);
    settings.mockReturnValue({
      status: 'ready',
      settings: {
        SMTP_USER: 'user',
        SMTP_PASSWORD: 'secret',
        SMTP_HOST: 'relay.example.org',
        SMTP_SECURITY: 'tls',
        SMTP_PORT: 465,
        SMTP_FROM_ADDRESS: 'sender@example.org',
      },
    });
    expect(await (await post('issue', create)).json()).toEqual({
      ok: true,
      submission: 'unconfirmed',
    });
    const first = await db.user.findUniqueOrThrow({ where: { email } });
    const resend = async (method = 'email') => {
      const list = await listUsers({ search: email });
      return (
        await post('issue', {
          kind: 'reissue',
          method,
          input: { id: first.id, revision: list.eligible[first.id] },
        })
      ).json();
    };
    for (let i = 0; i < 4; i++)
      expect(await resend()).toEqual({ ok: true, submission: 'accepted' });
    const tokens = transport.mock.calls.map(([mail]) => mail.text!.split('#')[1]!.slice(0, 43));
    expect(new Set(tokens).size).toBe(5);
    expect(await resend()).toMatchObject({ ok: false, message: expect.stringContaining('limit') });
    expect(transport).toHaveBeenCalledTimes(5);
    expect(await (await post('validate', { token: tokens[0] })).json()).toBe('invalid');
    expect(await (await post('validate', { token: tokens[4] })).json()).toBe('valid');
    expect((await resend('link')).delivery.link).toContain(origin);
    expect(await (await post('validate', { token: tokens[4] })).json()).toBe('invalid');
    expect(await db.user.count({ where: { email } })).toBe(1);
  } finally {
    settings.mockRestore();
    transport.mockRestore();
  }
});
it('shows expired invitations without disclosing digests', async () => {
  const email = 'expired@example.org';
  const result = await post('issue', { kind: 'create', input: { ...input, email } });
  const token = new URL((await result.json()).delivery.link).hash.slice(1);
  const user = await db.user.update({
    where: { email },
    data: { activationExpiresAt: new Date(0) },
  });
  const list = await listUsers({ search: email });
  expect(list.setup[user.id]).toBe('Invitation expired');
  expect((await userDetails(user.id))?.credentialStatus).toBe('Invitation expired');
  expect(JSON.stringify(list).includes(user.activationTokenHash!)).toBe(false);
  expect(await (await post('validate', { token })).json()).toBe('invalid');
});
