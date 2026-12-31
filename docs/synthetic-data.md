# Local dashboard data

Use Node 26 and npm on Windows. The tools run only when requested. There is no app setting, automatic seed, reset command, or change to the application schema.

| Profile       | Admins / workers / reviewers | Templates / versions | Orders | PNG files | Storage relative to the project                 |
| ------------- | ---------------------------- | -------------------- | ------ | --------- | ----------------------------------------------- |
| verification  | 1 / 5 / 3                    | 3 / 5                | 30     | 6         | `../wfm-synthetic/verification-202612`          |
| demonstration | 2 / 20 / 5                   | 6 / 10               | 1,000  | 40        | Existing development database and evidence root |
| performance   | 2 / 100 / 25                 | 12 / 20              | 10,000 | 100       | `../wfm-synthetic/performance`                  |

## Run

The seed and verify commands require a SQLite client and SQLite settings. The demonstration flag cannot override this restriction.

Run from the project root. Keep the project and its sibling backup directories private and outside shared or synced folders. Use a local, migrated development database. The demonstration command requires `DATABASE_URL=file:./prisma/dev.db`, an absolute local `EVIDENCE_ROOT` with its existing `.wfm-evidence` marker, and an unrestricted email domain or `@example.org`. All profiles use Asia/Jakarta. Keep the same configuration for Next and the CLI. Avoid conflicting shell or local environment overrides.

```powershell
npm run seed:demo -- --profile=verification
npm run verify:demo -- --profile=verification
npm run seed:demo -- --profile=demonstration --seed=42 --allow-development-db --dry-run
```

Stop the dev server and other writers before importing. Review the printed targets and counts. Dry run checks prerequisites without reserving a dataset or rehearsing the writes. Only approve the development flag on a private development installation. The import adds real login-capable administrators.

```powershell
npm run seed:demo -- --profile=demonstration --seed=42 --allow-development-db
npm run verify:demo -- --profile=demonstration --allow-development-db
npm run dev
```

The normal app includes both existing and generated records. There is no environment switch to undo. Live metrics change with time and subsequent edits. Run verification immediately after generation. It reuses the saved date and pre-import counts, so later changes to orders, assignments or accounts can fail the checks legitimately.

The isolated commands initialize a new SQLite file from the existing migration SQL and a separate evidence directory. They do not run migrations against development. Performance is opt-in only via `npm run seed:demo -- --profile=performance --seed=42`. Allow more time, disk space and memory for twelve months of service calls and snapshot checks. No performance benchmark is implied.

Use `--date=YYYY-MM-DD` for a past or current Jakarta reference day. Data ends at local midnight starting that day. The first of a month gives a partial month concentrated at midnight. Seed defaults to 42 and accepts unsigned 32-bit integers. The same date, seed, settings and initial population reproduce business scenarios. IDs, password hashes, file names, tie ordering and references allocated after existing orders may differ. Verification always uses seed 42 and noon on 23 December 2026 with both workload recommendations set to two inside the runner.

## Accounts

The first accounts are `wfm.demonstration.admin1@example.org`, `wfm.demonstration.worker1@example.org` and `wfm.demonstration.reviewer1@example.org`. Two workers and one reviewer are inactive in the demonstration. Each active account has a different random password. The database stores Argon2id hashes. Only the generating Windows account on the same machine can normally decrypt the DPAPI file. Copy one password in a private session and clear the clipboard after use. Avoid clipboard history and synchronization.

```powershell
$secret = Get-Content -Raw ..\wfm-backups\synthetic-data\accounts.dpapi | ConvertTo-SecureString
$accounts = [System.Net.NetworkCredential]::new('', $secret).Password | ConvertFrom-Json
Set-Clipboard -Value $accounts.'wfm.demonstration.admin1@example.org'
Remove-Variable accounts, secret
```

The isolated profiles keep their own accounts file beside the manifest. The generator disables SMTP in its child process and skips onboarding. Ordinary application actions still use the configured mail settings.

## Safety and recovery

Use only trusted local SQLite files. The [safety checks](../scripts/synthetic/safety.ts) use three Prisma `$queryRawUnsafe` calls. Two run fixed integrity and foreign-key checks. The third reuses a row fingerprint query assembled from schema metadata. Before building that query, inspection rejects empty table or column names and any characters outside ASCII letters, digits and underscores. This includes columns of `_prisma_migrations` when present, even though schema comparison excludes that table. SQLite backup, migration replay and PRAGMA checks also require separate review for any new provider.

