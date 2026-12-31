# Workforce Management engineering instructions

## Approval and scope

1. Before any implementation, inspect read-only and propose the smallest independently verifiable increment. Explain decisions, framework conventions, trade-offs, security, data integrity, edge cases, long-term consequences, assumptions and uncertainties. Wait for explicit approval before changing state.
2. Implement only approved work. Stop and consult the user before significant deviations, unexpected risks or changes to conflicting test expectations. Keep unrelated findings separate. Report changes, decisions, verification, remaining limitations and follow-up.

Work locally. Never run Git commands or publish or upload project code without explicit authorization. Plan approval grants no Git permissions. Preserve user changes. Obtain separate explicit approval for destructive or disruptive actions including deletion, data loss, configuration overwrites, removal of functionality and destructive migrations. Explain affected resources, necessity, alternatives, reversibility and recovery first.

## Engineering practices

- Review [authentication security](docs/security/authentication.md) before modifying identity, session or authorization behavior. Preserve the two-hour absolute limit and SQLite revocation trigger. Use server-side role checks at each protected operation.

- Prioritize correctness, data integrity, privacy and security ahead of speed. Challenge unsafe assumptions. Prefer simple, idiomatic solutions and existing framework capabilities. Avoid speculative abstractions or unrelated refactoring.
- Verify APIs against installed versions and authoritative documentation. Use npm with Node 26. Get explicit approval before installing, removing or changing dependencies. Assess compatibility, maintenance, licensing, security and overhead. Never bypass checks. Review [the Prisma override](docs/security/prisma-effect.md).
- Use strict TypeScript, @/ imports, App Router Server Components by default, and client boundaries only for interactivity. Keep secrets and Prisma in server-only Node.js code. Validate external input with Zod. Use parameterized queries. Never edit generated clients. Obtain explicit approval for migrations.
- Add proportional automated tests for business logic, including boundaries and invalid inputs. Isolate tests from local data. Run relevant existing tests, npm run check and npm run build. Investigate failures and never weaken expectations to make tests pass. Distinguish verified results from assumptions and disclose skipped checks.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
