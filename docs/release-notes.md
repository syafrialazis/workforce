# Workforce Management 1.0.0

Workforce supports self-hosted work orders on a private VPN, from publishing a form and assigning work through evidence collection, revisions, review and completed PDF reports. See the [changelog](../CHANGELOG.md) and [published versions](https://github.com/syafrialazis/workforce/releases).

## Moving from RC1

The [RC1 source](https://github.com/syafrialazis/workforce/releases/tag/v1.0.0-rc.1) and 1.0.0 share the same application code, dependency versions and migrations. Preserve configuration and secrets, the database and evidence together. In particular, keep any SQLite file inside the old installation safe before replacing source. Verify a [paired backup](deployment/backup-recovery.md) and rehearse recovery first.

Follow the [installation guide](deployment/README.md) in a fresh directory. Reuse the existing database and evidence paths, generate the client for the same provider and verify migration status. An up-to-date RC1 database needs no new migrations or administrator bootstrap. Rebuild, restart and confirm sign-in, an existing submission and its evidence before reopening access.

## Install and evaluate

1. Use a fresh directory on Windows Server or Linux with Node.js 26.x and npm 11.x. Follow the [installation guide](deployment/README.md) for dependency installation, provider selection, client generation, migrations and first administrator creation. Keep credentials and evidence outside the source package.
2. Choose PostgreSQL 17 locally or over the network with separate migration and runtime roles, or use SQLite on local disk only. Do not put SQLite on NAS or shared storage.
3. Run one Node.js service behind an [HTTPS reverse proxy](deployment/reverse-proxy.md) on the VPN. Maps start disabled with the example environment. Provision a [local basemap](maps/local-basemaps.md) separately to enable them.
4. With synthetic data, assign a work order, submit evidence, review it and download the completed report. Complete the [site checklist](security/deployment-checklist.md) before handling real records.

For an existing installation, preserve the previous source and a verified [paired backup](deployment/backup-recovery.md) of the database and evidence. Rehearse upgrades and recovery in isolation. Fresh installation checks do not establish an upgrade path from development snapshots.

## Verification on the development branch

[RC1 CI at dc666db](https://github.com/syafrialazis/workforce/actions/runs/53025070788) passed clean installs, generation and builds for both providers on Windows Server 2025 and Ubuntu 24.04. Each job passed 626 regression tests using isolated SQLite. Only the Windows PostgreSQL job also exercised a live PostgreSQL 17 cluster. The [earlier recovery checks](deployment/installation-acceptance.md) exercised evidence recovery on both providers. Each operator still needs to rehearse full recovery at their site.

## What to check before adoption

- [Earlier installation tests](deployment/installation-acceptance.md) covered both databases on Windows x64 at 0.1.0. Full fresh installation and authenticated workflow checks on 1.0.0 across both operating systems and providers, live SMTP delivery and a field pilot remain unverified. Validate remote PostgreSQL TLS, proxy configuration and service restart at your site. Ctrl+C left both test servers running. Verify shutdown and use the [Windows emergency procedure](deployment/windows.md#verify-shutdown) only after draining traffic.
- A valid submission can exceed the [PDF limits](features/completed-work-order-pdf.md#development-assumption-for-attachments) of 25 originals or 50 MiB combined. Review templates against these limits. Treat [capacity figures](deployment/capacity-planning.md) as development estimates.
- The [MySQL advisory](security/security-assessment.md) remains deferred until MySQL is considered. The SQLite dependency chain still uses deprecated prebuild-install 7.1.3. Revisit it during SQLite upgrades or if native installation fails.
- Retain the [MIT license](../LICENSE) and [third-party notices](distribution-inventory.md#third-party-materials) when redistributing source. The source package excludes the basemap archive.
