# Self-host Workforce

Use this guide for a single installation behind a VPN. Windows Server and Linux are deployment targets. See [clean installation results](installation-acceptance.md) for both providers on Windows x64 and the [PostgreSQL staging record](../postgresql-staging-acceptance.md) for workflow and restart checks. Each installation still needs [site acceptance](../security/deployment-checklist.md).

VPN users connect over HTTPS to a [reverse proxy](reverse-proxy.md). It forwards requests to one persistent [Next.js server](https://nextjs.org/docs/app/guides/self-hosting). Node.js runs authentication, server actions and reports. Keep the release outside the web root. Static hosting and multiple application replicas are outside this profile.

| Decision | Recommended starting point                                     | Alternative                                                            |
| -------- | -------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Host     | [Linux](linux.md) with Nginx or Apache                         | [Windows Server](windows.md) with IIS or an existing corporate gateway |
| Database | [PostgreSQL 17](databases.md) on the host or over verified TLS | SQLite on persistent local disk only                                   |
| Files    | Private local evidence directory                               | Protected NAS for completed backup sets only                           |

Before selecting hardware, estimate [memory and storage needs](capacity-planning.md). The [workload profiles](capacity-verification.md) are proposed measurements, not supported user limits.

## Install a release

1. Choose a trusted release archive or reviewed revision and record its identifier. Verify any published checksums. Extract to a fresh private directory. Maintainers should distribute source, lockfile, both migration histories and required licensed assets. Exclude secrets, local archives, databases, evidence, logs, dependencies and generated builds.
2. Prepare the OS account and directories using the host guide. Install Node.js 26.x and npm 11.x. Run commands from the release root as an unprivileged installer. In PowerShell use `npm.cmd`. Stop on any failure.
3. Check `node --version` and `npm --version`. Run [`npm ci --include=dev --strict-peer-deps --strict-allow-scripts --no-fund`](https://docs.npmjs.com/cli/v11/commands/npm-ci/) in the fresh directory before injecting production secrets. This replaces an existing dependency tree. Build tools and Prisma CLI are required. Investigate native installation failures on the target OS. Never copy node_modules across operating systems.
4. Use [the example](../../.env.example) as a key inventory. Supply private [configuration](../configuration.md) through protected process settings. Set `NEXTAUTH_URL` to the exact HTTPS origin, such as `https://workforce.example.org`, without a path or trailing slash. Generate independent 32-byte random values encoded as 64 lowercase hex characters for `NEXTAUTH_SECRET` and `LOGIN_THROTTLE_SECRET`. Keep them stable across restarts. Set the site time zone, review email policy and leave optional integrations disabled until provisioned.
5. Configure [one database and its evidence root](databases.md). Run `npm run db:validate` and `npm run db:generate` with runtime settings. Confirm the provider. Follow the database guide for approved migrations. Return to the runtime environment before building.
6. Keep `MAP_ENABLED=false` from the example or explicitly set it in the service environment. To enable maps, [provision the separate archive](../maps/local-basemaps.md) and set `MAP_ENABLED=true`. Omitting the variable enables maps. Run `npm run build`. Keep the release tree including fonts and native modules intact. On a fresh migrated database with no administrator, run `npm run admin:create` once in a private interactive terminal. Use a unique passphrase. There is no default account.
7. Start one process with `npm run start -- --hostname 127.0.0.1 --port 3000` for a local proxy. Confirm the login page responds locally. Stop the foreground process before enabling supervision. Configure the proxy, then complete the checklist before admitting users.

## Operate and upgrade

The installer owns patching, certificates, credentials, storage and [recovery](backup-recovery.md). Review release notes, dependency advisories and the [advisory decisions](../security/security-assessment.md) on each update. Rehearse in isolation first. Preserve the previous release and a verified paired backup before applying changes. Never run development servers, demo seeding or Studio on the production endpoint. Review [secret rotation effects](../security/authentication.md) before restarting with new values. Session secret rotation signs users out. Throttle secret rotation resets effective throttle keys.
