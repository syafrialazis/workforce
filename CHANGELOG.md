# Workforce Management changelog

## Unreleased

## 1.0.0

The first stable version carries forward the [published RC1](https://github.com/syafrialazis/workforce/releases/tag/v1.0.0-rc.1) application, dependencies and database migrations unchanged. The promotion updates version metadata, reporting guidance and [release documentation](docs/release-notes.md). Existing RC1 installations need no additional schema migration for this version.

## 1.0.0-rc.1 — 2026-12-31

First release candidate for self-hosted installations on a VPN. This entry describes the initial feature set. The owner accepted this candidate for evaluation on that date. The published tag also includes the following changes made after evaluation acceptance.

- Updated Next.js to 16.5.3 and emailjs to 6.1.0. CI enforces reviewed npm installation scripts.
- Added separate SQLite and PostgreSQL setup paths, a first inspection walkthrough and a [command reference](docs/configuration.md#everyday-development).

### Added

- Administrators can publish versioned forms, create or import work orders, manage assignments and cancellations, and monitor workloads.
- Workers can claim work, save drafts, attach evidence and submit revisions. Reviewers can request corrections or approve submissions.
- Assignment and submission histories preserve earlier attempts. Administrators can export Excel registers and download completed PDFs with original evidence.
- Optional maps support local basemaps. The example environment disables maps so installations can start without a separate archive.

### Security

- Interactive first-administrator setup, Argon2id password hashing, account activation and mandatory password changes.
- Two-hour absolute sessions with database-backed revocation, server-side role checks and assignment-based access to evidence.
- See the [security assessment](docs/security/security-assessment.md) for the scope of verification, accepted limitations and deferred MySQL advisory.

### Database support and installation

- PostgreSQL 17 with separate migration and application roles, or SQLite on local disk. Network-hosted SQLite files are unsupported.
- [Self-hosting instructions](docs/deployment/README.md) cover Windows Server and Linux. [Clean installation checks](docs/deployment/installation-acceptance.md) covered both providers on Windows x64 using the earlier 0.1.0 snapshot. Both candidate builds passed locally with existing dependencies. See the [release notes](docs/release-notes.md) for remaining checks.

### Known limitations

- Ctrl+C left the Windows test server running on both providers. Follow the [Windows shutdown procedure](docs/deployment/windows.md#verify-shutdown) if necessary.
- A valid submission can exceed the [PDF attachment limits](docs/features/completed-work-order-pdf.md#development-assumption-for-attachments). Reports allow up to 25 originals and 50 MiB combined.
- [Sizing estimates](docs/deployment/capacity-planning.md) are preliminary. Verify the service supervisor, proxy, storage and recovery arrangements at each site.
