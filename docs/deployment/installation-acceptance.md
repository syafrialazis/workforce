# Clean installation acceptance

**R4 closed on 2026-12-31.** SQLite and PostgreSQL 17 passed clean installation on the tested Windows x64 workstation. Both production builds served authenticated requests over loopback. The two Windows observations below remain relevant to installers. Public release approval and [site acceptance](../security/deployment-checklist.md) remain separate decisions.

## Tested source

Two independent copies of the same 662-file source snapshot were prepared from the local distribution inventory. Neither inherited installed dependencies, generated clients, build output, an environment file, database, evidence or map archive. Both matched the source fingerprint before cleanup. R4-F adds this document to the [inventory](../distribution-inventory.md), bringing the proposed distribution to 663 files.

| Item                           | Verified value                                                          |
| ------------------------------ | ----------------------------------------------------------------------- |
| Application                    | Workforce Management 0.1.0, pre-release                                 |
| Runtime                        | Windows x64, Node.js 26.15.0, npm 11.21.3                               |
| Framework and database tooling | Next.js 16.5.1, Prisma 7.10.1, better-sqlite3 12.11.1, PostgreSQL 17.12 |
| R4-B source fingerprint        | `274db0573a94f242e1702d64b77b73c475781ec0cb97f3fa70ad63cd9183e5ea`      |
| package-lock.json SHA-256      | `5027230c4fdb9f840f24aa0b279e545ef710855c80bdde3ccd2552fe6f16c705`      |

To compare the tested snapshot, sort the included relative paths with JavaScript's default string ordering and use forward slashes. For each path append the UTF-8 path, a NUL byte, the lowercase hexadecimal SHA-256 of the file bytes and LF to a SHA-256 hash. The result identifies those source contents, not a ZIP file or Git commit. Record a fresh identifier for the final candidate.

## Verification sequence

For installation instructions see the [self-hosting guide](README.md) and [database setup](databases.md). This record describes what was exercised.

1. Run `npm ci --include=dev --strict-peer-deps --no-fund --fetch-retries=2` in each fresh copy. Each installed 940 packages. All 47 direct package versions matched the lockfile. The initial native checks loaded the SQLite binding, verified an Argon2 hash, processed a PNG with Sharp and ran the Prisma schema engine.
2. Derive private settings from [the example](../../.env.example). Use fresh independent secrets, an isolated evidence directory with its marker, loopback origins, disabled SMTP and `MAP_ENABLED=false`. Select only one provider in each copy.
3. Validate the selected schema, generate its client, apply the existing migrations with the installed Prisma CLI using `migrate deploy`, then check `migrate status`. The provider details below matter when reproducing the installation.
4. Run `npm run admin:create` interactively. Check the persisted account and repeat the command to confirm duplicate rejection. Run `npm run check` and `npm run build` in each copy.
5. Start the production server on a dedicated loopback port. Make HTTP requests through the normal credentials flow, compare workbook bytes with the bundled files, sign out and verify the persisted login timestamp.

| Check                        | SQLite (R4-D)                                                                                      | PostgreSQL (R4-E)                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Database setup               | Explicitly created an empty local `prisma/dev.db` as in [local setup](../../README.md#local-setup) | Fresh loopback cluster, dedicated database and schema, separate migration and runtime logins |
| Migration and integrity      | 15 migrations, integrity check OK, no foreign key violations, revocation trigger present           | Five migration names matched, all constraints validated, revocation trigger enabled          |
| Bootstrap                    | One active administrator, duplicate refused                                                        | One active administrator, duplicate refused                                                  |
| Repository checks            | 626 tests in 65 files passed on retry                                                              | 626 tests in 65 files passed on first run                                                    |
| Production build and startup | Passed                                                                                             | Passed                                                                                       |
| Anonymous access             | Login page available, empty session, protected dashboard redirected to login                       | Same                                                                                         |
| Authenticated access         | Administrator session, dashboard, user directory and work order directory returned successfully    | Same                                                                                         |
| Downloads and sign-out       | Both Excel templates matched byte for byte. Session empty after sign-out                           | Same                                                                                         |

The default test suite uses isolated SQLite for database-backed tests even with PostgreSQL selected. R4-E additionally ran the four [PostgreSQL SQL suites](../../prisma/postgresql/tests/) covering identity and templates, work order lifecycle, submissions and reviews, and runtime privileges. All passed. The [evidence recovery test](../../src/lib/work-orders/evidence-recovery.test.ts) also passed on both providers. One historical file from the PostgreSQL case independently matched its submission record by size and SHA-256.

## Windows observations

- **Test cleanup.** The first SQLite run passed 625 of 626 tests. Windows returned `EPERM` during disposal of a generated test client. The failure repeated in isolation under elevated execution. Under ordinary sandbox permissions the same six tests and then the full suite passed unchanged. The cause remains unconfirmed. Prefer an ordinary account and investigate any recurrence before removing scratch files. Never sweep other runs' directories.
- **Application shutdown.** Ctrl+C through the terminal integration left the Next.js listener active for both providers. Each identified test process required a targeted stop. Both application ports were released. PostgreSQL stopped normally through `pg_ctl`. Verify graceful shutdown under the intended [Windows service supervisor](windows.md) before site approval.

## Dependency decisions

- The owner deferred changes for the deprecated `prebuild-install@7.1.3` dependency of better-sqlite3. Reassess when updating the SQLite stack or if native installation fails.
- npm warned that installation scripts for @prisma/engines, argon2, better-sqlite3 and prisma lacked explicit `allowScripts` entries. Installation succeeded without changing npm policy. Review the scripts against the target site's policy.
- Both lockfile audits reported two high entries from the same [deferred MySQL advisory](../security/security-assessment.md#advisory-decisions). No forced dependency updates were applied.

## Cleanup and limits

The two temporary roots were verified and removed after shutdown, including credentials, databases, evidence, generated clients, dependencies and the two leftover SQLite test directories. Both roots were confirmed absent. The original source fingerprint was unchanged.

The smoke tests used HTTP requests. Browser interactions, enabled map rendering, live mail, Linux and Windows Server installations, remote PostgreSQL TLS, reverse proxies and production recovery remain outside this result. The SQLite run does not establish automatic creation of a missing file at an external absolute path. Recheck the actual release candidate under [REL-01](../security/security-remediation-tracker.md) before publication.
