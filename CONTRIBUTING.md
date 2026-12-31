# Contributing to Workforce

External contributions are welcome. For contributions from forks, a maintainer must approve the workflow run. Follow the [code of conduct](CODE_OF_CONDUCT.md). Send security concerns through the [private reporting process](SECURITY.md).

## Choose where to start

For help running the application or reporting a reproducible bug, see [support](SUPPORT.md). A documentation correction can be a first contribution. Include the step that confused you, the environment you tried and how you verified the revised instructions.

## Start a change

For a substantial change, discuss the problem, expected outcome and compatibility impact in [Issues](https://github.com/syafrialazis/workforce/issues) first. For a small correction, open a focused pull request directly. Use a branch in your fork when permitted, or a working branch if you have write access. Target the repository's default branch.

## Develop locally

1. Use Node.js 26.x and npm 11.x. Follow [local setup](README.md#local-setup) in a fresh checkout with synthetic records, a local database and unique development secrets. Keep private files and evidence outside the contribution.
2. Follow the existing strict TypeScript and Next.js App Router conventions. Keep database access and credentials server-side. Check permissions at the operation and validate external input. Review [authentication rules](docs/security/authentication.md) for access changes.
3. Add regression tests for changed behaviour, including invalid inputs and permission boundaries. For database changes follow the [database workflow](docs/database-development-workflow.md) and explain migration, compatibility and recovery implications. Regenerate clients instead of editing generated files.
4. Run `npm run check` and `npm run build` with the [selected client generated](docs/configuration.md#generating-the-selected-client). For PostgreSQL changes follow the [isolated integration instructions](docs/configuration.md#postgresql-17-verification-and-staging). Never point tests at a live database.

## Verify your branch

Run these from the repository root after generating the selected client. Stop at the first failure and use the [command reference](docs/configuration.md#everyday-development) to isolate it.

```sh
npm run check
npm run build
```

## Automated checks

The [CI workflow](.github/workflows/ci.yml) runs on pull requests, pushes to `main` and manual dispatch. Each Windows and Ubuntu job installs locked dependencies, generates the selected SQLite or PostgreSQL client, runs `npm run check` and builds the app. The ordinary regression tests use isolated SQLite databases regardless of the build provider.

The Windows PostgreSQL job also runs `npm run test:postgresql` with PostgreSQL 17 from the runner. This is the live database integration check. The Ubuntu PostgreSQL job verifies generation and compilation only for that provider. No site credentials are required. To reproduce a failure, follow the local setup above and use the failing job's provider and Node version.

## Dependency updates

CI uses npm 11.21.3 with `--strict-allow-scripts`. The version-specific approvals in [package.json](package.json) cover Argon2 and SQLite native bindings, Prisma's runtime check and the Prisma engine download. Native downloads may require network access beyond the npm registry.

When a dependency changes, run `npm install-scripts ls` and inspect the new lifecycle scripts, downloads and build steps before approving the exact version. Remove obsolete approvals and include policy changes in the same review. Reproduce CI in a fresh checkout with `npm ci --include=dev --strict-peer-deps --strict-allow-scripts --no-fund`. Avoid blanket approvals. The optional macOS-only fsevents package is outside the Windows and Linux policy.

The repository restricts external Actions to `actions/checkout` and `actions/setup-node` and requires full commit hashes for actions. Verify the upstream commit when updating either action. Review any additional action and its required permissions before changing the repository settings.

[Dependabot](.github/dependabot.yml) checks npm and GitHub Actions weekly on Mondays at 09:00 Jakarta time. Related minor and patch updates may share a pull request. Review each proposal manually, including lockfile changes, peer compatibility and native bindings. Keep actions pinned to reviewed commit hashes. No automatic merge is configured here.

Review [the Prisma override](docs/security/prisma-effect.md) and [existing deferrals](docs/release-notes.md) before accepting changes to the database stack. Treat new advisories independently. Maintainers should verify Dependabot alerts and security update settings separately on GitHub.

## Submit for review

Explain what changed and why, link related issues, list checks run and disclose anything untested. Update user documentation where applicable. Use synthetic screenshots for UI changes. Explain new dependencies, review the [Prisma override](docs/security/prisma-effect.md) and keep unrelated lockfile changes out of the request.

Review the files you are submitting, including new assets and their licenses. Submit only work you have permission to share under the [project license](LICENSE) or clearly documented compatible third-party terms. Maintainers review contributions and decide what to merge and release.
