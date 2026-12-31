# Deployment configuration

See [PDF deployment and resource limits](features/completed-work-order-pdf.md#limits-and-operation) for bundled fonts, worker capacity and proxy timeouts.

## New installation

For new sites start with the [self-hosting guide](deployment/README.md). Preserve the selected provider for existing installations until a separate data transfer is planned. PostgreSQL 17 passed [isolated checks](database-portability.md#6f-acceptance-review) and [controlled local staging](postgresql-staging-acceptance.md#st-8-acceptance-decision). The [staging procedure](#postgresql-17-verification-and-staging) does not transfer existing data.

1. Follow [local setup](../README.md#local-setup) with Node 26 and npm. Run commands from the project root. Copy [.env.example](../.env.example) to a new private `.env` only if one does not exist, or supply settings through the service environment.
2. Set the [selected database settings](#database-provider-settings), the exact public `NEXTAUTH_URL` origin and two distinct randomly generated secrets. Follow the [authentication guide](security/authentication.md) for provisioning, HTTPS and reverse proxy requirements. Keep the empty secret placeholders out of deployed configurations. Missing or invalid required settings can prevent module initialization, including during builds.
3. Confirm the database target before migrations or administrator bootstrap. Provision evidence and public map resources as needed. Follow the README for database setup and the first administrator. Verify sign-in, work order details and any enabled integrations using the deployment origin.

## Loading and updates

Next.js reads process variables first, then `.env.<NODE_ENV>.local`, `.env.local` (except in tests), `.env.<NODE_ENV>` and `.env`. Prisma CLI and administrator bootstrap use dotenv with the root `.env` and existing process values. Use one shared source for the database and storage settings. A Next.js-only override can point the website at a different database from the CLI.

Restart the service after changing settings. Reopen existing screens to see updated values. When switching database providers, [regenerate the client](#generating-the-selected-client) and rebuild before running a production build. Provide valid settings for build steps that import server modules. Rebuild for code or bundled asset changes. Provision files under `public/` before building and starting a release. External static assets follow their own deployment and caching rules.

## Private server settings

- **Database.** Choose [one provider](#database-provider-settings). Changing a database target does not move existing data.
- **Evidence.** Omit `EVIDENCE_ROOT` when unused. Uploads and downloads require an absolute private directory outside the application, such as `D:/WFM/evidence` or `/var/lib/wfm/evidence`, with a regular `.wfm-evidence` marker. An explicitly invalid path can also fail database or CLI validation. Provision permissions for the service account and keep evidence outside public routes. Changing this setting alone leaves old files behind. Plan and verify a separate transfer with matching database and evidence backups before switching. See [evidence storage](features/work-order-execution.md).
- **Authentication.** `NEXTAUTH_URL` must match the externally visible origin without a path or trailing slash. Use HTTPS except for supported loopback development origins. `NEXTAUTH_SECRET` and `LOGIN_THROTTLE_SECRET` each require 64 lowercase hexadecimal characters. Never publish secrets, private paths or the full environment. Ignore rules do not remove tracked files or replace access controls.
- **Mail.** Omit `SMTP_ENABLED` or set it to `false` to disable delivery. With `true`, supply `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY` (starttls or tls), `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM_ADDRESS`. The example port and security mode are suggestions. Invalid settings prevent mail delivery. Administrators see readiness only. See [account activation](features/account-activation.md).

## Database provider settings

For SQLite, set `DATABASE_PROVIDER=sqlite` and `DATABASE_URL` to a [supported location](#sqlite-placement). Existing SQLite installations may omit the provider. Remove unused provider variables entirely, including empty values. The persistent seed and verify commands require a SQLite client. Both reject PostgreSQL and mixed settings before starting Vitest. The development flag cannot override this check. A dry run validates client compatibility without creating a dataset.

For PostgreSQL 17 development, set `DATABASE_PROVIDER=postgresql`, omit `DATABASE_URL` from all loaded environments and supply the four required fields below. `DATABASE_PORT` is optional. Use the application login for everyday work.

| Variable            | Accepted input                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `DATABASE_NAME`     | Database name such as `workforce`.                                                                 |
| `DATABASE_HOST`     | Hostname such as `localhost`, IPv4 address or bare IPv6 address. Omit the scheme, port and path.   |
| `DATABASE_PORT`     | Optional decimal port from 1 to 65535. Omit for 5432. Empty values are rejected.                   |
| `DATABASE_USERNAME` | Process-specific login such as `workforce_app` or `workforce_migration`.                           |
| `DATABASE_PASSWORD` | Nonempty password without a NUL character. The parser preserves whitespace and special characters. |

Database and login names use 1–63 ASCII characters, starting with a letter or underscore and continuing with letters, digits, underscores or hyphens. These are application limits. Supply secrets directly through the process environment to avoid differences in file parsing and Next.js variable expansion. Keep migration credentials out of the application environment. Validation does not establish connectivity or authenticate either account.

### Generating the selected client

On a clean checkout, configure the intended provider and generate the application client before tests, type checking or builds. Some modules import generated enums directly. Both providers write to `src/generated/prisma`.

To switch between **already provisioned development databases** in one workspace, follow these steps.

1. Stop the app, Studio and watchers in that workspace. Record the previous settings securely. Use separate workspaces if both applications must run simultaneously.
2. Select [one provider](#database-provider-settings). Check shell variables and loaded environment files for conflicting settings. Pair the target with its own private evidence directory. Keep migration credentials out of the app.
3. From the project root run `npm run db:validate`, then `npm run db:generate`. Stop on any error. Verify the expected schema path in the CLI output. These commands do not migrate data, provision a database or verify login.
4. Run `npm run check`, then start development with `npm run dev`. Rebuild with `npm run build` before using `npm start`. Confirm the expected sign-in and data before making changes. To switch back, repeat with the previous settings. Writes remain in the database where they were made.

Edit models only in `prisma/schema.prisma`. With PostgreSQL selected, loading the Prisma configuration prepares `prisma/postgresql/schema.prisma` from that source, including during validation. Only the provider and relative client output change. The separate PostgreSQL migration directory is `prisma/postgresql/migrations`. SQLite continues to use `prisma/migrations`.

The application and administrator bootstrap pass structured settings to the selected adapter. The Prisma CLI builds a URL in memory with encoded credentials. Both target the `workforce` schema using the same configured port. Keep the database-specific role search path set to `workforce` for unqualified SQL. Connections to `localhost`, `127.0.0.1` and `::1` use local plaintext transport. Other hosts require TLS with certificate verification. Remote TLS still needs a live deployment test.

### Everyday development

Use Node.js 26 and npm 11 from the project root. PowerShell users can substitute `npm.cmd` for `npm`. Keep the selected application provider and its generated client in place.

#### Run the application

After [local setup](../README.md#local-setup), use `npm run dev -- --hostname localhost` for interactive development. It writes a Next.js cache and uses the configured database. For a production-mode check, stop development, run `npm run build` to create the optimized output, then `npm run start -- --hostname localhost` to serve it. Rebuild after source changes. Both servers can write real records, so use a dedicated development target.

#### Prepare the database

| Command                | When to use it                                                                                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run db:validate`  | Check the selected schema without applying migrations. PostgreSQL uses a derived schema.                                                                                                                                             |
| `npm run db:generate`  | Generate the provider client after installation, schema edits or switching providers. No records move.                                                                                                                               |
| `npm run admin:create` | Create a permanent first administrator interactively on a migrated database. Stops if an administrator exists.                                                                                                                       |
| `npm run db:studio`    | Inspect the configured database locally. Edits persist. Keep the interface private and close it when finished.                                                                                                                       |
| `npm run db:migrate`   | Author migrations only on an approved disposable development target. Prisma may request a reset that destroys data. Stop and investigate drift. Follow the [provider workflow](database-development-workflow.md) for shared changes. |

For installation, apply committed migrations with [migrate deploy](../README.md#apply-the-migrations). Verify the target first.

#### Check a change

Run `npm run check` for schema validation, type checking, lint, formatting verification and one regression run. Run the build and PostgreSQL integration separately. To narrow down failures, pick the relevant command.

| Command                   | Scope and output                                                                                                                                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck`       | Generate Next.js route types and run TypeScript without emitting application JavaScript.                                                                                                                        |
| `npm run lint`            | Run ESLint with zero warnings allowed.                                                                                                                                                                          |
| `npm run format:check`    | Check Prettier formatting without rewriting source.                                                                                                                                                             |
| `npm run format`          | Rewrite supported files across the project. Review local edits before and after.                                                                                                                                |
| `npm run report:compile`  | Compile the PDF worker into `node_modules/.cache/workforce-report`. Both Vitest commands do this automatically.                                                                                                 |
| `npm test`                | Run Vitest once using isolated SQLite databases regardless of the application provider.                                                                                                                         |
| `npm run test:watch`      | Rerun tests as files change. Press `q` to release temporary resources. Restart after worker changes.                                                                                                            |
| `npm run test:postgresql` | Run the [PostgreSQL 17 integration and recovery suite](#postgresql-17-verification-and-staging) as an ordinary OS user with server tools on PATH. It starts a temporary local cluster without site credentials. |

#### Explore synthetic records

On Windows with SQLite selected and generated, create the isolated verification dataset and then check it.

```sh
npm run seed:demo -- --profile=verification
npm run verify:demo -- --profile=verification
```

The seed creates a separate database and evidence files that remain after the command exits. Verification checks the chosen dataset. The larger performance profile also uses separate storage. **Demonstration writes to the existing migrated development database and evidence directory.** Review [profiles, dry run and recovery](synthetic-data.md) before opting in.

#### Manage generated files

After schema changes, stop watchers, validate and regenerate the application client, then restart watchers. Test clients are generated once per run on first use. A forced stop may leave a private `.sqlite-test-*` directory. New runs ignore it. Never bulk-delete scratch directories while other runs may be active.

Checks regenerate Next.js types and share compiled PDF output. Avoid simultaneous changes to these inputs. Persistent [demo generation and verification](synthetic-data.md) require a SQLite workspace and are separate from routine checks.

### PostgreSQL 17 verification and staging

**For automated checks**, leave the application configuration and generated client on either provider. With PostgreSQL 17 tools (`initdb`, `pg_ctl`, `psql`, `pg_dump`, `pg_restore`) on PATH, run `npm run test:postgresql` from the project root as an ordinary user. No running database service or existing login is needed. The [runner](../scripts/test-postgresql.ts) starts a disposable loopback cluster, verifies its data directory, deploys migrations and runs four SQL suites. A temporary PostgreSQL client runs the [synthetic verification profile](synthetic-data.md#postgresql-verification) under the application role and rolls it back before checking administrator bootstrap and duplicate rejection. The runner exercises [competing writes](../src/lib/work-orders/concurrency.test.ts), the [import-to-approval workflow](../src/lib/functional-regression.test.ts), [read regressions](../src/lib/read-regression.test.ts) and [evidence recovery](../src/lib/work-orders/evidence-recovery.test.ts) on both providers with disposable databases and temporary private directories. It uses the generated application login for PostgreSQL and disables Vite environment file loading. Compare the printed median timings only on similar machines and workloads. Run repository checks after the temporary client has been cleaned up. The command cleans up on normal exit. After a forced interruption, verify the printed cluster path and server identity before any manual cleanup.

The runner also checks permanent-password login, concurrent throttling and preservation of administrative audit fields. Activation, temporary sign-in and mandatory password changes are tested for single use and expiry during lock waits. Session checks cover normal and restricted deadlines, account changes and revocation rollback. Keep running `npm run check` and `npm run build` with the selected provider. Verify each deployment separately.

Both suites run [shared concurrency checks](../src/lib/test-concurrency.ts) for competing assignments, template edits and administrator revocation. The disposable PostgreSQL run deliberately causes a deadlock to verify recovery. A deadlock entry in its temporary server log is expected during that check.

**For an approved staging installation**, use a separate workspace with the same locked dependencies. Leave the existing local installation alone. Before upgrading an existing target, verify a restorable database backup and matching evidence files.

1. Have the database administrator provision one PostgreSQL 17 database, normally `workforce`, owned by an administrative account. Create the dedicated `workforce` schema owned by `workforce_migration`. Give both logins database connection rights and the database-specific search path `workforce`. Give `workforce_app` schema usage only. Neither login needs database creation, role administration, superuser privileges or object creation in `public`. Keep the application login outside the migration role.
2. Confirm the host, port, database, schema and both login identities. On first installation the schema must be empty. The grants migration revokes existing public and application permissions across tables and functions in this schema. Stop if unrelated objects or unexpected ownership are present.
3. Configure the [PostgreSQL fields](#database-provider-settings) in the staging workspace. Remove SQLite settings from every loaded source. Use `workforce_app` for validation and [client generation](#generating-the-selected-client). Inject `workforce_migration` and its password only into a separate migration process using the same two credential keys. Use distinct production secrets. Sharing a development password lets anyone with the application password authenticate as the migration owner.
4. After migration approval, run the following in that migration environment from the project root. The CLI selects `prisma/postgresql/migrations`. The `db:migrate` script invokes development tooling and is unsuitable for deployment.

```powershell
.\node_modules\.bin\prisma.cmd migrate deploy
if ($LASTEXITCODE) { throw 'Stop and inspect the failed migration' }
.\node_modules\.bin\prisma.cmd migrate status
if ($LASTEXITCODE) { throw 'Check the target and migration history' }
```

5. Confirm the history is up to date, then close the migration environment. Reconnect as `workforce_app` and run this read-only check. Expect the chosen database, `workforce_app`, schema `workforce`, and false for both permissions.

```sql
SELECT current_database(), current_user, current_schema(),
       has_schema_privilege('workforce', 'CREATE') AS can_create,
       has_table_privilege('workforce._prisma_migrations', 'SELECT') AS can_read_history;
```

Stop on mismatches or failed deployment. Retain private diagnostics and review the history before recovery. Do not reset the database or edit applied migrations. Keep application traffic and administrator creation disabled pending [provider acceptance](#before-enabling-postgresql).

### Backup and recovery rehearsal

The PostgreSQL test runner also requires PostgreSQL 17 `pg_dump` and `pg_restore` on PATH. It restores into an empty database in the disposable cluster, checks migration status and reads a submitted file record as the application login. The SQLite test opens an independent backup and checks integrity and foreign keys. Both compare a historical submission with copied evidence. These checks cover one synthetic file.

1. Before deployment, record the release, provider, migration state and backup time. Stop all writers, including uploads and maintenance tasks. Keep them stopped until the database and private evidence directory (including `.wfm-evidence`) have both been captured. Protect the pair with restricted access, encryption and an off-host copy. Keep secrets separately.
2. Use SQLite's online backup API or PostgreSQL 17 `pg_dump` in custom format for the dedicated database. Use an authorized backup account with full read access. Record role membership, database permissions and search paths separately. Keep credentials out of command arguments and logs.
3. Restore only trusted backups into an isolated empty target with a separate private evidence path. Preserve the original installation. For PostgreSQL provision the required roles and database settings first, then use `pg_restore --single-transaction` with ownership and grants intact. Do not pre-create the archived schema. For SQLite run `PRAGMA integrity_check` and `PRAGMA foreign_key_check` on the copy.
4. Verify migration status, runtime permissions, counts, and every referenced file's size and SHA-256 before reopening traffic. Check historical downloads, reports and session revocation. Reconcile access changes since the snapshot and invalidate pre-recovery sessions. Stop on any mismatch. Record recovery time and data loss against the installation's targets.
5. Generate the matching client and build the matching release in a separate workspace with runtime settings. Keep writes disabled during smoke tests. Obtain approval before cutover. If checks fail, retain the original database, files and release together. Reconcile any newer writes before reverting to an older snapshot.

### First administrator

For a fresh SQLite installation, follow [first sign-in](../README.md#first-sign-in). The [interactive command](../scripts/create-admin.ts) uses the selected runtime client, checks for an existing administrator and requests the password privately. Never supply administrator credentials through command arguments. If two operators run it concurrently, one attempt can fail. Check whether the account exists before retrying. Bootstrap creates the first administrator only and cannot reset an existing password.

## SQLite placement

SQLite remains the original development provider. See the [database portability inventory](#database-portability-inventory) and [local PostgreSQL acceptance limits](postgresql-staging-acceptance.md#st-8-acceptance-decision) before planning a provider change.

Keep the current setting for an existing installation unless you intend to relocate data. The application, Prisma CLI and administrator bootstrap share the same URL validation. Run them from the project root with the same environment. Restart the application after changing the location. A rebuild or schema migration is unnecessary solely for relocation.

| Location                         | Example value                    |
| -------------------------------- | -------------------------------- |
| Existing project-relative layout | `file:./prisma/dev.db`           |
| Windows local drive              | `file:D:/WFM Data/workforce.db`  |
| Linux local filesystem           | `file:/var/lib/wfm/workforce.db` |

Use forward slashes and literal spaces. Quote the entire value in the environment file. The filename must end in lowercase `.db` and contain only ASCII letters, digits, hyphens or underscores before the extension. Only the exact relative layout above with a supported filename is allowed. Use the native absolute form for the host OS. Do not use `file://`, backslashes, encoded paths, dot segments, query parameters or fragments.

Provision an existing, private, local directory outside the application for an absolute path. Keep it out of public web roots and separate from evidence. Give the service account access to the database and permission to create SQLite journal and WAL files beside it. Protect the directory against changes by untrusted users. The absolute path check rejects redirected directories and linked database files. UNC paths are rejected. Mapped drives, mounted network filesystems and synchronized folders may look local to the process. They are unsupported even if validation accepts the path. External files are outside the project's ignore rules.

The application and bootstrap refuse to create a missing database on connection. A wrong path can still point at another valid database. Prisma tools may create a file. **Studio now follows the configured database**, including production paths, instead of always targeting dev.db. Confirm the target before launching it. Avoid command-line URL overrides and direct operational edits. Keep CLI output private because it can include paths.

For a fresh installation, provision the intended directory first, confirm the target and apply the approved installation migrations before administrator bootstrap. The README's dev.db creation step applies only to its relative example.

### Moving an existing installation

1. Stop all writers, including Studio. Record the previous configuration and preserve a verified SQLite backup and matching evidence. Never copy only a live database file when committed changes may still be in its WAL.
2. Use SQLite backup tooling to create a separate copy at the new location. Keep the original intact. Verify integrity, foreign keys, migration status and representative data before switching.
3. Set the same `DATABASE_URL` for the service and maintenance tools. Keep `EVIDENCE_ROOT` unchanged. Restart, verify expected accounts and work orders and check authorized evidence access before allowing new writes.
4. If verification fails, stop writers. Before any new writes, reverting the setting and restarting can return to the original file. If either copy received new writes, preserve both and reconcile them before recovery. Never reset or overwrite either database to resolve a path error.

## Operational and map settings

- `APP_TIME_ZONE` defaults to Asia/Jakarta. Use a valid IANA zone. It controls display, date searches and the month used for new reference numbers. Review changes near month boundaries.
- `USER_EMAIL_DOMAIN` defaults to empty. An exact domain such as `@example.org` restricts new and changed email addresses. It does not change existing sign-in or administrator bootstrap.
- `WORKER_RECOMMENDED_ACTIVE_ORDERS` and `REVIEWER_RECOMMENDED_ACTIVE_ORDERS` default to 5 each. Use positive decimal integers up to 2147483646. They trigger workload warnings. Outstanding assignments are checked independently. Invalid policies can prevent affected operations.
- [Map settings and defaults](maps/local-basemaps.md) control visualization only. The server passes selected display settings and resource URLs to the browser. The example sets `MAP_ENABLED=false`. Omitting this variable still enables maps. Provision the archive before setting `MAP_ENABLED=true`. Manual coordinates and straight-line distance remain available.

## Existing installations

Keep the existing environment file. No new setting is required. The optional glyph directory and sprite prefix allow assets to be hosted separately. Use lowercase `true` or `false` for feature switches. A blank SMTP switch now reports invalid configuration. Enabled SMTP requires decimal digits for the port, from 1 to 65535. Replace scientific or hexadecimal notation in ports, map coordinates and zoom. Remove dot segments and encoded path separators from map URLs. Omit unused overrides instead of assigning empty strings. Check readiness before relying on invitation delivery.

There is no automatic file migration, map provider selection or settings hot reload. Only the URL and display settings required by the renderer cross the server boundary. Do not prefix these variables with `NEXT_PUBLIC_`. That would bake values into the browser build.

## Database portability inventory

The Phase 3 review found 21 Prisma raw SQL execution sites in application code. Three PostgreSQL locking statements bring the total to 24 in 5B.3. Each call in source counts once, even when a query runs for several roles or batches. The count excludes SQL fragments, generated code, migrations, tests and local tools. Application queries bind values through Prisma. Validated sort keys and directions select predefined SQL fragments. No application calls to unsafe raw methods were found.

| Source                                                                                                    | Sites | Behavior to preserve                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------- | ----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Authentication](../src/lib/auth/)                                                                        |     6 | PostgreSQL locks the account for credential writes. Activation, temporary credentials, mandatory password changes and login use conditional writes. Throttling updates a time window atomically. Preserve expiry checks at write time and concurrent attempt limits.                                |
| [Account locks](../src/lib/write-transaction.ts) and [order locks](../src/lib/work-orders/write-locks.ts) |     2 | PostgreSQL protects account eligibility with shared locks and locks work orders in ID order before dependent writes.                                                                                                                                                                                |
| [Writer reservation](../src/lib/sqlite-write.ts)                                                          |     1 | SQLite reserves writer access before ownership checks. The [write helper](../src/lib/write-transaction.ts) selects serializable isolation on PostgreSQL and retries confirmed write conflicts at most twice.                                                                                        |
| [Reference allocation](../src/lib/work-orders/reference.ts)                                               |     1 | An atomic monthly upsert returns the allocated number within the creation transaction. Exhaustion at 999999 must never wrap.                                                                                                                                                                        |
| [Users](../src/lib/users/directory.ts)                                                                    |     1 | Preserve ASCII case-insensitive names, role and email text order, ascending ID ties and missing logins last. Count, page and workloads use one snapshot.                                                                                                                                            |
| [Templates](../src/lib/templates/directory.ts)                                                            |     2 | Paged and search reads share an indexed latest-version lookup, derived status and name ordering.                                                                                                                                                                                                    |
| [Work orders and reviewer details](../src/lib/work-orders/directory.ts)                                   |     6 | One reviewer detail query and five shared directory paths cover search batches, candidates, bounded exports, counts and pages. Preserve [review eligibility](features/review-foundation.md#phase-2a--reviewer-directory-queries), assignment history, null ordering and matching before pagination. |
| [Dashboard](../src/lib/dashboard/overview.ts) and [history](../src/lib/dashboard/historical-report.ts)    |     5 | Capacity, conditional totals, deadline and waiting previews, and monthly throughput share [reporting rules](features/dashboard.md). Check calendar normalization, release timestamps and users with no assignments.                                                                                 |

### Before enabling PostgreSQL

Keep traffic disabled until the target installation passes review. Verify separate application and migration credentials, remote database certificate and hostname validation where applicable, browser sign-in, secure cookies and revocation through the deployed HTTPS proxy. Rehearse [recovery](#backup-and-recovery-rehearsal) with representative volumes, record the rollback decision and obtain approval before switching.

1. Follow the [approved provider plan and progress tracker](database-portability.md). Align [schema and client generation](../prisma/schema.prisma), [CLI configuration](../prisma.config.ts), [runtime adapter](../src/lib/db.ts), [administrator bootstrap](../scripts/create-admin.ts) and [isolated tests](../src/lib/test-database.ts). A URL change alone is insufficient. Maintain independent migration histories and verify constraints, indexes and triggers on fresh installations.
2. Preserve the [two-hour session limit and revocation behavior](security/authentication.md). Check database clock precision, expiry after lock waits, Boolean comparisons, identifier casing and raw result types. Verify that stale writes fail and a concurrent change cannot split a directory count from its page.
3. Test competing claims, approvals, reference allocations and retries on separate connections. SQLite writer reservation depends on SQLite locking. Verify the chosen PostgreSQL transaction behavior independently, including rollback and evidence-file consistency.
4. Run the same functional and concurrency checks on both providers. Compare dashboard and export results, verify backup and recovery with matching evidence, and keep [persistent synthetic datasets](synthetic-data.md#safety-and-recovery) restricted to SQLite. Existing SQLite data transfer is outside this plan.
