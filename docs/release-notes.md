# Workforce Management 1.0.0-rc.1

**Accepted on 2026-12-31 for evaluation on a private VPN.** Public distribution and production use still require separate approval.

This first source candidate covers the workflow from publishing a form and assigning work through evidence collection, review, revisions and completed PDF reports. See the [changelog](../CHANGELOG.md) for the feature list.

## Install and evaluate

1. Use a fresh directory on Windows Server or Linux with Node.js 26.x and npm 11.x. Follow the [installation guide](deployment/README.md) for dependency installation, provider selection, client generation, migrations and first administrator creation. Keep credentials and evidence outside the source package.
2. Choose PostgreSQL 17 locally or over the network with separate migration and runtime roles, or use SQLite on local disk only. Do not put SQLite on NAS or shared storage.
3. Run one Node.js service behind an [HTTPS reverse proxy](deployment/reverse-proxy.md) on the VPN. Maps start disabled with the example environment. Provision a [local basemap](maps/local-basemaps.md) separately to enable them.
4. With synthetic data, assign a work order, submit evidence, review it and download the completed report. Complete the [site checklist](security/deployment-checklist.md) before handling real records.

For an existing installation, preserve the previous source and a verified [paired backup](deployment/backup-recovery.md) of the database and evidence. Rehearse upgrades and recovery in isolation. Fresh installation checks do not establish an upgrade path from development snapshots.

## Verification on the development branch

[Hosted CI at c6cec2a](https://github.com/syafrialazis/workforce/actions/runs/53021312885) passed clean installs, generation and builds for both providers on Windows Server 2025 and Ubuntu 24.04. Each job passed 626 regression tests using isolated SQLite. Only the Windows PostgreSQL job also exercised a live PostgreSQL 17 cluster. See [Unreleased](../CHANGELOG.md#unreleased) for changes since evaluation acceptance.

## What to check before adoption

- [Earlier installation tests](deployment/installation-acceptance.md) covered both databases on Windows x64 at 0.1.0. The candidate passed local builds for both providers using installed dependencies. Repeat the complete fresh installation, first sign-in and authenticated workflow on this candidate for both operating systems and providers. Live SMTP delivery also remains unverified. Ctrl+C left both test servers running. Verify shutdown and use the [Windows emergency procedure](deployment/windows.md#verify-shutdown) only after draining traffic.
- A valid submission can exceed the [PDF limits](features/completed-work-order-pdf.md#development-assumption-for-attachments) of 25 originals or 50 MiB combined. Review templates against these limits. Treat [capacity figures](deployment/capacity-planning.md) as development estimates.
- The [MySQL advisory](security/security-assessment.md) remains deferred until MySQL is considered. The SQLite dependency chain still uses deprecated prebuild-install 7.1.3. Revisit it during SQLite upgrades or if native installation fails.
- Retain the [MIT license](../LICENSE) and [third-party notices](distribution-inventory.md#third-party-materials) when redistributing source. The source package excludes the basemap archive.
