# PostgreSQL staging acceptance

## Checkpoint

2026-12-30 — ST-8 complete. [Local staging accepted](#st-8-acceptance-decision). The staging production build was reachable at `http://127.0.0.1:3100` during review. Use that exact origin in every staging profile. The original workspace still selects SQLite. No provider change or data transfer is approved by this decision.

See the [6F baseline](database-portability.md#6f-acceptance-review), [configuration and staging procedure](configuration.md#postgresql-17-verification-and-staging), [authentication requirements](security/authentication.md) and [synthetic data safeguards](synthetic-data.md). Prior results include 612 SQLite suite tests, ten paired cases and both builds. No prior result counts as browser acceptance.

## ST-1 observations

Read-only checks on 2026-12-29 used the two application-specific logins and explicit read-only transactions. No administrator login was needed. Evidence below records observations at inspection time.

- Windows service `postgresql-x64-17` running. PostgreSQL 17.12 accepts connections at `127.0.0.1:5432`. Node 26.15.0, npm 11.21.3, pg_dump and pg_restore 17.12 available.
- Database `workforce` belongs to `postgres`. Both logins resolve schema and search path to `workforce`. Schema and all 16 tables belong to `workforce_migration`. No other connected database sessions were observed during the inventory. Reconfirm exclusive use before writes or service maintenance.
- Five completed migration entries, none rolled back. All five SHA-256 checksums match local migration SQL. All 15 other tables have zero rows, including users, evidence and counters. All 28 application triggers enabled. No sequence objects. This inventory does not establish full schema equivalence.
- Both roles can log in. Neither has elevated role flags, role memberships, database creation rights within the target or CREATE on public. Only the migration login can create in the application schema. No custom default ACL entries found for that owner. Runtime table privileges match the [grants migration](../prisma/postgresql/migrations/20261228000100_runtime_privileges/migration.sql). Only `responses_fit` is executable in the schema by the runtime login. Migration history and template reservations are private.
- Original workspace `wfm` has SQLite configuration, a SQLite generated client, an existing database file and a separate evidence directory with its marker. No file-content baseline taken while development may be active.
- Sibling paths `wfm-staging` and `wfm-staging-data` were absent. No TCP listener on port 3100. Recheck before creation and startup. Write access and available installation capacity remain to be verified.

## ST-2 preparation

2026-12-29 — CLI verification passed for workspace preparation. Read-only preflight found five migration entries, zero rows across the other 15 tables and no other connected sessions at inspection time.

- Sibling workspace `wfm-staging` contains 614 allowlisted files matching the source after `npm ci`. Source SHA-256 snapshot `324677c52fea54e010a9d76c44adf51b155e7d74dbe2b44bd7c9ca3652cdf09b` covers sorted relative paths followed by each file's binary SHA-256 digest. No copied SQLite files, generated client or Next build.
- Locked installation succeeded. Both high npm findings refer to the previously deferred mysql2 advisory, directly and via Prisma. npm also flagged deprecated prebuild-install and install-script policy warnings for Prisma, its engines, argon2 and better-sqlite3. No overrides or approvals added.
- Private staging .env passed Next development environment loading and application database and authentication validation. Runtime login only, independent stable authentication secrets, local origin and SMTP disabled as specified below. Both staging roots restrict access to the current user, SYSTEM and local administrators. Evidence directory contains only the regular marker.
- Private `wfm-staging-data/st2-baseline.json` holds fingerprints and counts. Before and after preparation, one SQLite file without sidecars, 44 evidence directory files including the marker, and the original .env and generated client internal class matched. For each group hash the sorted names in sequence, feeding SHA-256 the UTF-8 JSON array [name, size in bytes, mtimeMs] then raw file bytes. Use the original relative database path and any -wal, -shm and -journal sidecars, flat evidence filenames, and forward slashes for project paths. Record intervening normal development writes before comparing at ST-7.

**ST-SEC-01 — Local exception accepted by the owner on 2026-12-29.** Both PostgreSQL passwords remain unchanged and identical for local convenience. Anyone with the runtime password can authenticate as the schema owner. Role grants can be tested locally, but credential isolation cannot be claimed. Keep the trial on loopback. Require distinct secrets before shared or production deployment. Do not record credentials here.

## Execution sequence

1. ST-1 completed the read-only inventory and created this record.
2. ST-2 completed workspace preparation and verified the private sibling storage `wfm-staging-data/evidence`. Use the original workspace for this tracker.
3. ST-3 completed migration status, client generation, runtime checks, interactive bootstrap and startup. To restart from the sibling staging directory when port 3100 is free, use `npm.cmd run dev -- --hostname 127.0.0.1 --port 3100`. The administrator already exists.
4. ST-4 mandatory checks, ST-5 and ST-6 completed using separate browser profiles and fictional records. Keep persistent synthetic commands SQLite-only.
5. ST-7 completed the approved service restart, backup rehearsal, session checks and provider switch. Resume the staging production build from the sibling workspace with `npm.cmd run start -- --hostname 127.0.0.1 --port 3100` only if the server has stopped.
6. ST-8 completed the evidence review. Retain the results below as the baseline for the tested source snapshot.

## ST-8 acceptance decision

**Accepted for controlled local use on PostgreSQL 17.12.** All 86 distinct scenario IDs passed within the stated scope, including 61 mandatory and 25 representative checks. The count includes E06 once. These are operator and technical acceptance checks, separate from the automated regression suite.

| Scope                                | Passed | Evidence                                                                            |
| ------------------------------------ | -----: | ----------------------------------------------------------------------------------- |
| A — Initialization and startup       |  10/10 | ST-1–ST-3, ST-7 and fresh production-mode sign-in confirmed by the operator in ST-8 |
| B — Authentication and authorization |  15/15 | ST-4 browser results, ST-5 role denial recheck and ST-7 unchanged deadline          |
| C — Work order lifecycle             |  21/21 | ST-5 two attempts, assignment continuity, approval and evidence integrity           |
| D — Administration                   |  12/12 | ST-6 account, assignment, amendment, cancellation and workbook checks               |
| E — Reports and dashboard            |  11/11 | ST-5 historical downloads, ST-6 ledger reconciliation and ST-7 regenerated reports  |
| F — Persistence                      |    9/9 | ST-7 paired backups, isolated restores and application and service restarts         |
| G — Provider switching               |    8/8 | ST-7 read-only SQLite smoke test, PostgreSQL return and ST-8 preservation check     |

ST-8 confirmed that the 614 allowlisted files in both workspaces matched the ST-2 source digest. The generated providers were SQLite in the original workspace and PostgreSQL in staging. The original SQLite database, evidence, configuration and generated client fingerprints still matched ST-2. The operator confirmed fresh administrator sign-in and dashboard access in production mode, separately from the surviving session in ST-7. Later logins can change audit data after the ST-7 snapshots.

No unresolved critical or high-severity application defect was identified in this trial. ST-ENV-01 was resolved by using the configured origin. ST-SEC-01 remains an owner-accepted local risk. The two role names enforce different grants, but the shared password permits migration-owner access. The deferred mysql2 advisory and pg driver warning remain open in the [portability record](database-portability.md). Reassess before dependency upgrades or deployment.

**Development recommendation.** Prefer PostgreSQL for daily development if it remains the deployment target. Decide separately whether to reserve the current database for staging or repurpose it after preserving the fixtures. Keep a single editable source workspace, separate provider builds and the SQLite regression suite. The persistent demo generator still requires SQLite. Before adopting PostgreSQL, approve the development database and evidence locations, credentials, source refresh procedure and SQLite fallback. No automatic synchronization is provided.

**Deployment limits.** This trial covered loopback HTTP, five fictional accounts, 16 orders, one populated reporting month and one empty month. SQLite smoke testing avoided authenticated writes. The two-hour boundary was covered by prior automated tests. Before shared or production use, separate the passwords, verify HTTPS, proxy and cookie behavior, validate remote database TLS if applicable, test representative load and rehearse protected off-host recovery against agreed targets. Obtain a separate deployment and rollback decision.

## Scenario register

All scenarios below passed. P0 is mandatory and P1 covers representative operations. The execution record distinguishes manual observations from database, file and HTTP checks.

| IDs          | Priority | Method                    | Procedure and expected result                                                                                                                               |
| ------------ | -------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A01–A08      | P0       | CLI and operator          | Verify isolation, target, history, grants, generated provider and evidence path. Bootstrap once and start the loopback development server.                  |
| A09–A10      | P1       | CLI and browser           | Build and start production mode. Sign in and retrieve a dashboard, evidence, Excel and PDF.                                                                 |
| B01–B04      | P0       | Browser                   | Anonymous dashboard access requires login. Administrator signs in, navigates and logs out. Protected access then fails.                                     |
| B05–B09      | P0       | Browser                   | Administrator creates worker and reviewer in Users. Worker must change temporary password and cannot reuse it. Reviewer activates and signs in.             |
| B10–B14      | P0       | Browser and database      | Reject cross-role pages and mutations. Deactivate, reactivate and reset credentials. Old sessions stay revoked.                                             |
| B15          | P1       | Browser                   | Valid sessions survive restart within the original absolute deadline.                                                                                       |
| C01–C05      | P0       | Browser                   | Administrator publishes a template with required answers and evidence, then publishes STG-001. A later template version preserves the original association. |
| C06–C11      | P0       | Browser                   | Worker claims, starts, saves and reloads a draft, uploads A and submits attempt one.                                                                        |
| C12–C18      | P0       | Browser                   | Reviewer claims and requests revision. Original worker revises, replaces A with B and resubmits. Same reviewer approves.                                    |
| C19–C21, E06 | P0       | Browser, SQL and files    | Administrator checks assignments, two attempts, review history, final approval and original template. Download both snapshots and verify sizes and hashes.  |
| D01–D07      | P1       | Browser                   | Manage users, amend, release, reassign and cancel eligible separate orders. Confirm ownership and history.                                                  |
| D08–D12      | P1       | Browser                   | Preview and publish workbook rows once. Invalid input creates no unintended rows. Check search, filters, ordering and pagination.                           |
| E01–E05      | P1       | Browser and files         | Compare filtered register across pages and approved PDF answers, comments and applicable attachments with source records.                                   |
| E07–E11      | P1       | Browser and ledger        | Reconcile dashboard workloads, throughput, completion and historical month filters against the event ledger. Include an empty month.                        |
| F01–F09      | P0       | Operator, browser and CLI | Capture baseline, restart app and separately restart PostgreSQL. Verify sessions, records, evidence, reports and original SQLite isolation.                 |
| G01–G08      | P0       | Operator and browser      | Stop staging. Verify original client and settings, compare baseline, smoke-test SQLite, then return to staging. Check independent data and evidence.        |

## Results and issues

2026-12-30 — A01–A08 passed by CLI, operator and HTTP checks. The separate migration process reported five migrations and an up-to-date schema. No migrations ran. Prisma 7.10.1 validated and generated the PostgreSQL client. The runtime factory connected as `workforce_app` to database and schema `workforce`. User insertion was allowed, schema creation, history reads and migration role membership denied. The staging evidence marker and path passed inspection. The operator confirmed private bootstrap. Counts changed from zero users to one active administrator with zero orders. The original SQLite, evidence, configuration and generated client fingerprints matched ST-2.

The listener bound only to 127.0.0.1 on port 3100. Anonymous GET checks returned 200 with a password input on /login, 307 to /login on /dashboard and 200 with an empty session on /api/auth/session. Production startup remains pending.

2026-12-30 — ST-4 results

- B01–B04 passed by operator browser confirmation. Anonymous dashboard navigation required login. Administrator login, navigation to Users and Templates, logout, renewed login requirement and sign-in succeeded. The runtime database showed one active administrator with a recorded login and no orders.
- Supplementary anonymous HTTP checks passed. Dashboard, Users and user-import template returned 307 to login. An empty same-origin POST to the user-import commit endpoint returned 401 with private, no-store caching and no attachment. These checks do not establish authorization for authenticated roles.
- B05–B09 passed. The operator confirmed temporary worker login, mandatory change before dashboard access, rejection of the previous temporary password, permanent login and reviewer activation by manual link followed by login. PostgreSQL showed the worker progressing from mandatory change to normal access. One active user per role had a recorded login. Initial session versions after setup were worker 2, reviewer 1 and administrator 0.
- B10–B11 browser navigation and protected download checks passed. Each operator profile could open its own directory. Cross-role pages redirected, the worker could not access Users and neither role downloaded the administrator import template.
- B10–B11 protected operation passed on repeat during ST-5. Both signed-in non-administrator profiles confirmed HTTP 403 with “Sign in as an administrator.” for an empty POST to the user-import commit endpoint on the configured numeric origin. The message distinguishes role denial from an origin mismatch.
- B12–B13 passed by operator confirmation. The worker session was denied after deactivation and remained denied after reactivation. Fresh sign-in succeeded. During additional testing the operator intentionally promoted the test account. Two database checks showed two administrators and no worker. After the operator restored the worker role and signed in, PostgreSQL confirmed one active account per role, worker session version 12 and no outstanding mandatory changes. Intermediate versions cannot be attributed to individual actions.

- B14 passed by operator confirmation of reset, old session rejection, mandatory change and fresh worker sign-in. The final read showed the same worker version 12 as after role restoration. It confirms the final state only. All three roles were active with recorded logins, no mandatory changes and no work orders.
- B15 deferred to ST-7 F03 and passed there.

2026-12-30 — ST-5 results

- C01–C05 passed. The initially empty staging database had one active account per role. The administrator saved and published STG Pump Inspection v1 with mandatory Reading and PNG Photo fields. The unassigned high-priority STG-001 Pump Inspection was published as WO-202612-000001. Publishing v2 with Reading v2 left the order on v1.
- C06–C09 passed. The worker claimed and started the order, saved 17 and confirmed it after refresh. The database showed IN_PROGRESS, the original assignment, a saved draft with 17 and the matching audit events.
- ST-ENV-01, resolved local configuration mismatch. Selecting light.png in My Work on localhost:3100 blocked C10 with 403 Invalid request origin. No evidence rows or attempts were created. The evidence PUT route compares Origin to NEXTAUTH_URL before session and file processing. Anonymous probes reached the session guard on 127.0.0.1 and failed origin validation on localhost. Retrying from the configured numeric address succeeded. No application fix or additional regression test needed.
- C10–C11 passed. The worker uploaded light.png from the staging public map sprites and submitted reading 17. PostgreSQL showed AWAITING_REVIEW and one attempt linked to the original v1 fields. Stored bytes matched the source and metadata.
- C12–C17 passed. The reviewer claimed attempt 1 and finalized REQUEST_REVISION with “Recheck reading and replace photo”. The worker saw feedback, changed 17 to 18, replaced the PNG with light@2x.png and resubmitted. PostgreSQL showed UNDER_REVIEW with the same assignees and two distinct evidence links. Only B was current. Both submissions retained v1.
- C18–C21 and E06 passed. The same reviewer approved attempt 2 with “Verified corrected reading”. The administrator confirmed both histories and downloaded both images. The order had 14 history events, including the submission and decision events linked to each attempt. One assignment per role matched the original claim and ended with COMPLETED at the approval timestamp. Both database file sizes and SHA-256 values matched private storage. The two downloaded images independently matched their original staging files.

| Attempt | Reading | Decision           | Bytes | SHA-256                                                            |
| ------- | ------- | ------------------ | ----: | ------------------------------------------------------------------ |
| 1       | 17      | Revision requested | 16174 | `b6a34640917bdc57d0bd080836db33376371a3312ebe7b849045268015de3481` |
| 2       | 18      | Approved           | 28852 | `23f6e9df27c2e9a14385763980a24e3608966bfc8192a106058bc2ca959ab563` |

ST-6 opening ledger for December 2026 in Asia/Jakarta. WO-202612-000001 was published on December 30 at 12:00:21 and completed at 12:08:44. One publication, one completion, two submissions, one revision request, one approval, no cancellation, no remaining active assignment and no deadline. Keep this order intact for PDF and recovery checks.

2026-12-30 — ST-6 results

- D01–D02 passed. The operator created and activated a second worker and reviewer, edited the new worker and cycled that account through deactivation and activation. PostgreSQL confirmed five active accounts with setup complete.
- D08–D10 passed. Two local Excel fixtures in the sibling wfm-staging-data directory used the existing blank template. ST6-invalid.xlsx failed priority validation as intended. ST6-valid.xlsx created exactly 15 drafts using v2, STG Batch 002–016, matching the reference suffixes. Priorities were high through 013 and normal thereafter. The operator selected the 15 drafts on a 25-row page and published once. Do not reimport these files.
- D03 and D07 passed. The operator amended 002 to a December 31, 2026 deadline and cancelled 016. Database checks confirmed both changes, one amendment event, one cancellation event and 16 publications including ST-5.
- Assignment baseline. The original worker claimed 003–005 and submitted 005 with reading 25. The original reviewer claimed 005. The database showed 003 and 004 unstarted and 005 under review.
- D04–D06 passed. The operator used administrator assignment history. PostgreSQL confirmed the worker period on 003 ended RELEASED without replacement. The original worker period on 004 and reviewer period on 005 ended REASSIGNED with one replacement each and matching audit events. The original worker and submission stayed on 005.
- D11–D12 and E01–E02 passed. The operator searched STG Batch, filtered High priority and sorted by ascending reference. Page one showed 002–011 and page two 012–013. The operational register exported from page two contained all 12 records in order. Readback matched references, titles, priority, template version, publication, execution, cancellation, assignees and change indicators. Excel stored the amended December 31 deadline as a date matching the database calendar day.
- E03–E05 passed. The operator verified reading 18 and “Verified corrected reading” on the completed order PDF. Local inspection confirmed two pages and exactly one embedded attachment matching light@2x.png byte for byte. E06 already passed in ST-5. The two operator downloads ST6-register.xlsx and ST6-report.pdf contain staging data. Keep them private.

- E07–E11 passed. The operator confirmed the live dashboard matched the action ledger and independent staging record counts. There were 14 active orders, 12 unclaimed, one in execution (004), one under review (005), one upcoming (002), none overdue and no pending requests. Two workers and two reviewers were below capacity. Deadline counts are time-sensitive.
- December 2026 showed 16 first publications, one completion and one cancellation. Each order had one publication event. The sole completion had one revision, zero first-pass approvals and no deadline. Its drill-down returned WO-202612-000001. November had zero completions and selecting it left live metrics unchanged. This covers one populated and one empty month.

2026-12-30 — ST-7 results

- F01 passed. The SQLite database, evidence, original environment and generated client matched ST-2 before staging shutdown. With no database clients connected, the staging development process tree required forced termination after a normal stop failed. The private sibling data directory contains ST7-backup (before reviewer changes) and ST7-pre-restart (after). Each holds a custom PostgreSQL archive, matching evidence directory and integrity manifest. Protect both as sensitive local data. These are local rehearsal copies, not an encrypted off-host recovery plan.
- Both archives restored successfully into separate disposable PostgreSQL 17 clusters. All 16 tables matched the source fingerprints, 28 application triggers were enabled and all three evidence files matched their recorded sizes and SHA-256 digests. Disposable clusters were retired. No restore touched the persistent database.
- A09, A10 and F02 passed. The staging production build succeeded. The loopback production server returned HTTP 200 for login. The operator refreshed an existing administrator session after the development-to-production restart, confirmed 14 active orders and viewed both historical images.
- With approval the operator deactivated and reactivated the original reviewer who had no open assignments, completing fresh setup separately. The account session version advanced from 1 to 5. Five users remained active with no pending password changes. Keep the newer backup for this state.
- F05–F06 database checks passed. Before the separately approved restart the PostgreSQL listener matched the Windows service. There were no other clients, prepared transactions, replication connections or dependent services. The postmaster start time changed to 12:36:32 Asia/Jakarta. All 16 table fingerprints and three evidence files matched the newer backup after restart. The production application returned to loopback port 3100.

- B15, F03–F04 and F06 browser checks passed. The operator compared the administrator session deadline before and after the combined application and service restart. The deadline was unchanged, the dashboard loaded, and the old reviewer session required sign-in. This verified persistence within the original lifetime. Exact expiry boundaries remain covered by the automated suite.
- F07–F08 passed. The operator downloaded both historical images, PDF and unfiltered register after restart. Both downloads matched the source PNGs and database sizes and SHA-256 values. The two-page report contained only the approved original attachment. All 16 references and checked fields matched the database, including titles, priorities, template versions, statuses, assignees, cancellation and deadlines.
- F09 and G01–G08 passed. After stopping staging, SQLite Prisma resolved the expected database file and read user and work order counts. The separate evidence directory and marker were verified. The original production build on loopback port 3000 returned a login form, a protected dashboard redirect and an empty anonymous session. No development sign-in or write was attempted. The original database, evidence, environment and generated client fingerprints matched ST-2 before and after the smoke test.
- After stopping the SQLite listener, the staging production build returned HTTP 200 on port 3100. All 16 PostgreSQL table fingerprints and all three evidence files still matched ST7-pre-restart. The runtime client retrieved the completed order with both v1 submissions, original decisions, 14 history events and verified evidence. Keep private backup copies and downloads protected. No shared deployment or change of primary provider was authorized.

For each execution append date, scenario ID, method, status (passed, failed, blocked or deferred), actual outcome, sanitized evidence reference, issue ID and next action. Keep individual results separate when a group is partially complete.

For defects record category, severity, impact, affected component, reproduction steps, expected and observed behavior, evidence, proposed remedy, regression needs and resolution status. Stop affected work on suspected data loss, cross-environment writes or security failures. Propose fixes before implementation.
