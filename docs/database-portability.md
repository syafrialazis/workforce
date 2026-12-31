# Database portability implementation plan

This is the decision record and progress tracker for SQLite and PostgreSQL 17. Update it after each approved increment. Keep the [SQL inventory](configuration.md#database-portability-inventory) and feature-specific security requirements with their existing documentation.

## Progress

| Increment  | Scope                                                              | Status   |
| ---------- | ------------------------------------------------------------------ | -------- |
| 1          | Repository-wide assessment                                         | Complete |
| 2A–2C      | SQLite regression coverage and corrective work                     | Complete |
| 3A–3G      | Prisma refactoring, retained SQL review and documentation          | Complete |
| Correction | Validate synthetic-data column identifiers                         | Complete |
| 4A         | Provider decisions, tracker and local role and schema provisioning | Complete |
| 4B.1       | Validate provider and connection parameters                        | Complete |
| 4B.2       | Schema preparation, generated client and adapter selection         | Complete |
| 4C.1       | Independent PostgreSQL baseline and integrity inventory            | Complete |
| 4C.2       | User, authentication and template integrity                        | Complete |
| 4C.3       | Work orders, reference sequences, assignments and lifecycle        | Complete |
| 4C.4       | Submissions, reviews, evidence, cancellation and amendments        | Complete |
| 4C.5A      | Runtime permissions and regression checks                          | Complete |
| 4C.5B      | Isolated PostgreSQL 17 deployment and verification                 | Complete |
| 4C.5C      | Local workforce deployment with separate approval                  | Complete |
| 4D.1       | Database initialization and administrator bootstrap                | Complete |
| 4D.2       | Isolated PostgreSQL integration testing                            | Complete |
| 4D.3       | Deployment instructions and configuration documentation            | Complete |
| 5A.1       | Login throttling and successful login recording                    | Complete |
| 5A.2       | Activation, temporary credentials and mandatory password changes   | Complete |
| 5A.3       | Session revocation and cross-provider authentication regression    | Complete |
| 5B.1       | Provider-aware write transactions and bounded retries              | Complete |
| 5B.2       | User administration and template mutation concurrency              | Complete |
| 5B.3       | Work order mutations, claims, assignments and reviews              | Complete |
| 5B.4       | Cross-provider concurrency regression and verification             | Complete |
| 5C         | Atomic monthly reference allocation                                | Complete |
| 5D.1       | Shared sorting conventions, read consistency and user directory    | Complete |
| 5D.2       | Template directory queries                                         | Complete |
| 5D.3       | Work order directory queries, filtering and search                 | Complete |
| 5D.4       | Reviewer queries, assignment directories and exports               | Complete |
| 5D.5       | Dashboard, workload and historical reporting                       | Complete |
| 5D.6       | Cross-provider regression and performance verification             | Complete |
| 5E         | Evidence consistency and recovery                                  | Complete |
| 5F         | Maintenance and synthetic-data tooling                             | Complete |
| 6A         | Functional regression on both providers                            | Complete |
| 6B         | Concurrency and data integrity                                     | Complete |
| 6C         | Security and privacy                                               | Complete |
| 6D         | Directory, report and export parity                                | Complete |
| 6E         | Performance, deployment, backup and recovery                       | Complete |
| 6F         | Acceptance review                                                  | Complete |

The last verified SQLite baseline before 4A was 573 passing tests across 55 files, with checks and production build passing. The inventory records 21 application raw SQL sites. PostgreSQL application support remains unverified. Keep all existing SQLite tests and add coverage for new behavior.

## Approved architecture

Use one provider per deployment build. Share business logic, validation, services and provider-independent Prisma calls. Keep specialized SQL and transaction behavior close to the operation. Avoid a generic repository layer. Existing SQLite data transfer, synchronization and live provider switching are outside scope.

Prisma CLI, client and both adapters are at 7.10.1. Generate one client for the selected provider at the existing import path in an isolated build. Changing provider requires regeneration and a rebuild. Prisma rejects incompatible adapters during client construction. Preserve the [Prisma override](security/prisma-effect.md). The [generation procedure](configuration.md#generating-the-selected-client) derives PostgreSQL models from the authoritative SQLite schema. Never edit generated clients.

Keep SQLite migrations in `prisma/migrations`. Use a separate PostgreSQL history under `prisma/postgresql/migrations` with its own lock file and initial migration. Preserve custom database protections. Use one production database and apply reviewed migrations with `prisma migrate deploy`. Keep development shadow databases and disposable integration databases separate from production.

## Provider configuration

The [provider configuration](configuration.md#database-provider-settings) supports client generation and connection checks for both providers. Keep SQLite for application use until PostgreSQL migrations, provider-specific operations and acceptance testing are complete.

| Variable            | Rule                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `DATABASE_PROVIDER` | Select `sqlite` or `postgresql`. Omission is allowed only for a valid legacy SQLite configuration. |
| `DATABASE_URL`      | SQLite only. Preserve existing private path checks and file existence requirements.                |
| `DATABASE_NAME`     | PostgreSQL database name. The local database is `workforce`.                                       |
| `DATABASE_HOST`     | PostgreSQL host. The local instance uses `localhost`.                                              |
| `DATABASE_PORT`     | Optional decimal port from 1 to 65535. Omit for 5432. Empty values are rejected.                   |
| `DATABASE_USERNAME` | Inject `workforce_app` for runtime or `workforce_migration` for migration commands.                |
| `DATABASE_PASSWORD` | Inject only the selected account's secret into its process.                                        |

Reject missing, mixed or inconsistent settings. Validate PostgreSQL components before consuming them. Preserve password characters exactly. Pass structured fields to the driver where supported. Build a properly encoded URL in memory only where required, including the Prisma CLI. Target the `workforce` schema consistently. Never log credentials, derived URLs or secret-bearing validation inputs. Keep credentials out of client bundles, build artifacts and tracked files. Never fall back to another provider on connection failure.

The installed PostgreSQL adapter uses the driver pool defaults (10 connections per pool and 10 seconds idle timeout). No explicit connection timeout is configured. Review timeouts, capacity across processes and remote TLS before deployment. Preserve evidence path validation independently.

## Local PostgreSQL privileges

The approved local target is PostgreSQL 17, database `workforce`, schema `workforce`. The existing local administrator `postgres` owns the database. Reserve this account for administration. Keep migration credentials out of the application environment.

| Login                 | Scope within the database                                                                                                     |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `workforce_migration` | Connect and own the application schema and objects it creates. No database creation, role administration or superuser rights. |
| `workforce_app`       | Connect and use the schema. No schema creation, application object ownership or membership in the migration role.             |

Use the database-specific search path `workforce` for both logins. Reconnect existing sessions after provisioning. In 4C explicitly grant runtime operations on application objects as they are created, including required sequence and function rights. Keep migration history private. Avoid blanket table grants that include `_prisma_migrations`. Verify new objects and inherited privileges during deployment.

## Continuation and acceptance

4A verified the migration login on local PostgreSQL 17.12, the default schema, ownership and effective permissions for both roles. The new schema is empty. No application migrations were run. The application login password was not tested. SQLite verification passed with 573 tests across 55 files, `npm run check` and `npm run build`.

4B.1 added provider validation, rejected mixed settings and preserved legacy SQLite and evidence path checks. All 576 tests across 55 files passed, including three new environment tests. Both `npm run check` and `npm run build` passed. No PostgreSQL connection was attempted.

4B.2 added `@prisma/adapter-pg@7.10.1` with `pg@8.23.1` resolved transitively. Both providers passed validation, generation, TypeScript and mismatch checks. A read-only Prisma connection confirmed the local `workforce_app` login, database and schema, with usage allowed and creation denied. SQLite was restored. All 581 tests across 56 files passed, along with `npm run check` and the SQLite production build. No migrations ran. PostgreSQL application operations, its production build and live remote TLS remain unverified.

### 4C.1 baseline review

PostgreSQL schema validation and offline SQL comparison passed. SQLite remained selected. All 581 tests across 56 files, `npm run check` and the production build passed. Live PostgreSQL migration verification remains pending.

The [PostgreSQL baseline](../prisma/postgresql/migrations/20261227000100_baseline/migration.sql) is prepared for an empty, pre-provisioned `workforce` schema. **Do not deploy it on its own.** No PostgreSQL migration has been executed. The migration account lacks database-level CREATE, so the file replaces Prisma's schema creation statement with an explicit transaction and a transaction-local search path containing only `workforce`. There is no fallback to `public`. The remaining DDL matched a second offline Prisma 7.10.1 diff from empty to the derived schema.

The baseline defines 14 tables with primary keys, 10 enums, 11 unique indexes, 19 other indexes and 42 foreign keys. IDs remain text. JSON uses JSONB, coordinates use double precision and timestamps use millisecond-precision TIMESTAMP without time zone. Verify UTC defaults and round trips across time zones. Work order deletion clears the history link and evidence deletion cascades to its current-file link. Test both against the lifecycle guards.

### 4C.2 identity and template integrity

Offline checks covered baseline identifiers, trigger references, privilege declarations and transaction boundaries. SQLite verification passed with 581 tests across 56 files, `npm run check` and `npm run build`. The CVE-2026-139877 upgrade remains deferred.

The [migration](../prisma/postgresql/migrations/20261227000200_identity_and_templates/migration.sql) prepares the [session and email checks](security/authentication.md) and [template constraints](features/work-order-templates.md). It requires the existing `workforce_app` role. A private reservation table serializes competing claims through one unique key across draft and published names. Its trigger runs with the owner's privileges, a fixed search path and schema-qualified table references. Do not grant runtime access to the table or permission to attach the function to other tables.

Run the [rollback-only regression script](../prisma/postgresql/tests/identity_and_templates.sql) as the migration owner only after approval on a disposable PostgreSQL database. Separately verify application permissions and race a draft against a publication for the same name using two connections. Check both commit and rollback outcomes. No live migration or trigger verification occurred in 4C.2.

### 4C.3 work order lifecycle

SQLite verification passed with 581 tests across 56 files, `npm run check` and `npm run build`. Offline checks matched quoted identifiers and trigger references to the baseline and migration. The existing in-memory PGlite parser accepted the 28 outer statements and the test block. Standalone date, coordinate and compact response-size expressions passed boundary checks. No migration or trigger body was executed.

The [migration](../prisma/postgresql/migrations/20261227000300_work_order_lifecycle/migration.sql) adds sequence, identity, publication, calendar, coordinate, response and execution protections. Its transition rules follow the SQLite amendments migration. The execution trigger excludes counter-only updates so 4C.4 can seal submission snapshots. Cancellation, amendment-specific checks and submission counter enforcement remain pending. Do not deploy this migration alone.

The [assignment rules](work-order-assignments.md) cover handovers, period history and request resolution. Keep direct runtime writes to assignment periods disabled in 4C.5. The application still needs transaction-level coordination for racing operations in 5B. Reference allocation remains a separate 5C task.

After authorization, run the [rollback-only tests](../prisma/postgresql/tests/work_order_lifecycle.sql) on an empty, isolated PostgreSQL database. Verify review and completion transitions together with 4C.4. Race claims and requests across separate connections before acceptance.

### 4C.4 submission and review integrity

The offline parser accepted 39 outer SQL statements and the regression test block. Standalone review comment checks covered field membership, value types, length and byte counts at 262144 and 262145 bytes. Trigger bodies and the test block have not run. SQLite verification passed with 581 tests across 56 files, `npm run check` and `npm run build`.

The [migration](../prisma/postgresql/migrations/20261227000400_submissions_and_reviews/migration.sql) prepares immutable attempts and evidence links, review attribution, finalization, cancellation, published amendments and history checks. See [review persistence](features/review-foundation.md#postgresql-migration-preparation) and [cancellation](features/work-order-cancellation.md#postgresql-migration-preparation).

For 4C.5, keep runtime writes to submission tables, assignment periods and current evidence insertion restricted to their owning triggers. The application needs current evidence deletion for replacement. Verify the invoker's parent row locks and grants. Run the [rollback-only test](../prisma/postgresql/tests/submissions_and_reviews.sql) on an isolated database after approval. Verify concurrent behavior separately. No PostgreSQL migration was deployed.

### Integrity verification checklist

Review the final SQLite behavior across the [migration history](../prisma/migrations/), including definitions replaced by the cancellation and amendment migrations. Prisma's structural diff omits custom checks, triggers and partial uniqueness rules.

| Increment | Required checks and behavior                                                                                                                                                                                                                                                                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4C.2      | Preserve credential and activation state checks, session version increments on hash, role or activation-state changes, and explicit email revocation. Validate template draft completeness, cross-column name uniqueness, version ordering and immutable versions.                                                                                                                    |
| 4C.3      | Enforce calendar dates, coordinate pairs and bounds, revisions, identity, publication, execution and deletion rules. Protect sequence progression and exhaustion. Record assignment periods and validate request transitions and history. Port the `assignment_open` and `request_pending` partial unique indexes for one open assignment and one pending request per order and role. |
| 4C.4      | Capture current submissions, counters and evidence links atomically. Preserve immutable snapshots, review ownership, final decisions, history scope, cancellation freezes and amendment limits. Verify the combined transition rules with 4C.3.                                                                                                                                       |
| 4C.5      | Verify migration replay and rollback on isolated PostgreSQL 17 with explicit authorization. Check object ownership, effective application privileges, restricted migration history and concurrent integrity failures before requesting local deployment.                                                                                                                              |

### Dependency decision

**CVE-2026-139877 upgrade deferred by the owner during 4C.1.** Both 4B.2 audits reported two high-severity entries for one [mysql2 advisory](https://github.com/advisories/GHSA-f763-mv98-7rv9). Prisma 7.10.1 pins `mysql2@3.24.4`. The first patched release is 3.25.0. Exploitation requires an affected MySQL client escaping path and a MySQL session with `NO_BACKSLASH_ESCAPES`. The application accepts SQLite and PostgreSQL only. No reachable MySQL query path was identified in application or maintenance code. The dependency remains affected and audit warnings remain visible.

Reassess when updating Prisma, changing database tooling or enabling any MySQL path. Prefer a compatible Prisma release carrying a patched dependency. No audit suppression, forced upgrade or additional override was applied.

### 4C.5A and 4C.5B

The [runtime grants](../prisma/postgresql/migrations/20261228000100_runtime_privileges/migration.sql) restrict the application to the required table operations and the responses check function. Migration history and template reservations remain private. Assignment periods and submission snapshots are read-only for the application.

All five migrations applied to an empty isolated PostgreSQL 17.12 instance. Repeat deployment found no pending migrations. Verified 16 migration-owned tables and 28 non-internal triggers. In a fresh isolated database run the [SQL tests](../prisma/postgresql/tests) with `psql -X -v ON_ERROR_STOP=1 -f <file>`. Use workforce_app for runtime_privileges.sql and workforce_migration for the three integrity suites. All four passed and rolled back. Owner tests exercise guards on writes the application cannot issue.

Separate runtime sessions tested template name conflicts across commit and rollback, competing claims, duplicate pending requests, sequence allocation, evidence capture during submission and review writes during cancellation. These were direct SQL checks. Application transaction handling and evidence file recovery still need verification.

### 4C.5C local deployment

The driver and CLI share the same port, defaulting to 5432. After 4C.5B the temporary server was stopped and its cluster and test credentials removed. All 583 tests across 56 files, `npm run check` and the SQLite production build passed.

Verified both logins, ownership, default privileges and the empty dedicated schema on local PostgreSQL 17.12. All five migrations applied to workforce and Prisma reported the schema up to date. Confirmed 16 migration-owned tables, 28 enabled application triggers and effective runtime permissions using read-only queries. No fixtures or administrator account were created. Use distinct secrets for the two roles before enabling PostgreSQL runtime access.

### 4D.1 administrator bootstrap

Both providers use the existing client factory and interactive CLI. The initial administrator check and insert now share a serializable transaction. A concurrent attempt can fail with a transaction conflict. Confirm the existing account before rerunning the CLI. Password hashing stays outside the transaction.

The SQLite regression uses two connections. On a disposable PostgreSQL 17.12 instance, a temporary table lock held both inserts until both transactions had checked for administrators. One committed and one failed serialization. Verified the administrator role, password hash and repeat rejection. No development administrator was created. Shared credentials are a local development exception only. Use distinct credentials in production.

4D.1 passed `npm run check`, all 584 tests across 56 files and the SQLite production build.

### 4D.2 isolated PostgreSQL integration testing

Run `npm run test:postgresql` separately from the SQLite suite. Use an ordinary local account with PostgreSQL 17 tools (`initdb`, `pg_ctl`, `psql`) on PATH. The [runner](../scripts/test-postgresql.ts) creates a disposable loopback cluster with fresh credentials, verifies its data directory and applies the PostgreSQL migration history. It runs the four rollback suites with their designated roles and checks administrator creation, duplicate prevention and password verification using a temporary Prisma client.

Verified on Windows with PostgreSQL 17.12 and invalid inherited connection settings. Temporary resources were removed. If interrupted forcibly, verify the printed cluster directory and server identity before manual cleanup.

### 4D.3 deployment guidance

The [fresh SQLite setup](../README.md#local-setup), [environment example](../.env.example) and [PostgreSQL verification and staging guide](configuration.md#postgresql-17-verification-and-staging) cover target checks, client generation, migration roles, deployment status, runtime permission checks and bootstrap boundaries. No deployment or credential changes were made in this documentation increment.

4D.3 passed local link, script name and PowerShell syntax checks, `npm run check` (584 tests across 56 files) and the SQLite production build. Installation commands and PostgreSQL tests were not rerun.

### 5A.1 login throttling and recording

Both providers share one atomic throttle upsert and one conditional login update. The database supplies UTC login time without changing administrative audit fields. The isolated PostgreSQL runner verified five accepted reservations from eight concurrent requests, the cooldown boundary, unsuccessful and successful permanent-password login, audit preservation and throttle clearing.

5A.1 passed `npm run test:postgresql`, `npm run check` (585 tests across 56 files) and the SQLite production build. The SQLite regression includes a fifth attempt just before the window ends.

### 5A.2 credential lifecycle

The [credential transaction](../src/lib/auth/credential-write.ts) locks the PostgreSQL account before evaluating the conditional update and its UTC statement timestamp. SQLite keeps its database-clock predicates. The [isolated tests](../scripts/test-postgresql-credentials.ts) verified that all three flows reject expiry during a confirmed row-lock wait and allow one successful write across competing attempts. The runner uses Node's react-server condition to load the server-only activation module.

5A.2 passed `npm run test:postgresql`, `npm run check` (585 tests across 56 files) and the SQLite production build.

### 5A.3 session revocation

The session reader now checks the original deadline again after the account lookup. Regression tests reproduced expiry during the lookup for both normal and restricted sessions. The [shared checks](../src/lib/auth/test-session-revocation.ts) cover the two-hour boundary, unchanged security fields, rollback, role changes, deactivation and reactivation, password replacement, explicit version increments and administrator revalidation. Both existing triggers remain unchanged. The isolated PostgreSQL runner also checks restricted grant deadlines and invalidation after password change.

5A.3 passed `npm run test:postgresql`, `npm run check` (588 tests across 56 files) and the SQLite production build. The disposable PostgreSQL cluster was removed.

### 5B.1 write transactions

The [write helper](../src/lib/write-transaction.ts) runs the existing user administration, template and work order callbacks with serializable isolation on PostgreSQL. SQLite retains its writer reservation and default transaction settings. Retry the entire callback at most twice with 25 ms and 50 ms delays for SQLite busy conflicts, Prisma P2034 or verified PostgreSQL adapter conflicts (40001 or 40P01). Prisma 7.10.1 can return a direct adapter error at commit. Keep authorization inside each attempt and irreversible effects outside. Do not retry unknown commit outcomes.

5B.1 passed `npm run test:postgresql`, `npm run check` (594 tests across 57 files) and the SQLite production build. Verified real PostgreSQL conflicts during a statement and at commit, plus a SQLite snapshot conflict. Deadlock classification used a simulated adapter error.

### 5B.2 administrator writes

[Administrator writes](../src/lib/auth/administrator-write.ts) recheck the acting account and its original deadline on every attempt. PostgreSQL takes a shared row lock on the administrator before checking the grant. SQLite retains writer reservation after authorization. Account timestamps and template revisions are checked inside the transaction. A deadline crossed during a write rolls back the changes. Credential generation precedes retries and delivery follows commit.

The isolated PostgreSQL tests exercise the transaction helper with competing account and template writes, actor locking and revoked access. SQLite service tests cover credential retries, stale edits, concurrent administrator deactivation and template publication.

5B.2 passed `npm run test:postgresql`, `npm run check` (596 tests across 57 files) and the SQLite production build. The temporary cluster was removed. Full PostgreSQL application workflows remain pending.

### 5B.3 work order writes

The [assignment concurrency rules](work-order-assignments.md#postgresql-concurrency) cover account eligibility, parent order locks and ordered batch locking. Each review retry uses a fresh copy of the submitted comments. The [shared concurrency checks](../src/lib/test-concurrency.ts) exercise the shared authorization and lock helpers with competing worker and reviewer updates, validate open assignment periods and reject a revoked reviewer. SQLite tests exercise the application services.

5B.3 passed the 253 focused SQLite work order tests, `npm run test:postgresql`, `npm run check` (596 tests across 57 files) and the SQLite production build. The temporary cluster was removed. End-to-end PostgreSQL service verification remains pending.

### 5B.4 cross-provider concurrency verification

The SQLite suite and disposable PostgreSQL runner now share checks for competing worker and reviewer claims, open assignment periods, revoked reviewers, stale template edits and reciprocal administrator deactivation. The PostgreSQL test synchronizes two transactions after both administrators hold their own shared locks. Each then tries to deactivate the other. The deadlock victim retries authorization and cannot deactivate the surviving administrator. SQLite serializes the same writes through its writer reservation.

5B.4 passed `npm run test:postgresql`, three shuffled runs of the SQLite transaction tests, `npm run check` (599 tests across 57 files) and the SQLite production build. The temporary cluster was removed. The tests exercise the transaction helpers, Prisma writes and database triggers. End-to-end PostgreSQL application acceptance remains in Phase 6.

### 5C atomic monthly reference allocation

The [allocator](../src/lib/work-orders/reference.ts) uses one parameterized upsert on both providers. Quoted identifiers preserve case and the increment references the stored counter explicitly. Allocation stays inside the order creation transaction. The [shared tests](../src/lib/work-orders/test-reference.ts) cover competing first and last allocations, rollback across two months, Jakarta year rollover and exhaustion without wrapping. The shared claim fixture also allocates its reference in the transaction that creates the order.

5C passed 46 focused tests, `npm run test:postgresql`, `npm run check` (600 tests across 57 files) and the SQLite production build. The disposable cluster was removed. 6A adds PostgreSQL import route and service verification. Browser acceptance remains pending.

### 5D.1 user directory

The [directory read helpers](../src/lib/directory-read.ts) preserve SQLite ASCII name ordering and provide repeatable-read snapshots for PostgreSQL. The [user directory](../src/lib/users/directory.ts) sorts PostgreSQL roles by text instead of enum declaration order. The public query still requires administrator access and validates filters. [Shared checks](../src/lib/users/test-directory.ts) cover casing, accents, literal search, role and status filters, null login dates, pagination and a peer commit between reads.

Verification passed with `npm run check` (601 tests across 57 files), `npm run test:postgresql` and the SQLite production build. The temporary PostgreSQL 17 cluster was removed.

### 5D.2 template directory

The [template directory](../src/lib/templates/directory.ts) uses quoted identifiers and boolean predicates on both providers. PostgreSQL orders normalized name keys with the C collation. Counts and pages share a snapshot. Search still reads the latest version and filters displayed labels before paging. [Shared checks](../src/lib/templates/test-directory.ts) cover overlapping draft and published filters, inactive templates, name and status order, Unicode normalization and latest versions.

PostgreSQL 17 integration checks passed. Both temporary cluster directories were removed. Run the repository checks after PostgreSQL cleanup because Prettier can scan the temporary client during teardown. The sequential run passed `npm run check` (602 tests across 57 files) and the SQLite production build.

### 5D.3 work order directory

The [shared directory](../src/lib/work-orders/directory.ts) uses the 5D.1 snapshot and ASCII sorting helpers. Administrator and worker entry points retain role checks and validation. PostgreSQL relies on the existing due date constraint while SQLite checks calendar validity during reads. [Shared tests](../src/lib/work-orders/test-directory.ts) cover due date ordering, priority and operational filters, waiting timestamps, page bounds, literal search, worker scope, proximity and exclusion of coordinates from results.

PostgreSQL 17 integration checks passed and the temporary cluster was removed. The repository checks passed with 603 tests across 58 files and the SQLite production build succeeded. PostgreSQL reviewer-specific queries, assignment directories and exports remain pending.

### 5D.4 reviewer queries, assignment directories and exports

[Reviewer lists and details](../src/lib/work-orders/directory.ts) share one eligibility predicate and still require the current submission. [Assignment directory](../src/lib/work-orders/assignment-directory.ts) searches keep reasons private, scope personal requests by requester and compare enum labels consistently. Nomination searches read eligible names and IDs only. Administrator searches also match email. Both filter and order eligible metadata in memory before returning ten options. Only those ten contribute workload counts. Include this cost in 5D.6.

Assignment pages and both exports use the shared snapshot helper. The register retains its 30-second timeout. Shared checks exercise review discovery and claims, assignment visibility and bounded export selection. Workbook generation and readback are covered in 5D.6.

PostgreSQL 17 integration checks passed and the temporary cluster was removed. The repository checks passed with 603 tests across 58 files, including expanded assertions in existing tests. The SQLite production build passed.

### 5D.5 dashboard, workload and historical reporting

The [overview](../src/lib/dashboard/overview.ts) shares the directory snapshot helper and preserves uppercase count aliases. Capacity includes idle users and uses PostgreSQL C collation for name ties. [Historical reporting](../src/lib/dashboard/historical-report.ts) retains fixed-cutoff batches of 200 immutable completions. [Monthly throughput](../src/lib/dashboard/throughput.ts) uses explicit text and bigint types for bound values in the union.

[Shared reporting checks](../src/lib/dashboard/test-reports.ts) follow an assigned order through submission, review and approval at midnight in Jakarta. They verify the transition between workload categories, availability and deadline previews, a one-millisecond delay and publication and completion in separate months.

The PostgreSQL 17 integration suite passed and the temporary cluster was removed. All 17 focused dashboard tests, repository checks (604 tests across 59 files) and the SQLite production build passed.

### 5D.6 cross-provider regression and performance

The [read regression suite](../src/lib/read-regression.test.ts) adds 1,000 eligible workers and 1,000 orders on each provider. It checks candidate ordering and the ten-result cap, the last page, literal search before pagination, tied preview ordering, dashboard counts and the workbook row limit. It generates and reads back the 100-row definition workbook and verifies reference order across both batches of the 1,000-row register. These checks exercise server functions. Browser and route acceptance remain in Phase 6.

The final paired local run measured median milliseconds across five sequential reads after one warm-up per operation. PostgreSQL also contains the earlier integration fixtures. These observations are diagnostic. They do not predict production throughput or establish latency targets.

| Operation             | SQLite | PostgreSQL 17 |
| --------------------- | -----: | ------------: |
| Replacement search    |    1.4 |           2.8 |
| Page 100              |    1.1 |           2.6 |
| Literal search        |    5.0 |           7.1 |
| Operational dashboard |    3.6 |           7.8 |

Candidate matching still reads eligible metadata into memory. Reassess with production-sized populations and concurrent requests in 6E. During workbook checks, pg 8.23.1 warned about overlapping queries on a transaction connection. Node deprecation tracing identified Prisma 7.10.1 PgTransaction.performIO. Review adapter compatibility before upgrading to pg 9. No dependency changes or warning suppression.

The PostgreSQL 17 suite passed with both provider cases. The disposable cluster and generated client were removed. Repository checks passed with 605 tests in 60 files and the SQLite production build succeeded.

### 5E evidence consistency and recovery

For a fresh upload whose commit result is uncertain, [cleanup](../src/lib/work-orders/evidence-storage.ts) now waits for the PostgreSQL parent row lock before looking up the file ID. The lookup runs in a separate statement. A failed check leaves the bytes for reconciliation. File I/O remains outside retried transactions.

[Shared tests](../src/lib/work-orders/evidence-recovery.test.ts) verify rollback, competing replacements, missing and corrupt files, recovery into a second marked directory and submitted-only retention after removal during corrections. PostgreSQL also checks that cleanup waits for the pending transaction. The tests use synthetic PNGs and mocked session identities with the real application routes and database guards. See [recovery and backups](features/work-order-execution.md#recovery-and-backups). Full matched database and storage restoration remains in 6E.

PostgreSQL 17 integration checks passed, including all four paired Vitest cases. The temporary cluster was removed. Repository checks passed with 606 tests across 61 files, and the SQLite production build succeeded. The existing pg deprecation warning from 5D.6 remains open.

### 5F maintenance and synthetic-data tooling

Administrator provisioning already uses the provider-aware client. The [synthetic CLI](../scripts/synthetic/cli.ts) and direct runner check SQLite settings before reserving paths. Persistent imports, verification of saved datasets, SQLite backups and schema fingerprints remain SQLite-only. Supporting persistent PostgreSQL imports would require a separately verified backup and recovery procedure.

The [PostgreSQL test runner](../scripts/test-postgresql.ts) supplies its isolated application client to the existing [verification profile](synthetic-data.md#postgresql-verification). It checks the same 30-order scenario and dashboard results before deliberate rollback, with temporary evidence and no saved account passwords. SQLite also rehearses a 1,000-order append, rollback and comparison against its backup.

The isolated SQLite rehearsal, PostgreSQL 17 suite and 11 focused tests passed. The temporary cluster was removed. The 10,000-order profile ran in dry-run mode only and reserved no directory. Repository checks passed with 609 tests across 61 files and the SQLite production build succeeded. The pg deprecation warning tracked in 5D.6 also appeared during synthetic verification.

### 6A functional regression

The [shared functional test](../src/lib/functional-regression.test.ts) previews and commits a user workbook, activates a worker and reviewer, checks single-use links and authenticates both accounts. An administrator creates and publishes a template. The test previews and publishes an imported order, recovers its receipt and retries confirmation. It then verifies claiming, starting, required-answer validation, submission, reviewer approval and persisted completion with the correct owners.

Run `npm run test:postgresql` for both provider cases, followed by `npm run check` and `npm run build` after cleanup. The test uses real import route handlers, password verification, service writes and database triggers. Session identities and invitation delivery are mocked. Browser navigation, live SMTP and deployment acceptance remain outside this check. The pg warning tracked in 5D.6 also appeared in this workflow.

PostgreSQL 17 integration checks passed, including six paired cases across three test files. The temporary cluster and client were removed. Repository checks passed with 610 tests across 62 files and the SQLite production build succeeded.

### 6B concurrency and data integrity

The [paired service test](../src/lib/work-orders/concurrency.test.ts) sends duplicate creation requests, conflicting answers at one revision and opposing final review decisions. It checks the stored order, immutable submission, decision, completion time and audit events after retries. SQLite uses a separate peer connection and PostgreSQL uses the runtime connection pool. Either valid decision may win. The existing suite also covers account revocation, allocation rollback, competing claims, evidence retention and PostgreSQL deadlock recovery.

The first full run exposed a stale release timestamp in the SQLite review migration fixture. Its release statements now set updatedAt so the assignment trigger can record a valid end time. Assertions and database constraints are unchanged. All 17 focused tests passed in three shuffled runs. PostgreSQL 17 integration checks passed with eight paired cases. The disposable cluster and client were removed. Repository checks passed with 611 tests across 63 files and the SQLite production build succeeded.

### Deferred PostgreSQL driver warning

**Deferred by the owner on 2026-12-29.** During synthetic verification, import, export and concurrency checks, pg 8.23.1 reports overlapping queries on one transaction connection. The trace recorded in 5D.6 passes through Prisma 7.10.1 and its PostgreSQL adapter. The warning says this behavior will be removed in pg 9. The tested workflows passed on the installed versions. Keep the warning visible and review the Prisma client, adapter and driver together before adopting pg 9 or sooner if transaction failures appear. Re-run `npm run test:postgresql` with Node deprecation tracing and verify both the trace and persisted results before closing this item. No driver upgrade or workaround was applied.

### 6C security and privacy

The [paired privacy test](../src/lib/auth/privacy.test.ts) uses synthetic session tokens with the real database session reader, role guards and register export route. It checks anonymous, expired, password-change, worker, reviewer and administrator access. Another worker cannot read assigned order details through either directory. The administrator directory excludes password and activation hashes. A cross-origin request is refused.

Revoking the administrator after workbook generation blocks delivery. The denial is private, prohibits caching and omits attachment and row-count headers. Reactivation leaves the old session revoked. NextAuth session transport and navigation redirects are simulated. Browser cookies, proxy settings and live deployment controls remain acceptance checks.

The PostgreSQL driver warning recurred during 6C and remains [deferred](#deferred-postgresql-driver-warning) at the owner's request. No dependency changes or warning suppression.

All 51 focused tests passed. PostgreSQL 17 integration checks passed with ten paired cases across five files. The disposable cluster and client were removed. Repository checks passed with 612 tests in 64 files and the SQLite production build succeeded.

### 6D directory, report and export parity

Extended the paired regression tests to follow a completed order through the monthly directory, register and approved report data. Monthly completion and throughput totals agree with the directory. The filtered register also preserves the expected order across all 100 matches for the literal search. PDF rendering remains covered separately.

PostgreSQL 17 integration checks passed, including ten paired cases across five files. Repository checks passed with 612 tests in 64 files and the SQLite production build succeeded. The [driver warning](#deferred-postgresql-driver-warning) recurred and remains deferred. Review before adopting pg 9 or sooner if query failures appear.

### 6E performance, deployment, backup and recovery

The [recovery rehearsal](configuration.md#backup-and-recovery-rehearsal) verified a SQLite backup and a PostgreSQL 17 custom archive restored to an empty database in the disposable cluster. Both matched a retained submission to copied evidence. PostgreSQL migration deployment, restored history and runtime access passed. The isolated PostgreSQL production build used generated settings without a live connection.

Local median milliseconds after warm-up across five reads, in order of replacement candidates, directory page, search and dashboard, were 1.4, 0.9, 4.6 and 3.4 for SQLite and 2.2, 2.5, 6.4 and 7.4 for PostgreSQL. Separate runs used the existing 1,000-order fixture. PostgreSQL included earlier integration fixtures. These figures do not establish production capacity. Live deployment, remote TLS, full-volume recovery and installation-specific recovery targets remain unverified.

All ten paired cases passed. Repository checks passed with 612 tests in 64 files and the SQLite production build succeeded. The disposable cluster and temporary workspaces were removed. The driver warning remains deferred.

### 6F acceptance review

Follow-up on 2026-12-30 — [ST-8 accepted controlled local PostgreSQL staging](postgresql-staging-acceptance.md#st-8-acceptance-decision). The original workspace remains on SQLite. Primary development provider selection and production deployment are separate decisions.

SQLite remains the active provider. PostgreSQL 17 passed isolated verification and is ready for a separately approved staging trial. This review does not authorize a production switch or transfer of SQLite data.

The PostgreSQL 17.12 rerun passed migration deployment, runtime privileges, two-hour session expiry and revocation, competing writes, ten paired cases across five files, and archive recovery with matching evidence. The temporary cluster and client were removed. The PostgreSQL production build result comes from 6E. The paired cases cover selected workflows. The full repository suite runs with SQLite.

Before enabling traffic, verify the [target installation](configuration.md#before-enabling-postgresql) with distinct role secrets, browser sign-in and revocation through the deployed proxy, HTTPS and secure cookies, remote database TLS where applicable, and representative load and recovery targets. Record a rollback plan and obtain cutover approval. The deferred mysql2 advisory and [driver warning](#deferred-postgresql-driver-warning) remain open.

The final repository checks passed with 612 tests in 64 files and the SQLite production build succeeded.

### Future changes

Review this tracker, the SQL inventory and AGENTS.md before each increment. Inspect current files, propose the smallest change and wait for approval. Obtain separate authorization for dependency changes, migrations and disruptive operations. Record checks, skipped verification and unresolved risks here. Use isolated test data and run the applicable tests, `npm run check` and `npm run build`. Verify the two-hour session limit, revocation triggers, concurrent writes and matching database and evidence recovery before acceptance.
