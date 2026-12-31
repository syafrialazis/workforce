<p align="center">
  <img src="public/branding/logo.svg" width="320" alt="Workforce">
</p>

# Workforce Management

[![Source version 1.0.0](https://img.shields.io/badge/version-1.0.0-1166e8)](docs/release-notes.md)
[![MIT license](https://img.shields.io/badge/license-MIT-16754a)](LICENSE)

Workforce Management is a self-hosted application for teams that assign field work, collect evidence and review completed jobs. Each work order keeps its form version, assignment history and submission attempts so a reviewer can see what changed.

**Start here** · [Try locally](#local-setup) · [Install on a VPN](docs/deployment/README.md) · [Documentation](#documentation) · [Contribute](CONTRIBUTING.md)

This source tree targets **1.0.0** for self-hosting on a private VPN. Choose a tagged version from [GitHub Releases](https://github.com/syafrialazis/workforce/releases). Review the [release notes](docs/release-notes.md) for testing coverage and limitations before deploying.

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

For a first inspection on one computer, choose **SQLite**. It needs a persistent local disk and serializes writes. Never use a network share, NAS or synced folder for the active file. Choose **PostgreSQL 17** for a team with a database administrator or a database on another host. Switching providers does not transfer records.

Workforce runs on Node.js with Next.js App Router, TypeScript and Prisma. The walkthrough below runs a development server on your computer. For a shared installation, go straight to [deployment](#deployment).

## Local setup

Use a fresh directory and synthetic records. For an existing installation, skip initialization and follow [subsequent starts](#subsequent-starts). Run each command separately from the project root in PowerShell. On Linux use `npm` in place of `npm.cmd` and the shell commands indicated below. Stop if a command fails.

### 1. Get the source and install dependencies

Extract the source archive or clone with a SHA-256 capable Git client. Private repositories require access.

```sh
git clone https://github.com/syafrialazis/workforce.git
cd workforce
```

Check for Node.js 26.x and npm 11.x. Use the tested pair 26.15.0 and 11.21.3 to reproduce the installation. The clean install replaces `node_modules` and downloads native components. Keep development tools installed for Prisma and the build.

```sh
node --version
npm --version
npm ci --include=dev --strict-peer-deps --strict-allow-scripts --no-fund
```

### 2. Configure the local application

In a private directory, create `.env` from [the example](.env.example). This command generates separate random secrets for sessions and login throttling without printing them. It refuses to replace an existing file.

```sh
node -e "const fs=require('node:fs'),crypto=require('node:crypto');fs.writeFileSync('.env',fs.readFileSync('.env.example','utf8').replace(/^(NEXTAUTH_SECRET|LOGIN_THROTTLE_SECRET)=.*/gm,(_,key)=>key+'='+crypto.randomBytes(32).toString('hex')),{flag:'wx',mode:0o600})"
```

Keep the file private. Check for conflicting shell variables and `.env.local` overrides before selecting a database. Keep `NEXTAUTH_URL` at `http://localhost:3000` and use that exact origin. Set `APP_TIME_ZONE` to your IANA zone if you need a different display time than `Asia/Jakarta`.

Leave SMTP and maps disabled for the first exercise. You can still enter coordinates and calculate distances. For later use, configure [private evidence storage](docs/configuration.md) before uploads and [local map data](docs/maps/local-basemaps.md) before enabling maps.

### 3. Prepare one database

**Migrations change the selected database.** Verify the target and obtain approval before applying them. These instructions assume an empty database. For existing data, rehearse [backup and recovery](docs/deployment/backup-recovery.md) first.

#### SQLite on local disk

Keep `DATABASE_PROVIDER=sqlite` and `DATABASE_URL="file:./prisma/dev.db"`. Validate the SQLite schema and generate the client. Create the empty file once. The exclusive open stops if the file exists.

```sh
npm run db:validate
npm run db:generate
node -e "const fs=require('node:fs');fs.closeSync(fs.openSync('prisma/dev.db','wx',0o600))"
```

Continue to [apply the migrations](#apply-the-migrations).

#### PostgreSQL 17

Have the database administrator provision a database and dedicated empty `workforce` schema owned by `workforce_migration`. Give `workforce_app` schema usage and runtime privileges only. Use separate login passwords and set the database search path to `workforce` for both roles. Review [role permissions and TLS](docs/configuration.md#postgresql-17-verification-and-staging) with the administrator. For remote servers, use the certificate hostname and configure trust for both connections.

Remove `DATABASE_URL` from the local configuration. For a local server use these settings and supply `DATABASE_PASSWORD` privately for the runtime login.

```dotenv
DATABASE_PROVIDER=postgresql
DATABASE_HOST=localhost
DATABASE_PORT=5432
DATABASE_NAME=workforce
DATABASE_USERNAME=workforce_app
```

```sh
npm run db:validate
npm run db:generate
```

Expect the derived PostgreSQL schema and client. Open a separate terminal at the same project root for the next step. Override `DATABASE_USERNAME` and `DATABASE_PASSWORD` there with the migration owner's credentials using your secret manager. Confirm the same database and schema.

#### Apply the migrations

Use the installed Prisma CLI to apply the committed migrations and verify that the schema is current.

```powershell
.\node_modules\.bin\prisma.cmd migrate deploy
.\node_modules\.bin\prisma.cmd migrate status
```

On Linux use the equivalent commands.

```sh
./node_modules/.bin/prisma migrate deploy
./node_modules/.bin/prisma migrate status
```

For PostgreSQL, close the migration terminal and return to the runtime login before continuing.

## First sign-in

There is no public registration or default password. On a fresh migrated database, create the first administrator once in a private terminal.

```sh
npm run admin:create
```

Enter a display name, work email and a unique 15–128 character passphrase twice. Expect **Initial administrator created.** If an administrator already exists, use that account. Start the server and open [local login](http://localhost:3000/login).

```sh
npm run dev -- --hostname localhost
```

## Using Workforce

### Try a pump inspection

1. As administrator, open **User Management** and create a worker and a reviewer. Use separate browser profiles for the three roles. With email disabled, copy each manual activation link within five minutes and deliver it privately. Each recipient sets a password within 24 hours and signs in.
2. Create a template called **Pump inspection** with a required text field **Pump tag**. Publish it, then create and publish an unassigned work order using that version.
3. As the worker, claim the order in **Available Work**. In **My Work**, select **Start Work**, enter `P-104` and choose **Submit for Review**.
4. As the reviewer, claim the item in **Available Reviews**. In **My Reviews**, choose **View Submission** and check the tag. Approve it or request a revision and review the corrected submission.
5. As administrator, check the completed order and download its PDF. A valid submission can exceed the report limits described above.

### Subsequent starts

Stop with Ctrl+C and [verify shutdown on Windows](docs/deployment/windows.md#verify-shutdown). From the same directory, run `npm run dev -- --hostname localhost` again. Keep the database and secrets. After changing provider or schema, regenerate the client before restarting.

## Deployment

On Windows Server or Linux, follow the [self-hosting guide](docs/deployment/README.md). Run one persistent Node.js service behind an [HTTPS reverse proxy](docs/deployment/reverse-proxy.md) such as Apache, Nginx, IIS or a corporate proxy on the VPN. Use the site's HTTPS origin and service credentials. After configuration and migration, build once per version and start the service. This example assumes a proxy on the same machine.

```sh
npm run build
npm run start -- --hostname 127.0.0.1
```

Estimate [capacity](docs/deployment/capacity-planning.md), rehearse restoring database and evidence together and complete the [site checklist](docs/security/deployment-checklist.md) before using real records. For phone testing during development, see [LAN development over HTTPS](docs/security/lan-development.md).

## Troubleshooting

If sign-in redirects to another host, compare the browser origin with `NEXTAUTH_URL` and restart after changes. If the database appears empty, check the working directory, effective provider and migration status before creating anything. For missing client imports run `npm run db:generate`. For native binding errors check Node version, architecture and installation warnings. See [support](SUPPORT.md) for safe diagnostic details.

## Account and work order reference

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

### Testing

After client generation, run the standard checks and build separately. The tests use isolated SQLite data even for PostgreSQL builds. See the [command reference](docs/configuration.md#everyday-development) for targeted checks, live PostgreSQL tests and demo data.

```sh
npm run check
npm run build
```

### Implementation notes

Workforce uses Next.js App Router, strict TypeScript, Tailwind CSS 4, shadcn/ui, Prisma 7, Zod and Auth.js. See the [database workflow](docs/database-development-workflow.md), [review acceptance record](docs/features/review-acceptance.md) and [security assessment](docs/security/security-assessment.md) for verification scope and known limits.

Keep destinations in src/lib/navigation.ts. Enforce access independently in every protected page, action and handler. The shared layout can persist between navigations. React cache deduplicates session reads only within a server render.

- Keep routes in src/app, shared infrastructure in src/lib and future shadcn components in src/components/ui. The @/ alias maps to src/.
- Import db from @/lib/db only in server-side Node.js code. Only SQLite uses `DATABASE_URL`. For SQLite, keep the existing `file:./prisma/dev.db` setting or use a [private absolute SQLite path](docs/configuration.md#sqlite-placement). The application and administrator bootstrap require an existing database. Verify the target before using migrations or `npm run db:studio`. Use synthetic data for development. Keep .env, SQLite files and build outputs private.
- Review the [Prisma security note](docs/security/prisma-effect.md) before dependency changes. ESLint 10 uses direct Next.js, TypeScript and React Hooks rules. General React and JSX accessibility plugins are deferred.

## Documentation

- **Installers** · [Configuration](docs/configuration.md) · [Database setup](docs/deployment/databases.md) · [Site checklist](docs/security/deployment-checklist.md) · [Backup and recovery](docs/deployment/backup-recovery.md)
- **Teams** · [First sign-in](#first-sign-in) · [Using Workforce](#using-workforce) · [Dashboard](docs/features/dashboard.md) · [PDF reports](docs/features/completed-work-order-pdf.md)
- **Contributors** · [Development](#development) · [Database workflow](docs/database-development-workflow.md) · [UI conventions](docs/features/ui-conventions.md) · [Changelog](CHANGELOG.md)

## Community

External contributions are welcome through reviewed pull requests. Read the [contribution guide](CONTRIBUTING.md) and [code of conduct](CODE_OF_CONDUCT.md). For installation questions or bugs, see [support](SUPPORT.md). Report suspected vulnerabilities [privately](SECURITY.md).

## License

Workforce Management is available under the [MIT License](LICENSE). Keep the copyright and permission notice with copies or substantial portions of the software. Bundled third-party materials retain their own terms. See the [asset and notice inventory](docs/distribution-inventory.md#third-party-materials).
