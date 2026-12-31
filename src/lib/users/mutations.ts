import 'server-only';
import { z } from 'zod';
import { Prisma } from '@/generated/prisma/client';
import { db } from '@/lib/db';
import { requireAdministrator } from '@/lib/auth/authorization';
import { administratorWrite } from '@/lib/auth/administrator-write';
import { administratorWhere } from '@/lib/auth/session';
import { verifyPassword, withPasswordCapacity } from '@/lib/auth/password';
import { reserve, throttleKey } from '@/lib/auth/throttle';
import { generateTemporaryPassword } from '@/lib/auth/temporary-password';
import { generateActivation } from '@/lib/auth/activation';
import { emailConfig, sendInvitation } from '@/lib/email/smtp';
import { authEnvironment } from '@/lib/auth/environment';
import { previewUsers } from './import/preview';
import { readUserWorkbook } from './import/workbook';
import { configuredEmailDomain } from '@/lib/operational-settings';
import { newAccount, type AccountInput } from './validation';
import { matchesUpdatedAt, reissueRevision, revisionOf } from './issuance';

export type Delivery = AccountInput & { password: string; expires: Date };
type Failure = { ok: false; message: string; field?: 'email' | 'password' };
type Result = { ok: true; delivery: Delivery } | Failure;
type Invitation = { ok: true; delivery: AccountInput & { token: string; expires: Date } } | Failure;
const conflict: Failure = {
  ok: false,
  message: 'This account changed or is no longer eligible. Refresh the user list.',
};
const denied: Failure = { ok: false, message: 'Your access changed. Sign in again.' };
const mailLimited: Failure = {
  ok: false,
  message: 'Email limit reached. Try again in 15 minutes or generate a manual link.',
};
const accountReference = z.strictObject({ id: z.uuid(), revision: z.string().min(1).max(64) });
type Request =
  { kind: 'create'; input: unknown } | { kind: 'reissue' | 'activate' | 'reset'; input: unknown };
const publicFields = { name: true, email: true, role: true } as const;

export async function verifyAdministrator(
  hash: string,
  email: string,
  password: unknown,
  secret: string,
) {
  if (typeof password !== 'string' || !password || password.length > 256) return false;
  const key = throttleKey(email, secret);
  return withPasswordCapacity(async () => {
    if (!(await reserve(db, key))) return false;
    if (!(await verifyPassword(hash, password))) return false;
    await db.loginThrottle.deleteMany({ where: { key } });
    return true;
  });
}

type Actor = Awaited<ReturnType<typeof requireAdministrator>>;

export function issueCredential(request: Request, password: unknown): Promise<Result>;
export function issueCredential(
  request: Request,
  password: unknown,
  method: 'link' | 'email',
): Promise<Invitation>;
export async function issueCredential(
  request: Request,
  password: unknown,
  method?: 'link' | 'email',
): Promise<Result | Invitation> {
  return issue(request, password, method);
}

