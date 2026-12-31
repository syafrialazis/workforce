# Authentication security

The [completed work order PDF](../features/completed-work-order-pdf.md) endpoint requires a same-origin administrator POST. It checks the normal session on arrival and rechecks the active administrator, session version and absolute deadline after waiting and before delivery. Downloads are private and must not be cached.

For local device testing, see [LAN development over HTTPS](lan-development.md). Keep the same authentication and origin checks in both development modes.

## Deployment

Run one Node.js application behind the VPN gateway with PostgreSQL 17 or local-disk SQLite. Follow the [self-hosting guide](../deployment/README.md). Terminate HTTPS at a trusted reverse proxy and prevent direct access to the application port. Restrict hostnames and request sizes at the proxy. Set NEXTAUTH_URL to the exact HTTPS origin without a trailing slash. Plain HTTP is allowed only for localhost and 127.0.0.1.

Generate NEXTAUTH_SECRET and LOGIN_THROTTLE_SECRET independently with a cryptographically secure generator (32 bytes each, encoded as 64 lowercase hex digits). Store these privately in the server environment. For fresh local setup only, after copying .env.example with both placeholder values still empty, the following PowerShell command fills the two blanks without displaying secrets.

```powershell
@'
const fs = require('node:fs');
const crypto = require('node:crypto');
const text = fs.readFileSync('.env', 'utf8');
const updated = text.replace(/^(NEXTAUTH_SECRET|LOGIN_THROTTLE_SECRET)=""(?=\r?$)/gm,
  (_, key) => key + '=' + crypto.randomBytes(32).toString('hex'));
if (updated !== text) fs.writeFileSync('.env', updated);
'@ | node
```

Use different secrets for deployment. Rotating NEXTAUTH_SECRET invalidates all cookies. Rotating LOGIN_THROTTLE_SECRET resets effective throttle keys. Restrict filesystem access to .env, server artifacts, database and backups. The [ignore rules](../../.gitignore) cover local environment files and standard SQLite filenames under prisma. They cannot protect previously tracked files or remove historical copies. Never share these files.

## Account lifecycle

### SMTP invitations

Only enable SMTP with a trusted relay and verified recipient addresses. The server sends one activation link and never a temporary password. The mailbox and any forwarding or security service processing the link must be trusted. Keep SMTP debug output, body logging and link tracking disabled. Only a fixed submission status is logged. See [account activation](../features/account-activation.md) for TLS settings, resend limits and recovery.

### Manual activation links

Use the exact NEXTAUTH_URL origin for User Management and password setup. The server accepts same-origin JSON POST requests only, with a 4 KiB body limit. The issue operation requires administrator authorization. Validation and completion rely on the invitation token and do not create sessions. Keep request and response bodies out of proxy logs and monitoring. The URL fragment is stripped in the browser. Anyone who obtains the original link can establish the password until consumption, replacement or expiration. Confirm the delivery channel preserves fragments.

### Temporary credentials

The table below applies when both activation fields are empty. A pending [activation link](../features/account-activation.md) blocks password login and restricted grants. The link and temporary password are mutually exclusive. Deactivation, email changes and role changes revoke pending setup credentials. Reissue after a change if needed.

Temporary credentials contain 18 random bytes encoded as 24 Base64URL characters. The server helper returns the plaintext separately from the database fields. Never persist or log the plaintext. The issuance sheet displays the password once for up to five minutes. Use a secure delivery channel and clear clipboard copies afterward.

Only administrators with a normal session can issue credentials. Issuing credentials for another administrator requires verification of the acting administrator password using the existing login throttle. Resetting any established password requires administrator verification. Reissue only for another active account awaiting a mandatory change, including after resets and reactivation. Replacement invalidates previous credentials and restricted grants and clears the target login throttle in the same transaction. If delivery fails, reissue the credential.

| Mandatory change | Temporary expiry | Interpretation                        |
| ---------------- | ---------------- | ------------------------------------- |
| No               | Empty            | Permanent credential                  |
| No               | Present          | Invalid state, deny access            |
| Yes              | Future           | Eligible for one restricted login     |
| Yes              | Past or current  | Expired, deny access                  |
| Yes              | Empty            | Already consumed, deny further logins |

