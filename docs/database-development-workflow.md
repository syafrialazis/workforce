# Database development workflow

## Checkpoint

2026-12-30 — **Closed for local development.** Both application providers passed verification. See [everyday development](configuration.md#everyday-development) and [final acceptance](#4c-final-acceptance). Increment 3 remains skipped by owner decision.

Goal: run isolated regression tests and routine repository checks with either application provider selected. Keep the active client, developer configuration, persistent databases and evidence intact. Preserve the separate [PostgreSQL verification workflow](configuration.md#postgresql-17-verification-and-staging).

## Work and approval boundaries

| Increment | Scope                                                                                         | Status           |
| --------- | --------------------------------------------------------------------------------------------- | ---------------- |
| 1A        | Inventory commands, imports, database construction, configuration and isolation risks         | Complete         |
| 1B        | Decide how to generate and resolve a test-only SQLite client and isolate test settings        | Complete         |
| 2A        | Generate the test client from the existing SQLite schema without replacing application output | Complete         |
| 2B        | Resolve test imports and preserve the temporary PostgreSQL client                             | Complete         |
| 2C        | Integrate test and watch entry points and verify environment isolation                        | Complete         |
| 2D        | Verify the full check pipeline with either active provider                                    | Complete         |
| 2E        | Verify parallel development, clean starts, interruption and regression safety                 | Complete         |
| 3         | Persistent synthetic generation for PostgreSQL                                                | Skipped by owner |
| 4A        | Verify both development configurations                                                        | Complete         |
| 4B        | Document everyday commands                                                                    | Complete         |
| 4C        | Record final acceptance                                                                       | Complete         |

No dependency, schema, migration, configuration, command or application change was made in 1A. Keep the previous 612 tests in 64 files and ten paired cases as historical baselines. No new dependency or driver upgrade is proposed.

## 1A findings

### Command paths

| Entry point                                 | Observed behavior and consequence                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Application and CLI](../package.json)      | Development, build and administrator bootstrap use the generated application client. [The factory](../src/lib/database-client.ts) pairs it with the selected adapter. The [runtime singleton](../src/lib/db.ts) caches a client during development. Do not regenerate this client during a test run.                                                                                                                                                                             |
| [Prisma configuration](../prisma.config.ts) | Loads dotenv and validates provider settings. The [canonical schema](../prisma/schema.prisma) generates SQLite. The [PostgreSQL helper](../scripts/prisma-postgresql.ts) derives a schema with the same application output path. Validation can prepare the PostgreSQL schema. Neither provider needs a model change.                                                                                                                                                            |
| `npm test` and `npm run test:watch`         | Compile the PDF worker under node_modules/.cache and invoke Vitest. Neither prepares a separate database client. The [Vitest configuration](../vitest.config.ts) maps @ to src, includes src/**/*.test.ts and does not disable environment file loading.                                                                                                                                                                                                                         |
| `npm run check`                             | Validates the selected schema, runs Next type generation and TypeScript, lint and formatting, then npm test. It inherits the regression client issue. Preserve validation of the selected application provider. Check shared .next and PDF worker output during concurrent development.                                                                                                                                                                                          |
| `npm run test:postgresql`                   | The [runner](../scripts/test-postgresql.ts) clears inherited database and evidence settings, prepares a disposable cluster, generates a temporary client beside a copied factory, and supplies it to Vitest with environment file loading disabled. The five paired suites still run a SQLite case via [test-providers.ts](../src/lib/test-providers.ts). The runner therefore also needs a working SQLite test client. Keep this heavier command separate from everyday checks. |
| `seed:demo` and `verify:demo`               | The [CLI](../scripts/synthetic/cli.ts) and [safety checks](../scripts/synthetic/safety.ts) require SQLite settings. The [synthetic configuration](../scripts/synthetic/vitest.config.ts) spreads the main Vitest configuration. A global test alias could mask an incompatible application client or alter the demo safeguards.                                                                                                                                                  |

### Client and configuration inventory

Node 26.15.0, npm 11.21.3, Prisma CLI and client 7.10.1, Vitest 5.1.2, TypeScript 5.9.3 and Next 16.5.1 were installed. The inspection used the installed TypeScript parser on source and script imports, excluding generated output.

- 84 files import generated Prisma modules. Of 85 static imports, 52 are type-only and 33 include runtime values. Both @ paths and relative paths with explicit .ts extensions occur. A bulk rewrite of these imports is unnecessary.
- 23 SQLite test constructor sites occur in seven files. The [test database helper](../src/lib/test-database.ts) opens the primary and peer connections. Six test files also construct clients directly: [database path](../src/lib/database-path.test.ts), [in-memory database](../src/lib/db.test.ts), [activation](../src/lib/auth/activation.test.ts), [credential lifecycle](../src/lib/auth/credential-lifecycle.test.ts), [user mutations](../src/lib/users/mutations.test.ts) and [work order management](../src/lib/work-orders/management.test.ts). The last contains 16 peer constructors. All seven files import the constructor through @. Changing only the helper leaves direct callers exposed.
- Two additional construction sites belong to the shared application factory and the synthetic runner. The [adapter mismatch test](../src/lib/database-client.test.ts) expects the factory to have a SQLite build. The factory uses a relative import. Redirecting only @ imports leaves that expectation unresolved. Preserve mismatch coverage with either application build.
- **Confirmed failure mechanism.** A constructor-only probe paired the current PostgreSQL-generated client with the SQLite in-memory adapter. Prisma rejected the provider mismatch before connecting. No database was opened by the probe. The full suite was not run, so no failing-test count is claimed.
- [Write transactions](../src/lib/write-transaction.ts) select locking and error behavior using DATABASE_PROVIDER. An isolated constructor alone cannot prevent PostgreSQL SQL being chosen in SQLite tests. Preserve explicit per-test provider overrides and injected PostgreSQL credentials. Avoid exposing persistent credentials, database paths or evidence directories to test workers and subprocesses.
- [Synthetic CLI argument tests](../src/lib/synthetic.test.ts) spawn a child process. The incompatible-provider tests isolate DOTENV_CONFIG_PATH. The invalid-argument cases inherit settings and assert only failure before Vitest starts. PostgreSQL dotenv settings can cause an earlier provider rejection and a misleading pass. Verify that invalid arguments reach their intended checks, without weakening production guards.
- [TypeScript](../tsconfig.json) includes project TypeScript files and excludes node_modules. ESLint and Prettier exclude generated source directories. The root .gitignore excludes node_modules but has no explicit src/generated rule. Check nested ignores before choosing an output location. Test runtime aliases do not change TypeScript resolution.

## 1B architecture decision

Use one disposable SQLite client per regression runner, shared by its workers for the life of that run. Keep the selected application client and the existing disposable PostgreSQL client independent. No new dependencies, runtime provider switches, migrations or edits to generated code. Keep the existing npm command names.

### 2A — Generate in isolation

1. Create a unique run directory under an ignored project-local test directory. Copy only the canonical schema into its prisma subdirectory. Its existing relative output already points to the run's own src/generated/prisma. Keep the output within the project for dependency resolution, outside application source, Next build output and installed packages. Exclude the scratch directory from version control, formatting, linting and TypeScript discovery.
2. Use the installed Prisma CLI with an explicit path to that copy. Run generation with a private child environment, explicit SQLite selection, a disposable SQLite URL and a dotenv path inside the fresh directory. Strip inherited database, PostgreSQL, evidence and dotenv settings before setting these values. Verify the generator and output path before allowing generation. There is no need to open a database for generation.
3. Verify the generated entry exists and accepts the SQLite adapter. On failure, stop before running tests. Clean up only this run's directory on normal close and handled failures. A forcibly interrupted run may leave disposable files. Never reuse or sweep another run's directory.

**2A implementation.** The [generator](../scripts/sqlite-test-client.ts) creates a fresh project-local .sqlite-test-* directory. It checks the canonical header, copies the schema unchanged, runs the installed CLI from the new directory with an allowlist of environment variables and verifies adapter compatibility. An intentional generator or datasource header change requires reviewing the guard. The caller owns the returned disposable and must retain it until its runner closes. Normal disposal and handled generation errors remove only that invocation's directory. Forced termination may leave an ignored directory.

**2A verification, 2026-12-30.** All six [focused tests](../src/lib/sqlite-test-client.test.ts) and non-emitting type checking passed with the PostgreSQL application client. Two concurrent Node processes generated distinct clients, queried separate in-memory SQLite databases and verified independent disposal. No scratch directories remained. Content and modification time fingerprints for the application .env, both schemas and generated PostgreSQL client tree matched before and after.

To protect the active workspace, a disposable copy used the installed dependencies and temporary settings. npm run check passed with the SQLite client (618 tests in 65 files), followed by successful builds with SQLite and PostgreSQL clients. The PostgreSQL build used placeholder settings without a live connection. The full suite with a PostgreSQL application client, runner and watch integration, and PostgreSQL integration checks remain pending. No npm commands or Vitest configuration changed in 2A.

### 2B — Resolve only the intended module

The [regression config](../vitest.config.ts) resolves only the application's generated client entry. Vite expands @ first. Resolving relative imports against their importer distinguishes the real factory from the injected PostgreSQL copy. The first matching import starts generation, concurrent requests share the same promise and the close hook disposes of the client directory. The [synthetic config](../scripts/synthetic/vitest.config.ts) shares only the source alias. TypeScript continues using the application types.

An @ alias alone covers the seven SQLite constructor consumers but misses the factory's relative import. Matching the relative string globally would also catch the copied PostgreSQL factory. A helper-only change would miss the independent peer clients. Rewriting production imports or swapping the active generated client would add risk to ordinary development.

**2B verification, 2026-12-30.** With PostgreSQL selected, 24 focused cases passed including [import identity](../src/lib/db.test.ts), the original factory mismatch assertion and transaction retries. The disposable PostgreSQL suite passed rollback-only synthetic verification, all ten paired cases, and archive recovery. The [paired read check](../src/lib/read-regression.test.ts) recognized a real missing-record error from both generated clients. The deferred driver warning recurred. No persistent demo commands were run.

A disposable copy passed npm run check with SQLite and both production builds. All 619 tests across 65 files also passed with the PostgreSQL client generated and database settings removed from the test environment. This isolates client resolution from the remaining dotenv work. Original .env, both schemas and the application client tree retained their content and modification times. No temporary clients or cluster remained. Watch mode and inherited provider settings still need verification.

### 2C–2E — Runner boundaries and validation

**2C implementation, 2026-12-30.** The default Vitest configuration disables Vite environment files. [Worker setup](../scripts/setup-regression.ts) clears inherited application settings before imports and selects SQLite without a database URL. [Child CLI environments](../scripts/test-process-env.ts) allow only required OS settings and direct dotenv to an unused path. Synthetic validation tests check the specific failure. The separate rollback-only synthetic runner retains its own configuration.

Use `npm run test:watch` for explicit watch mode. Temporary client generation is ignored by the file watcher. On a clean checkout or after schema edits, run `npm run db:generate` for the selected application provider before tests, type checking or building. Restart watch mode after schema edits.

**2C verification.** All 620 tests in 65 files passed with PostgreSQL selected locally. Under conflicting inherited settings, 15 watch tests passed. Editing one file reran its three tests using the same client, and quitting removed the temporary directory. The disposable PostgreSQL suite passed including rollback, ten paired cases and archive recovery. The previously deferred driver warning recurred. The local .env, schema and generated application client fingerprints were unchanged.

- Prepare the client at regression runner startup, once per invocation, including the paired Vitest invocation inside [test-postgresql.ts](../scripts/test-postgresql.ts). Cover direct Vitest and watch mode without relying solely on npm pre-scripts. Keep the client until the runner closes. Restart the watcher after schema changes and verify the new invocation uses the updated schema. Prefer fresh generation over a shared cache, locks or custom invalidation.
- Disable Vite environment file loading for regression tests. Before test imports, remove inherited connection settings in the worker and default to SQLite. Do not supply a persistent URL. Retain explicit fixture overrides and injected PostgreSQL connections. Do not mutate the calling shell or the PostgreSQL coordinator's environment.
- Independently isolate child processes. The [SQLite path test](../src/lib/database-path.test.ts) runs Prisma db execute with an explicit temporary URL. The CLI still imports dotenv through prisma.config.ts. The [synthetic argument tests](../src/lib/synthetic.test.ts) also load dotenv in children. Give each a clean environment and an unused dotenv path. Assert the intended validation error, retaining the explicit mixed-provider rejection cases.
- Keep application validation and type checking on the selected provider. Preserve the PDF worker compilation and existing PostgreSQL integration command. Check their shared output and Next type generation during concurrent development before claiming full parallel safety. Document the initial application generation prerequisite on a clean checkout.

**Additional 2C checks.** In a temporary source copy with isolated settings, `npm run check` and `npm run build` passed for both generated application providers, including 620 tests each. This kept the active Next.js output untouched. Live workspace pipeline and concurrency checks remain separate.

**2D verification, 2026-12-30.** The existing `npm run check` validated the PostgreSQL schema in the working repository, generated route types, passed TypeScript, lint and formatting, compiled the PDF worker and passed 620 tests across 65 files. Both schemas, .env and the application client retained their fingerprints. No script changes were needed.

In a disposable copy, separate SQLite and PostgreSQL .env settings each selected the expected schema for generation and validation. Both runs passed `npm run check` (620 tests each) and `npm run build`. The generated client and configuration stayed unchanged after generation for each provider. No configured SQLite database file was created. These builds used dummy connection settings and did not verify live database operations.

The development server remained listening on port 3000. Next type generation changed the generated next-env.d.ts references from .next/dev/types to .next/types. Check concurrent development and shared PDF compiler output in 2E.

### 2E verification, 2026-12-30

All probes used disposable source copies and existing installed dependencies. The working .env, both schemas and application client retained their fingerprints.

- Without an application client, three isolated database tests passed but 25 test files failed in the full suite. Work order modules import generated enums directly. Keep the explicit generation prerequisite so tests never regenerate the active application client.
- With PostgreSQL selected and the client generated, `npm run check` passed all 620 tests in 65 files while a separate Next.js development server returned HTTP 200 for all 25 concurrent login page requests. The subsequent production build passed. This covered anonymous page rendering, not authenticated database traffic or hot edits during type generation.
- Two simultaneous npm test invocations each passed 18 database, PDF and synthetic tests. They shared the compiled PDF worker output and used distinct temporary clients. This checks identical source revisions only. Avoid editing worker sources during compilation.
- A forced interruption after schema copy left a private scratch directory. A fresh run passed nine tests and left that directory untouched. Never sweep other runs' directories. Two watch sessions passed three tests each. Only the restarted session generated a newly added test model. Both sessions cleaned up normally.

### Historical assessment before implementation

On 2026-12-30 the installed TypeScript compiler passed with --noEmit --incremental false on the PostgreSQL build. A constructor-only probe accepted the PostgreSQL adapter, rejected the SQLite adapter with the expected mismatch and confirmed the generated known-request error class equals the installed Prisma runtime class. No query or connection was made. The installed Vite code supports disabling envDir and the existing PostgreSQL runner already does so. The second client's resolution, cross-client error identity, watch cleanup, concurrent runs and full suite remain implementation checks. The earlier 612-test result is historical.

## Synthetic scripts

Keep the existing [SQLite-only persistent demo commands](synthetic-data.md) available for occasional use in a SQLite-configured workspace. Leave the PostgreSQL development configuration intact. Do not run persistent generators during routine checks. No persistent PostgreSQL generation, new profiles or demo refactor is planned.

The [runner](../scripts/synthetic/runner.ts) also supplies a rollback-only PostgreSQL verification transaction. Its [audit](../scripts/synthetic/audit.ts) checks independent historical and dashboard expectations. Retain the shared fixtures, audit, conflict checks, authorization, backup and recovery safeguards. Deleting the directory would remove integration coverage. If maintenance becomes costly, review individual unused profiles separately before removal.

## 4A verification — 2026-12-30

In a disposable source copy, each provider selection generated and validated the expected application client. Both passed three watch smoke tests, `npm run check` (620 tests in 65 files), `npm run build` and `npm run test:postgresql`. Each PostgreSQL 17 run passed synthetic rollback, ten paired cases and archive recovery. The deferred driver deprecation warning recurred.

After generation, each run preserved the temporary .env, generated client, SQLite database and private evidence marker. PostgreSQL application settings used dummy credentials and a loopback endpoint. Integration tests used separate disposable clusters. No live developer data was inspected. The working .env, schemas and client fingerprints matched before and after.

Windows blocked cleanup during the first watch probe. The leftover verification copy was removed. Both reruns closed normally and the temporary clusters and workspaces were removed.

## 4B everyday workflow

The [README](../README.md#local-setup) links to [provider switching](configuration.md#generating-the-selected-client) and [routine commands](configuration.md#everyday-development). The example environment and [synthetic guide](synthetic-data.md#postgresql-verification) distinguish isolated verification from SQLite-only persistent demos.

## 4C final acceptance

Accepted on 2026-12-30 for local development with SQLite and PostgreSQL 17. The 4A runs passed all 620 tests in 65 files per selection, including adapter mismatch and invalid CLI argument coverage. Both selections passed watch smoke tests, repository checks, builds and disposable PostgreSQL integration. The 2E probes covered clean starts, schema changes, interruption and concurrent development.

Generate the selected application client before the first test and after model or provider changes. Restart watchers after regeneration. Forced interruption can leave private scratch files. The driver deprecation warning remains deferred. Concurrency evidence covers the tested workloads only.

Isolation was checked with disposable data and evidence markers. Live developer data was not audited. This decision does not authorize data transfer, production deployment or persistent PostgreSQL demo generation. No implementation increments remain open in this plan.