// Only the import loop can supply an already verified administrator.
async function issue(
  request: Request,
  password: unknown,
  method?: 'link' | 'email',
  verified?: Actor,
): Promise<Result | Invitation> {
  const actor = verified ?? (await requireAdministrator());
  if (method && request.kind === 'reset') return conflict;
  try {
    const secret = process.env.LOGIN_THROTTLE_SECRET;
    if (!secret) throw new Error('Missing throttle configuration');
    const actorWhere = administratorWhere(actor);
    const expectedActive = request.kind !== 'activate';
    let account: AccountInput;
    let target: { id: string; version: number; updatedAt: Date } | undefined;
    if (request.kind === 'create') {
      const parsed = newAccount(configuredEmailDomain()).safeParse(request.input);
      if (!parsed.success)
        return { ok: false, message: 'Check the full name, email domain and role.' };
      account = parsed.data;
    } else {
      const parsed = accountReference.safeParse(request.input);
      if (!parsed.success) return conflict;
      const user = await db.user.findUnique({
        where: { id: parsed.data.id },
        select: {
          ...publicFields,
          id: true,
          isActive: true,
          mustChangePassword: true,
          temporaryPasswordExpiresAt: true,
          updatedAt: true,
          sessionVersion: true,
        },
      });
      if (!user || user.id === actor.id || revisionOf(user) !== parsed.data.revision)
        return conflict;

      if (user.isActive !== expectedActive) return conflict;
      if (request.kind === 'reset' && (user.mustChangePassword || user.temporaryPasswordExpiresAt))
        return conflict;
      if (request.kind === 'reissue' && !reissueRevision(user, actor.id)) return conflict;
      account = { name: user.name, email: user.email, role: user.role };
      target = { id: user.id, version: user.sessionVersion, updatedAt: user.updatedAt };
    }
    if (request.kind === 'reset' || (account.role === 'ADMIN' && !verified)) {
      const current = await db.user.findFirst({
        where: actorWhere,
        select: { passwordHash: true, email: true },
      });
      if (!current) return denied;
      if (!(await verifyAdministrator(current.passwordHash, current.email, password, secret)))
        return {
          ok: false,
          field: 'password',
          message: 'Unable to verify your password. Check it or try again later.',
        };
    }
    const issued = method ? await generateActivation() : await generateTemporaryPassword();
    const { credentials } = issued;
    const committed = await administratorWrite(db, actor, denied, async (tx) => {
      let accountId: string;
      if (target) {
        accountId = target.id;
        if (!(await matchesUpdatedAt(tx, target.id, target.updatedAt))) return conflict;
        const changed = await tx.user.updateMany({
          where: {
            id: target.id,
            sessionVersion: target.version,
            isActive: expectedActive,
            role: account.role,
            email: account.email,
          },
          data: {
            ...credentials,
            isActive: true,
            updatedBy: actor.id,
            updatedAt: new Date(Math.max(Date.now(), target.updatedAt.getTime() + 1)),
          },
        });
        if (changed.count !== 1) return conflict;
        await tx.loginThrottle.deleteMany({ where: { key: throttleKey(account.email, secret) } });
      } else {
        const created = await tx.user.create({
          data: { ...account, ...credentials, createdBy: actor.id, updatedBy: actor.id },
          select: { id: true },
        });
        accountId = created.id;
      }
      // Roll back the replacement too, so a throttled resend leaves the current link usable.
      if (
        method === 'email' &&
        !(await reserve(tx, throttleKey('activation:email:' + accountId, secret)))
      )
        throw mailLimited;
      return null;
    });
    if (committed) return committed;
    console.info('Account credential issued', request.kind);
    if ('token' in issued)
      return {
        ok: true,
        delivery: {
          ...account,
          token: issued.token,
          expires: issued.credentials.activationExpiresAt,
        },
      };
    return {
      ok: true,
      delivery: {
        ...account,
        password: issued.password,
        expires: issued.credentials.temporaryPasswordExpiresAt,
      },
    };
  } catch (error) {
    if (error === mailLimited) return mailLimited;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      return {
        ok: false,
        field: 'email',
        message: 'An account with this email address already exists.',
      };
    console.error(
      'Account issuance failed',
      request.kind,
      error instanceof Prisma.PrismaClientKnownRequestError ? error.code : 'unavailable',
    );
    return {
      ok: false,
      message: 'Unable to complete this operation. Refresh the account list before retrying.',
    };
  }
}

export async function importUsers(
  file: Buffer,
  selected: number[],
  password: string,
  signal: AbortSignal,
) {
  const actor = await requireAdministrator();
  const env = authEnvironment.parse(process.env);
  const config = emailConfig();
  if (config.status !== 'ready')
    return { error: 'Configure activation email before importing.', status: 503 };
  const secret = env.LOGIN_THROTTLE_SECRET;
  if (!(await reserve(db, throttleKey('users:import:' + actor.id, secret))))
    return { error: 'Import limit reached. Try again in 15 minutes.', status: 429 };
  const rows = await previewUsers(await readUserWorkbook('users.xlsx', file));
  for (const row of rows) {
    if (!row.issues.length && !selected.includes(row.rowNumber))
      row.issues.push('Not included in the confirmed preview.');
  }
  const current = await db.user.findFirst({
    where: administratorWhere(actor),
    select: { email: true, passwordHash: true },
  });
  if (!current || Date.now() >= actor.deadline) return { error: denied.message, status: 403 };
  if (!(await verifyAdministrator(current.passwordHash, current.email, password, secret)))
    return { error: 'Unable to verify your password. Check it or try again later.', status: 403 };

  let stopped = false;
  const results = [];
  for (const row of rows) {
    let warning = '';
    if (!row.issues.length) {
      if (stopped || signal.aborted || Date.now() >= actor.deadline) {
        row.issues.push('Import stopped. Sign in again and review the directory.');
      } else {
        const { name, email, role } = row;
        const result = await issue(
          { kind: 'create', input: { name, email, role } },
          undefined,
          'email',
          actor,
        );
        if (!result.ok) {
          stopped = result === denied;
          row.issues.push(result.message);
        } else if ('token' in result.delivery) {
          const link = env.NEXTAUTH_URL + '/change-password?setup=1#' + result.delivery.token;
          const submission = await sendInvitation(config.settings, { name, email }, link).catch(
            () => 'unconfirmed',
          );
          if (submission !== 'accepted')
            warning =
              'Email submission was not confirmed. Reissue the invitation from the directory.';
        }
      }
    }
    results.push({ ...row, warning });
  }
  return { rows: results, status: 200 };
}
