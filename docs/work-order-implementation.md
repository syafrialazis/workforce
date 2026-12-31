# Work Order Management implementation plan

## Session checkpoint

Phase 2 delivered Available Work, My Work, claiming, workload advisories and optional proximity discovery. [Phase 3 through Increment 6](features/work-order-execution.md) adds execution persistence, authorized form retrieval, response validation, worker transitions, draft saving, private evidence handling and submission for review with workload updates. Workers can start, continue and submit work from My Work and view their submitted responses. The original planning sections below describe earlier milestones.

The owner approved **Phase 1 through Increment 6**, including application of the Increment 1 migration to the development database. Review the current files and [engineering instructions](../AGENTS.md) when resuming. Preserve user changes, work locally, avoid Git operations and obtain approval before changing conflicting tests, dependencies or scope.

Use this record to distinguish the approved increment from the recommendations for later increments. Update the checkpoint as each increment is reviewed. No permission to start the next increment is implied.

## Implementation sequence

**Resume here.** The [migration](../prisma/migrations/20261216000100_work_order_management/migration.sql) was applied to the development database after a verified backup. Prisma reported all six migrations current and the client was regenerated. The [server-only operations](features/work-orders.md#administrator-operations) are implemented and tested in isolation. The [administrator directory](features/work-orders.md#administrator-directory) now supports [draft creation and editing](features/work-orders.md#creating-and-editing-drafts). [Publication and draft deletion](features/work-orders.md#publication-and-draft-deletion) are implemented. Increment 6 covers [verification and operational checks](features/work-orders.md#verification). Chrome viewport and keyboard checks are complete. Physical iPhone, iPad and assistive technology checks remain outstanding.

| Increment | Deliverable                                                                                                            | Status                   |
| --------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| 1         | Prisma schema, additive SQLite migration, constraints, transactional monthly numbering, tests and setup notes          | Implemented and migrated |
| 2         | Administrator queries, validated mutations, template eligibility, publication lifecycle, conflict handling and history | Implemented              |
| 3         | Administrator navigation, directory, read-only details and version preview                                             | Implemented              |
| 4         | Creation and editing sheets, draft persistence and template review                                                     | Implemented              |
| 5         | Direct publication, draft publication, unpublication, deletion, confirmations and history UI                           | Implemented              |
| 6         | Regression, concurrency, accessibility and device verification, finalized operational documentation                    | Device checks pending    |

## Data and integrity decisions

- Use the existing Node 26, npm 11, Next.js App Router, Prisma 7 SQLite adapter, Zod and Vitest setup. No additional dependencies. Follow [template management](features/work-order-templates.md) and [authentication](security/authentication.md).
- Introduce WorkOrder, WorkOrderSequence and WorkOrderHistory. Use UUIDs for orders and history, an integer revision, creator and updater relations, and the exact immutable WorkOrderTemplateVersion UUID. Never copy the JSON form into an order.
- Allocate WO-YYYYMM-NNNNNN at first persistence, including direct publication. Derive the month on the server using APP_TIME_ZONE and displayTimeZone (default Asia/Jakarta). Atomically increment a permanent monthly counter in the creation transaction. Start at one, reject overflow beyond 999999, allow gaps and never recycle issued numbers. Do not change the reference on transitions.
- Follow the recommended defaults unless the owner revises them. Allow duplicate titles. Require a trimmed title (200 characters), template and priority (LOW, NORMAL by default, HIGH or URGENT). Optional instructions (5000), target asset (200), location (300) and due date (valid YYYY-MM-DD calendar day). Warn on past dates. Event timestamps use DateTime.
- Only DRAFT and PUBLISHED. New drafts can be deleted until first publication. Set firstPublishedAt once, set publishedAt on each publication and clear only publishedAt on unpublication. Published orders cannot be edited or deleted. Return an unclaimed order to draft before editing. Add an atomic claim exclusion when claiming exists.
- Record CREATED, UPDATED, TEMPLATE_CHANGED, PUBLISHED, UNPUBLISHED and DELETED in the same transaction as the change. Retain reference, actor, time, revision and relevant version IDs. Deleting an eligible draft nulls the history link. Preserve administrative history and previous published template references. Full historical snapshots of operational text are outside the current design.
- The actor-scoped unique creation request UUID on CREATED protects against duplicate requests. Reuse the same UUID when retrying the same creation. Only an exact, normalized replay against revision zero returns the previous result. Changed, deleted or mismatched orders produce a conflict. Never perform a second creation for a reused key.

## Backend and template rules for Increment 2

- Follow src/lib/templates/{queries,mutations,validation}.ts and src/lib/users/queries.ts. Add server-only queries and mutations and strict Zod command schemas under src/lib/work-orders. Use requireRole for administrator reads and requireAdministrator plus transaction-level account, role, session version, credential and deadline checks for writes. Preserve the two-hour session and existing revocation triggers.
- Commands are create, createAndPublish, save, publish, unpublish and delete. Accept expected revision and ID for existing records. Check status and revision in conditional writes, increment revision on success, and derive server-controlled data from the session and database. Roll back the entire operation on failure. Retry only verified transient contention with bounded attempts and full revalidation.
- On creation, template change and publication, verify the active parent, latest published version UUID and valid definition using publishSchema or readContent. Ignore unpublished template edits. An unchanged stale or inactive selection can remain while editing other draft fields. Block publication until explicit review and adoption of an eligible latest version. Never silently upgrade. Recheck inside the transaction, including after unpublication. Preserve access to historical versions even if inactive.
- List queries return minimal fields. Keep data access in server-only modules and use Server Actions with path revalidation. No separate REST layer.

## Interface for Increments 3–5

- Follow [UI conventions](features/ui-conventions.md), User Management and Work Order Templates. The approved administrator navigation and test order is Dashboard, Work Orders, Work Order Templates, User Management. Other roles keep Dashboard only.
- Add /work-orders under src/app/(protected) with page.tsx, actions.ts and local table, form, sheet, template selection and details components. Search reference, title, template, target asset and location. Reuse useTableSearch (350 ms), TableSearch, Choice, ClearFilters and TablePagination (10/25/50). Keep search out of URLs, clamp pages, filter status and priority. Use allowlisted sorting, newest creation first, stable ID tie-breaker, business priority order and missing due dates last.
- Show reference/title, template/version, priority, status, due date, created date and contextual actions. Preserve mobile access to identity, status, priority and actions. Use the existing 480px administrative sheet with general information, target information, priority and scheduling. Show version, latest indicator, publication date and total/required field counts. Reuse TemplatePreview and TemplateForm for the selected UUID. No worker answers required or saved.
- Use existing buttons, badges, alerts, confirmation dialogs and Sonner. Handle unsaved edits, pending operations, focus, inline errors, empty states and conflicts. Require explicit confirmation for consequential actions. Reuse modules without changing existing consumers.

## Geographical foundation

Keep [work order coordinates](features/work-orders.md#optional-map) independent of the free-text location and [local map](maps/local-basemaps.md). The [geographical module](../src/lib/geo/coordinates.ts) defines a complete numerical point in decimal degrees. Work order validation and SQLite enforce a complete pair or no point. Preserve omitted pairs on updates and clear both values on explicit removal. Map coverage never determines work order eligibility.

## Future worker work order pool and proximity discovery

Plan this work with the worker pool. No implementation is approved by this roadmap.

- Let workers browse eligible orders before requesting location. On an explicit action, request a current position through the Browser Geolocation API in a secure context. Allow manual refresh. If permission is denied, positioning times out or the device cannot supply a location, keep ordinary browsing available and offer retry where appropriate.
- Display approximate straight-line distance for each order with a known point when a worker position is available. Offer a selected radius and nearest-first sorting. Compare unrounded metres, include the radius boundary and round only for display.
- Keep orders without coordinates accessible. Show “Distance unavailable” and sort them last by distance. With a radius active, offer a separate unknown-distance group or option so these orders remain discoverable without counting them as matches.
- Authenticate on the server and apply worker eligibility and authorization before proximity filtering, counts or disclosure. Validate positions, radius and sort choices. Recheck eligibility on any future claim. Neither proximity nor a client-reported location grants access.
- Apply search and ordinary filters, then calculate distances across eligible candidates before radius filtering, ordering and final pagination. Use a stable ID tie-breaker and count the filtered results. Evaluate server-side calculation for correct pagination against the privacy benefit of keeping the location on-device when the complete authorized candidate set is available locally.
- Keep browsing positions transient and out of URLs, analytics and routine logs. Calculate distances dynamically. Do not store worker-relative distances on work orders or track workers in the background. Measure representative volumes and query latency before considering bounding boxes, indexes or spatial infrastructure.

### Future distance utility and acceptance checks

When the pool needs it, implement a pure Haversine calculation taking two validated coordinate pairs and returning metres. It must work without maps, tiles, external APIs or additional backend services. Reuse it for En Route departure distance, Start Work arrival checks, configurable geofencing and optional completion checks. Keep thresholds, exceptions and evidence retention in each workflow. Assess reported accuracy, freshness and spoofing risks before enforcing proximity. Keep worker observations separate from the intended destination.

Test identical and known points, symmetry, negative coordinates, equator and prime meridian crossings, poles, antimeridian crossings, tiny and near-antipodal distances, invalid input and rounding at radius boundaries. Verify permission failures, missing points versus zero distance, inaccessible orders excluded from counts, stable ordering across pages, disabled maps, no external requests and no persisted discovery distances.

## Verification and boundaries

Use src/lib/test-database.ts and isolated migrations. Verify rollover, contention across independent connections, rollback, overflow, immutable references, deletion and history. Test authorization, duplicate commands, stale edits, racing template publications, direct publication, unpublication, republication, invalid transitions and existing module regressions. Run npm.cmd run check and npm.cmd run build. Verify keyboard access and layouts at 320, 390, 768, 1024 and 1440px when UI exists.

Defer asset and location master data, worker pools, location capture, distance calculation, geofencing, claiming, assignments, capacity, execution, answers, evidence uploads, submissions, review and corrections, notifications, escalation, KPIs, reporting, offline work, recurrence and advanced scheduling. Do not add placeholder infrastructure.
