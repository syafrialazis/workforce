<p align="center">
  <img src="public/branding/logo.svg" width="320" alt="Workforce">
</p>

# Workforce Management

[![Evaluation release 1.0.0-rc.1](https://img.shields.io/badge/evaluation-1.0.0--rc.1-1166e8)](docs/release-notes.md)
[![MIT license](https://img.shields.io/badge/license-MIT-16754a)](LICENSE)

Workforce Management is a self-hosted application for teams that assign field work, collect evidence and review completed jobs. Each work order keeps its form version, assignment history and submission attempts so a reviewer can see what changed.

**Start here** · [Try locally with SQLite](#local-setup) · [Install on a VPN](docs/deployment/README.md) · [Documentation](#documentation) · [Contribute](CONTRIBUTING.md)

Version **1.0.0-rc.1** is available for evaluation on a private VPN. Review the [release notes](docs/release-notes.md) for testing coverage and limitations before deploying.

![Administrator dashboard showing active work orders, overdue work, pending requests and the assignment queue](docs/screenshots/dashboard.png)

## From assignment to approval

1. **Administrators** publish a [versioned form](docs/features/work-order-templates.md) and create [work orders](docs/features/work-orders.md) individually or by [Excel import](docs/features/bulk-work-order-import.md).
2. **Workers** claim available work, [save drafts and submit evidence](docs/features/work-order-execution.md). They can revise a submission when a reviewer requests changes.
3. **Reviewers** claim submissions, [record feedback and approve work](docs/features/review-foundation.md). Administrators can follow [assignment changes](docs/work-order-assignments.md) and monitor the [dashboard](docs/features/dashboard.md).
4. **Administrators** can [export the register](docs/features/work-order-export.md) or download a [completed PDF](docs/features/completed-work-order-pdf.md). If a PDF is required, design the form for at most 25 attachments and 50 MiB of originals combined.

## Screenshots

The dashboard above and the examples below use synthetic inspection records. Select a screenshot to see it at full size.

| Design an inspection                                                                                                              | Assign and monitor work                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| [![Template designer with required fields and response types](docs/screenshots/designer.png)](docs/screenshots/designer.png)      | [![Work order register showing assignments, priority and status](docs/screenshots/register.png)](docs/screenshots/register.png)   |
| **Complete a field inspection**                                                                                                   | **Review submitted responses**                                                                                                    |
| [![Worker completing an inspection with a saved draft](docs/screenshots/execution-form.png)](docs/screenshots/execution-form.png) | [![Reviewer comparing submitted answers and adding comments](docs/screenshots/review-form.png)](docs/screenshots/review-form.png) |

[Preview a completed PDF report](docs/screenshots/report.png) with the inspection details, approval timeline and final responses.

## Choose an installation

Use Node.js 26.x and npm 11.x. Windows x64 was used for installation testing. Linux instructions are available, and Linux verification remains open.

| Goal                                         | Start here                                                                                                                                                                                             |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Try the application on a Windows workstation | Follow [local setup](#local-setup) in a fresh folder using Node.js 26.x and npm 11.x.                                                                                                                  |
| Deploy on Windows Server or Linux            | Follow the [self-hosting guide](docs/deployment/README.md). Run one Node.js service behind an [HTTPS reverse proxy](docs/deployment/reverse-proxy.md) on the VPN.                                      |
| Choose storage                               | Use [PostgreSQL 17 or local-disk SQLite](docs/deployment/databases.md). Network shares, NAS and synchronized folders are unsupported for an active SQLite database.                                    |
| Prepare for users                            | Estimate [storage and memory](docs/deployment/capacity-planning.md), rehearse [recovery](docs/deployment/backup-recovery.md) and complete the [site checklist](docs/security/deployment-checklist.md). |

**Before first use**, configure private evidence storage if workers will upload files. The [example configuration](.env.example) disables maps so you can start without the separate map archive. Manual coordinates and distance calculations remain available. To enable maps, [provision the map data](docs/maps/local-basemaps.md) and set `MAP_ENABLED=true`.

## First sign-in

There is no default password or public registration. The fresh setup below runs `npm run admin:create` once against the migrated database. In a private terminal enter a display name, work email and a unique 15–128 character passphrase twice. Skip bootstrap if an administrator already exists.

Open [local login](http://localhost:3000/login) after starting the development server, or use your site's HTTPS address. In **Users**, [create accounts](docs/features/user-management.md) or [import users](docs/features/bulk-user-import.md). For a first walkthrough, create a worker and a reviewer, publish a form with a required text field and follow one order through approval.

## Local setup

The fresh setup below uses SQLite. For an existing SQLite or PostgreSQL 17 workspace, follow [everyday development](docs/configuration.md#everyday-development). Review [provisioning and staging](docs/configuration.md#postgresql-17-verification-and-staging) before preparing a PostgreSQL database.

Use Node.js 26.x and npm 11.x. The development environment used Node 26.15.0 and npm 11.21.3 on Windows x64. Run the following from a fresh project root in PowerShell. Stop if you have an existing installation. The clean install replaces the dependency directory.

```powershell
npm.cmd ci --strict-peer-deps
if ($LASTEXITCODE) { throw 'Installation failed' }
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Configure both secrets as described in [authentication security](docs/security/authentication.md). Leave `MAP_ENABLED=false` for a trial without maps. Confirm the effective provider is SQLite and the target is the new file `file:./prisma/dev.db` before continuing.

```powershell
if (Test-Path prisma/dev.db) { throw 'Database already exists. Verify the installation.' }
npm.cmd run db:generate
if ($LASTEXITCODE) { throw 'Client generation failed' }
# Only for a new installation using the example DATABASE_URL, after migration approval
New-Item -ItemType File prisma/dev.db -ErrorAction Stop
.\node_modules\.bin\prisma.cmd migrate deploy
if ($LASTEXITCODE) { throw 'Migration failed' }
.\node_modules\.bin\prisma.cmd migrate status
if ($LASTEXITCODE) { throw 'Check migration history before continuing' }
npm.cmd run check
if ($LASTEXITCODE) { throw 'Project checks failed' }
# Fresh installation only. Follow the first sign-in instructions above.
npm.cmd run admin:create
if ($LASTEXITCODE) { throw 'Verify administrator setup before starting' }
npm.cmd run dev -- --hostname localhost
```

Open http://localhost:3000 and stop with Ctrl+C. For production verification run `npm run build` then `npm run start -- --hostname localhost`. Use npm.cmd in PowerShell if script execution is restricted. If Windows leaves a listener running, follow the [shutdown guide](docs/deployment/windows.md#verify-shutdown).

## Using Workforce

For phone and tablet testing, follow [LAN development over HTTPS](docs/security/lan-development.md). The guide covers certificate trust, switching back to localhost and keeping development settings out of production.

### Work Orders

At `/work-orders`, administrators can create, edit and publish work orders, review publication history and preview the recorded template version. Published orders can return to draft. Only drafts that have never been published can be deleted. See [Work Order Management](docs/features/work-orders.md) for setup and current scope.

### Work Order Templates

Administrators use `/templates` to build, preview and publish reusable forms. See [Work Order Templates](docs/features/work-order-templates.md) for draft handling, versioning and storage decisions.

### Accounts and mandatory password changes

Temporary passwords are single-use. The first successful verification consumes the password, including when the browser loses the response. Finish at /change-password within 15 minutes or before the temporary credential expires, whichever comes first. Then sign in again with the new permanent password. Existing permanent accounts require no action.

Administrators manage accounts, access and password resets in /users. See [User Management](docs/features/user-management.md) for approved policies. Optional [SMTP activation](docs/features/account-activation.md) is disabled by default. Once configured, email becomes the default setup method. For manual delivery, copy the activation link or temporary password within five minutes and deliver it securely. Both expire after 24 hours. A link is consumed when the password is set, a temporary password upon successful authentication. Use the exact origin configured in NEXTAUTH_URL. See the [credential lifecycle](docs/security/authentication.md).

Set USER_EMAIL_DOMAIN to an empty string in .env to accept any valid email for new accounts and changed email addresses in /users. Use @example.org for an exact match excluding subdomains. Restart after changing this setting. Existing logins, reissuance and bootstrap provisioning are unaffected.

### User directory

The ADMIN-only /users page provides read-only details and account totals. Global counts stay independent of table filters. Sort, role, status, page and page size can be shared through the URL. Search terms are sent in the server action body and column visibility lasts for the current view. SQLite matches literal fragments with case folding for ASCII. Non-ASCII names may require the original case.

Set `APP_TIME_ZONE` in .env to an IANA time zone such as `Asia/Jakarta` (default) or `UTC` and restart the server. Login timestamps are stored in UTC. “No login recorded” includes accounts that have not signed in since tracking began. Sign-ins do not change modification metadata. Keep database backups private because they contain account records and password hashes.

The (auth) route group serves /login. The (protected) group shares the shadcn Sidebar, header and session timer. Dashboard (/) requires authentication and /users is the administrator-only user directory. Use the header toggle or Ctrl+B (Command+B on macOS) to collapse navigation. The sidebar_state cookie holds only the desktop preference for seven days.

## Development

Workforce uses Next.js App Router, strict TypeScript, Tailwind CSS 4, shadcn/ui, Prisma 7, Zod and Auth.js. See the [database workflow](docs/database-development-workflow.md), [review acceptance record](docs/features/review-acceptance.md) and [security assessment](docs/security/security-assessment.md) for verification scope and known limits.

Keep destinations in src/lib/navigation.ts. Enforce access independently in every protected page, action and handler. The shared layout can persist between navigations. React cache deduplicates session reads only within a server render.

- Keep routes in src/app, shared infrastructure in src/lib and future shadcn components in src/components/ui. The @/ alias maps to src/.
- Import db from @/lib/db only in server-side Node.js code. Only SQLite uses `DATABASE_URL`. For SQLite, keep the existing `file:./prisma/dev.db` setting or use a [private absolute SQLite path](docs/configuration.md#sqlite-placement). The application and administrator bootstrap require an existing database. Verify the target before using migrations or `npm run db:studio`. Use synthetic data for development. Keep .env, SQLite files and build outputs private.
- Run `npm run db:validate` to check the schema and `npm run db:generate` after schema changes. Only run `npm run db:migrate` with explicit approval. SQLite needs persistent storage and serializes writes. Reassess before multi-instance deployment.
- Run `npm run db:generate` before the first test on a clean checkout. Keep your application provider selected for [routine checks and PostgreSQL integration tests](docs/configuration.md#everyday-development). `npm run check` runs schema validation, typecheck, lint, format:check and tests. Use `npm test` for one Vitest run or `npm run test:watch` for watch mode. `npm run format` rewrites formatted files.
- If client imports fail, regenerate the client. If SQLite binding loading fails, check Node version, architecture and npm installation script warnings. Check the database path and working directory before troubleshooting an empty database.
- Review the [Prisma security note](docs/security/prisma-effect.md) before dependency changes. ESLint 10 uses direct Next.js, TypeScript and React Hooks rules. General React and JSX accessibility plugins are deferred.

## Documentation

- **Installers** · [Configuration](docs/configuration.md) · [Database setup](docs/deployment/databases.md) · [Site checklist](docs/security/deployment-checklist.md) · [Backup and recovery](docs/deployment/backup-recovery.md)
- **Teams** · [First sign-in](#first-sign-in) · [Using Workforce](#using-workforce) · [Dashboard](docs/features/dashboard.md) · [PDF reports](docs/features/completed-work-order-pdf.md)
- **Contributors** · [Development](#development) · [Database workflow](docs/database-development-workflow.md) · [UI conventions](docs/features/ui-conventions.md) · [Changelog](CHANGELOG.md)

## Community

External contributions are welcome through reviewed pull requests. Read the [contribution guide](CONTRIBUTING.md) and [code of conduct](CODE_OF_CONDUCT.md). For installation questions or bugs, see [support](SUPPORT.md). Report suspected vulnerabilities [privately](SECURITY.md).

## License

Workforce Management is available under the [MIT License](LICENSE). Keep the copyright and permission notice with copies or substantial portions of the software. Bundled third-party materials retain their own terms. See the [asset and notice inventory](docs/distribution-inventory.md#third-party-materials).