The fixed demonstration directory `../wfm-backups/synthetic-data` reserves one run across dates and seeds. The generator also rejects existing demonstration emails and matching template names. It uses SQLite backup for `before.db` and copies the entire flat evidence directory into `evidence`. Checks include schema and trigger comparison, SQLite integrity, foreign keys, original row fingerprints, file hashes and monthly counters including historical references. Links and unexpected subdirectories are rejected. The backup includes sensitive original data. Protect it like the live database.

A dedicated Vitest process supplies generated actors, a historical clock and a shared Prisma transaction to existing lifecycle services. Users, validated template versions and evidence are created directly. The app's reference allocator advances each month from its high-water mark. Exhaustion at 999999 aborts generation. Evidence is a small local placeholder PNG created exclusively under a fresh UUID. It tests file access and snapshot retention, not photo quality or large uploads.

The writer lock covers database validation and insertion. SQLite cannot roll back files. Keep other writers stopped until the command finishes. An interrupted run can leave a reservation, encrypted credentials or unreferenced files. Check stage markers, `files.jsonl`, database references and hashes before any recovery. A journal entry records intent and does not prove a file was created. Treat a missing `ready` marker as incomplete, including a possible commit without a report. Never retry by clearing a marker alone. No cleanup or restore runs automatically.

The successful `manifest.json` records the generated identities, template versions, work order IDs and references, counts, sequence changes, dashboard deltas and elapsed time. For regeneration use a fresh private workspace with unused sibling paths and a clean development population, or separately review recovery from the matching database and evidence backup. Restore to a separate location first. Replacing live storage would discard subsequent changes. Isolated datasets can be archived as a whole before recreating them.

## PostgreSQL verification

Use `npm run test:postgresql` with either application provider selected with the [disposable test setup](configuration.md). The test runner supplies its temporary PostgreSQL client and application login directly. The synthetic CLI cannot select this path. The fixed verification profile uses the same schedule, service calls and dashboard checks as SQLite. It creates 30 orders in one transaction, writes six PNGs to temporary private storage, and saves no credentials. The test deliberately rolls back, checks that no users remain and removes its temporary storage. Administrator bootstrap then runs against the empty installation.

Demonstration imports and the performance profile remain SQLite-only. Their file backup, schema checks and recovery procedure depend on SQLite. Do not point these commands at a PostgreSQL installation.

## Verification cases

December references 1 through 5 cover normal completion, worker handoff, reviewer handoff with a saved draft, three revisions and an overnight late approval. November reference 1 was unpublished and republished in December. October reference 2 finishes at midnight on November 1, one millisecond after its deadline. Earlier months exercise returning workers, inherited submissions and cancellation.

| December measurement                          | Expected                            |
| --------------------------------------------- | ----------------------------------- |
| Active / unclaimed / execution / review       | 16 / 3 / 7 / 6                      |
| Overdue / pending requests                    | 5 / 3                               |
| Worker loads / reviewer loads                 | 3, 2, 1, 1, 0 / 3, 2, 0             |
| Completed / first pass / mean revisions       | 6 / 50% / 1                         |
| Revisions by bucket                           | 3, 1, 1, 1                          |
| Execution mean / median                       | 70 / 60 minutes                     |
| Final review mean / median                    | 35 / 30 minutes                     |
| First publication to completion mean / median | 815 / 405 minutes                   |
| On time / late / undated                      | 3 / 2 / 1 (60% on time)             |
| Mean delay / maximum delay                    | 21,600,001 / 36,000,001 ms          |
| July through December first publications      | 1, 1, 1, 2, 1, 22                   |
| Completions / cancellations by month          | 1, 1, 0, 1, 1, 6 / 0, 0, 1, 0, 0, 1 |

The isolated rehearsal runs with `node node_modules/vitest/vitest.mjs run --config scripts/synthetic/vitest.config.ts` without a CLI command. It populates temporary storage, backs it up, tries a demonstration append, deliberately rolls it back and compares the original population. Standard tests cover argument refusal, reproducibility and counter capacity.