Verification consumes a valid credential by conditionally clearing its expiry and incrementing sessionVersion in one SQL statement. Keep the hash solely to reject selecting the same password. A lost response, abandoned browser, sign-out or timeout requires administrator reissuance. Never restore the consumed password. The restricted grant expires at the earlier of 15 minutes and the original credential deadline. Auth.js cookie refresh does not extend server authorization.

Only requirePasswordChange accepts a restricted grant. The public session contains purpose and timing only. The password action uses the private grant ID and version, rechecks activation, credential state, version and deadline at the write, and relies on User_revoke_sessions to revoke the grant. A successful change updates passwordChangedAt, updatedAt and updatedBy. It leaves lastLoginAt unchanged. The user must sign in again. Older normal tokens with no purpose still require a valid permanent account and the original session version.

The initial administrator CLI establishes a permanent password. Unknown historical change dates remain null. Keep pre-migration database snapshots private.

Every summary, list and detail query enforces ADMIN independently. Keep free-text searches out of URLs and request logging. Successful permanent credential verification records lastLoginAt without changing updatedAt, updatedBy or sessionVersion. Temporary sign-ins bypass this tracking.

The interactive admin:create command refuses an existing ADMIN, including a disabled one. Keep the password in an approved password manager. A second administrator with permanent credentials is needed for administrator recovery. There is no self-service recovery or MFA. Do not remove or demote the only administrator without a separately reviewed recovery plan. The small local password blocklist provides basic checks only. Prefer a generated passphrase. Passwords use Argon2id with 64 MiB, three passes and parallelism one.

Use getCurrentUser for optional identity, requireUser for protected pages, and requireRole with an explicit allowlist for restricted pages and actions. There is no automatic role inheritance. For future JSON handlers, check getCurrentUser and allowed at the endpoint and return 401 or 403 as appropriate. Add record-level scope checks for future workforce operations. Never authorize from a decoded token alone.

The server rechecks the database and original sign-in time on each protected request. It checks the applicable deadline before and after the account lookup so a database wait cannot extend a normal or restricted session. Activity cannot extend the two-hour limit. The browser also navigates to login when the protected homepage expires. A suspended browser can delay navigation. Auth.js may refresh its cookie but the server rejects stale tokens unconditionally. Logout clears the current browser cookie. A copied token remains replayable until revoked or expired. Increment sessionVersion to revoke every session for one user.

SQLite trigger User_revoke_sessions increments sessionVersion on role, active flag or hash changes. Read the row again after changes to see trigger results. Application email changes also increment sessionVersion explicitly. Direct database email edits bypass that protection. Preserve the trigger and manual CHECK constraints during future table rebuilds. Verify them on a disposable database for every migration. The creator and updater fields are nullable for bootstrap. Account modifications record the acting administrator. See [User Management](../features/user-management.md) for change and reactivation rules.

The [PostgreSQL 4C.2 migration](../../prisma/postgresql/migrations/20261227000200_identity_and_templates/migration.sql) enforces the same revocation rule in a BEFORE UPDATE trigger. It changes the pending row once, skipping unchanged values and writes that already changed the session version. Email changes still require explicit revocation by the application. The email check uses ASCII lowercasing to match SQLite.

Activation, temporary password consumption and mandatory changes recheck account state and expiry in the write. PostgreSQL first locks the account in the same transaction. The subsequent update uses its own UTC statement time so a wait for the account lock counts against the deadline. Keep hashing outside this transaction. The application still enforces the absolute two-hour session limit.

For account edits, credential issuance and template mutations, each transaction attempt checks the administrator's current role, active status, permanent credentials, session version and deadline. PostgreSQL holds a shared row lock on the acting account through commit. SQLite reserves writer access after the check. If the original deadline has passed when the write returns, the transaction rolls back. Generate credentials once before retries and deliver them only after commit.

## Throttling

LoginThrottle uses HMAC keys derived from normalized email. Five reserved attempts in a fixed 15-minute window trigger a 15-minute block from the fifth attempt. Successful verification clears the bucket. Unknown accounts also consume attempts. Expired entries are cleaned opportunistically on roughly 1% of requests after 24 hours past the cooldown. Two concurrent credential checks per process bound hashing work. Higher concurrency can cause a temporary unavailable response.

The shared gateway prevents reliable per-client IP limits. The app ignores forwarded addresses. Configure aggregate protection at the gateway against high traffic and attempts spread across many identifiers. Account throttling can temporarily block a legitimate user. Never log submitted forms, cookies, passwords, hashes or secret values. Sanitize proxy logs as well.
