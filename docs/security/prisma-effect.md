# Prisma configuration and Effect

Reviewed 2026-12-13 on Windows x64 with Node 26.15.0 and npm 11.21.3.

[GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw) (CVE-2026-121707) describes a high-severity regular expression denial of service in Effect's Schema.TemplateLiteral. Matching crafted input against affected schemas can consume excessive CPU. The original npm audit reported one advisory across three packages in the Prisma configuration chain.

## Current mitigation

Prisma 7.10.1 uses @prisma/config 7.10.1, which pins effect 3.20.0. The scoped npm override in package.json substitutes 3.22.1, the first patched release. Keep package-lock.json synchronized. Use npm ci and verify with npm ls effect and npm audit. The installed tree resolved 3.22.1 with zero reported vulnerabilities at initialization.

## What implementers should know

The override changes an exact upstream dependency. No Prisma usage restriction surfaced in configuration loading, schema validation, client generation, CLI SQL execution or an isolated Prisma Client query. The CLI and adapter resolved the same local database. The authentication increment verified the initial migration with migrate deploy on isolated and local SQLite databases, along with user creation, reads, updates, throttling and rollback. Production deployment remains unverified. Test future migrations on a disposable database with explicit approval before using them on real data.

Keep Prisma configuration under developer control. Never derive schema patterns or database paths from request input. This advisory concerns Effect schema matching. It does not establish that SQLite queries expose that code path.

## Review on Prisma updates

Check the upstream Effect pin. When it is patched, propose removing the override, refresh the lockfile after approval and repeat npm ci, npm ls effect, npm audit, npm run db:generate, npm run check and npm run build. Investigate failures before changing versions. Avoid forced audit fixes.
