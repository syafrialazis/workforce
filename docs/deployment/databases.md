# Database and evidence setup

Use one provider per release. Remove unused keys from the service, shell and environment files, even if blank. Check the [provider settings](../configuration.md#database-provider-settings) and confirm the destination before generating the client or migrating. A provider switch requires regeneration and rebuilding. It does not transfer data.

## PostgreSQL 17

Have the database administrator create a dedicated database and empty `workforce` schema owned by `workforce_migration`. Give that login and `workforce_app` CONNECT and a database-specific search path of `workforce`. Grant the application schema usage. Keep it outside the owner role. Neither login needs superuser, role administration, database creation or creation in public. Use different passwords.

Set `DATABASE_PROVIDER=postgresql`, omit `DATABASE_URL` and supply `DATABASE_NAME`, `DATABASE_HOST`, optional `DATABASE_PORT` (default 5432), `DATABASE_USERNAME` and `DATABASE_PASSWORD`. Use workforce_app except in the migration process. Keep migration credentials out of the service and build.

Loopback localhost, 127.0.0.1 and ::1 use local plaintext. For network PostgreSQL use a certificate-matching host, restrict connections to authorized hosts and provision trust for both the application and migration clients. Verify both connections on site. Stop on certificate errors. A storage appliance running PostgreSQL must meet the same requirements. Connect to the database service over the network.

## SQLite

**Keep the live database on local disk.** Set `DATABASE_PROVIDER=sqlite` and `DATABASE_URL=file:/var/lib/workforce/db/workforce.db` on Linux or `file:C:/WorkforceData/db/workforce.db` on Windows. Check [path rules](../configuration.md#sqlite-placement). Create the private parent first and allow journal and WAL creation. Confirm the underlying volume is local even when validation succeeds.

Exclude NAS shares, UNC paths, SMB, NFS, mapped drives, network mounts and synchronized folders. [SQLite documents network locking and consistency risks](https://www.sqlite.org/useovernet.html). Use PostgreSQL when the database must reside elsewhere.

## Evidence

For evidence workflows create a separate private local directory outside the release and web roots. Place an empty regular file named `.wfm-evidence` inside the intended new directory. Set `EVIDENCE_ROOT` to its absolute path. Verify an existing installation's marker and contents before reuse. Changing the path does not move files. Active NAS evidence awaits separate validation.

## Apply migrations

Obtain migration approval. For an upgrade stop writers and verify the [recovery set](backup-recovery.md). Confirm the target, ownership and migration history. Stop on unrelated objects in the PostgreSQL schema because the grants migration changes existing permissions. Run the installed CLI from the release root with the selected provider. Use the separate migration login for PostgreSQL.

| Shell      | Apply                                           | Verify after success                            |
| ---------- | ----------------------------------------------- | ----------------------------------------------- |
| PowerShell | `.\node_modules\.bin\prisma.cmd migrate deploy` | `.\node_modules\.bin\prisma.cmd migrate status` |
| Linux      | `./node_modules/.bin/prisma migrate deploy`     | `./node_modules/.bin/prisma migrate status`     |

Expect the selected history to be current. Stop on failure or drift. Never use `npm run db:migrate` here because it runs migrate dev. Close the migration environment and resume [installation](README.md) with runtime settings.
