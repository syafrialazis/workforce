import { z } from 'zod';
import { db } from '@/lib/db';
import { authEnvironment } from '@/lib/auth/environment';
import { getCurrentUser } from '@/lib/auth/authorization';
import { validateActivation, completeActivation } from '@/lib/auth/activation';
import { issueCredential } from '@/lib/users/mutations';
import { emailConfig, sendInvitation } from '@/lib/email/smtp';

const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const validation = z.strictObject({ token });
const completion = validation.extend({
  password: z.string().max(256),
  confirmation: z.string().max(256),
});
const issuance = z.strictObject({
  method: z.enum(['email', 'link']).default('link'),
  kind: z.enum(['create', 'activate', 'reissue']),
  input: z.record(z.string(), z.unknown()),
  password: z.string().max(256).optional(),
});

function reply(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}

export async function POST(request: Request, context: { params: Promise<{ operation: string }> }) {
  const { operation } = await context.params;
  const env = authEnvironment.parse(process.env);
  if (request.headers.get('origin') !== env.NEXTAUTH_URL) return reply('forbidden', 403);
  if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json')
    return reply('invalid', 415);
  // A fixed limit applies even to streamed requests with no Content-Length.
  const reader = request.body?.getReader();
  if (!reader) return reply('invalid', 400);
  let body: unknown;
  try {
    const bytes = new Uint8Array(4096);
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) {
        void reader.cancel();
        return reply('invalid', 413);
      }
      bytes.set(value, size);
      size += value.length;
    }
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)));
  } catch {
    return reply('invalid', 400);
  }
  try {
    if (operation === 'issue') {
      const actor = await getCurrentUser();
      if (actor?.role !== 'ADMIN') return reply('forbidden', actor ? 403 : 401);
      const parsed = issuance.safeParse(body);
      if (!parsed.success) return reply('invalid', 400);
      const { kind, input, password, method } = parsed.data;
      const config = emailConfig();
      if (method === 'email' && config.status !== 'ready')
        return reply({
          ok: false,
          message: 'Email is unavailable. Choose a manual method or check SMTP settings.',
        });
      const result = await issueCredential({ kind, input }, password, method);
      if (!result.ok) return reply(result);
      const { token, ...details } = result.delivery;
      const link = env.NEXTAUTH_URL + '/change-password?setup=1#' + token;
      if (method === 'email') {
        // The account transaction has committed. Never return an emailed credential to the browser.
        const submission =
          config.status === 'ready'
            ? await sendInvitation(config.settings, details, link)
            : 'unavailable';
        console.info('Activation email submission', submission);
        return reply({ ok: true, submission });
      }
      return reply({
        ok: true,
        delivery: { ...details, link },
      });
    }
    if (operation === 'validate') {
      const input = validation.safeParse(body);
      if (!input.success) return reply('invalid', 400);
      const status = await validateActivation(db, input.data.token, env.LOGIN_THROTTLE_SECRET);
      return reply(status, status === 'limited' ? 429 : 200);
    }
    if (operation === 'complete') {
      const input = completion.safeParse(body);
      if (!input.success) return reply('invalid', 400);
      const { token, password, confirmation } = input.data;
      const status = await completeActivation(
        db,
        token,
        password,
        confirmation,
        env.LOGIN_THROTTLE_SECRET,
      );
      return reply(status, status === 'limited' ? 429 : 200);
    }
    return reply('invalid', 404);
  } catch {
    return reply('unavailable', 503);
  }
}
