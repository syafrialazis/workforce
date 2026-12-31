# Work Order Management

Administrators can [export matching work orders for reuse](work-order-export.md) across all directory pages.

Open a completed work order to [download its approved report and embedded evidence](completed-work-order-pdf.md).

## Current scope

The [implementation checkpoint](../work-order-implementation.md) tracks approvals and remaining increments. Administrators can browse the directory, create drafts and edit existing drafts. Administrators can also publish, return published orders to draft and delete drafts that have never been published.

See [Excel work order import](bulk-work-order-import.md) for importing up to 100 work orders as drafts or publishing immediately, workbook limits and retry recovery.

## Publish selected drafts

As an administrator, select eligible drafts in Work Orders. The header checkbox selects only eligible orders on the current page. Use **Clear selection** to start over. Changing pages, page size, filters, search, sorting or refreshing clears the selection. Page sizes are 10, 25 and 50. A request accepts 1–50 distinct IDs with their displayed revisions. This keeps all selected work visible and bounds SQLite writer time.

Use **Review and publish** for disabled drafts. Check the stored details and explicitly review any template replacement. Bulk publication requires an active template and its latest valid published version. It preserves stored details and never upgrades templates automatically. Assigned, previously assigned, cancelled, executing and published orders cannot be selected.

Choose **Publish selected** and confirm the count. Eligible workers can claim the published orders immediately after commit. The server checks account state, session deadline, revisions and eligibility inside one transaction. A changed or unavailable order blocks the whole selection. Review the affected references and select again after refresh. A draft filter hides successfully published orders.

Each publication advances the revision once and records PUBLISHED with the administrator, reference, version and time. Republication preserves the original first publication time. No new references, assignments or batch records are created. History uses the same event as individual publication. A repeated request with the original revisions cannot publish again. If the connection fails, refresh and check status and history before retrying. There is no persistent directory batch receipt. No additional deployment settings are required.

## Administrator directory

The Status column shows publication first and a color-coded execution badge for assigned published orders. Mobile rows show the same badges beside priority. Status sorting still orders by publication only.

The desktop and mobile administrator table uses slate for Draft and a white outline badge for Published. Execution badges use blue for Assigned, cyan for En Route, indigo for In Progress, amber for Awaiting Review, purple for Under Review, orange for Revision Requested and emerald for Completed. Each badge retains its text label. These colors apply only to table statuses. Priority badges, the details sheet and worker and reviewer views retain their own styles.

The Status dropdown selects one exact filter. Published includes every execution stage, including completed work. Unassigned selects published orders without a worker. Assigned selects claimed orders with no execution stage yet. Later stages match individually. Priority and text search narrow the results before pagination.

Text search matches visible execution labels such as **Awaiting Review** without regard to case. Existing assignee searches remain broader. **Assigned** matches orders with a worker at any stage and **Unassigned** includes drafts without a worker. Use the dropdown to isolate a stage.

Open **Work Orders** at `/work-orders` as an administrator. An empty directory is expected on a freshly migrated database. No setup records are created automatically.

- Search by reference, title, template name, target asset or location. Search waits 350 ms after typing and stays out of the URL. Filter by priority or status. Select a column heading to sort. Smaller screens provide a sort selector and direction button for columns that are hidden.
- Select a reference or choose **View details** in the row menu to inspect the recorded instructions, target, template, dates and history. Due dates retain their calendar day. Timestamps use the configured application timezone.
- Open the preview from the row menu or details sheet. Both use the saved version UUID even if the template is inactive or a newer publication exists. Closing the preview discards temporary inputs and returns keyboard focus to the initiating control.

## Creating and editing drafts

Title, priority and a published template are required to save or publish. Editable required controls use the [red asterisk convention](ui-conventions.md). A disabled template selector has no marker and does not waive validation. Instructions, target asset, location and due date may be blank. Provide both coordinates or leave both blank.

1. Select **Create work order** or open a draft's action menu and select **Edit work order**. Published orders remain read-only.
2. Enter a title and select a published template. New orders offer the latest eligible version of each active template. If none are available, publish an active template in Work Order Templates first.
3. Check the version, publication date and field counts. Previewing the form does not submit the draft. Closing the preview clears its temporary answers without changing the administrative fields.
4. Optionally add instructions, target asset, location and due date. Under Location, select **Add coordinates** to enter latitude (-90 to 90) and longitude (-180 to 180) in decimal degrees. Use a decimal point or comma. Both values are saved to six decimal places. **Remove coordinates** clears the pair without changing the location text. Priority defaults to Normal. A past date shows a warning using the application timezone and is permitted.
5. Select **Save draft** or **Save changes**. The directory retains its filters, which can hide the saved draft. Clear filters or search for the title if necessary. Cancel or close the sheet to discard unsaved changes after confirmation.

Existing drafts retain their recorded template version. If a newer version is available, preview both versions and select **Use version** for the new version. Confirm the replacement and save. You can edit other details without replacing an existing stale or inactive version. If the selected version becomes ineligible during creation or replacement, the sheet refreshes the available versions and retains your entries for review.

If another administrator changes the order, a stale revision cannot overwrite their changes. Review the latest record before reapplying your edits. If the result of a creation is uncertain, retry the same details in the same sheet. Reopening the creation sheet generates a new request identifier.

## Optional map

The work site is an optional pair of numerical fields, `latitude` and `longitude`, in decimal degrees. Six decimal places preserve numerical resolution. Actual accuracy depends on how the point was obtained. Map coverage does not restrict valid coordinates or [future proximity discovery](../work-order-implementation.md#future-worker-work-order-pool-and-proximity-discovery).

Under **Location**, choose **Add coordinates** or **Edit coordinates**, then **Select on map**. Tap to place a pin or drag it to adjust the coordinates. Opening, panning or zooming the map leaves the form unchanged. **Hide map** retains your entries. A valid manual pair updates the pin. The location text stays independent.

In details, **View map** opens a read-only pin. The [local Jakarta map](../maps/local-basemaps.md) has limited coverage. A point outside its configured bounds can still be saved. If maps are disabled or unavailable, use the manual fields or leave both empty.

Authorized workers and reviewers can see site coordinates in work order details. Their directory rows omit latitude and longitude, including during search. Proximity results can include the calculated distance.

## Publication and draft deletion

- Select **Publish** during creation to publish directly. For an existing draft, select **Review and publish** from the row menu. You can publish without editing or include your changes in the same operation. Check the template name and version before confirming. Publication requires the latest eligible version.
- Use **Amend work order** for eligible published changes. **Unpublish** returns an eligible order with no assignment history to draft for full editing. The reference number, first publication time, template version and history are preserved.
- **Delete draft** is available only before the first publication. Confirm the reference number carefully. Deletion permanently removes the draft and retains a history record. The reference number cannot be reused.

## Published amendments

Open **Work Orders**, use the row menu and select **Amend work order**. Enter the changes and a reason of 1 to 2,000 characters after trimming. Select **Review changes**, check the previous and new values, then **Save amendment**. A red asterisk marks required inputs. The exact template version stays visible even if it is inactive or a newer version exists.

| Order state                                         | Priority and due date | Title, instructions, asset, location and coordinates |
| --------------------------------------------------- | --------------------- | ---------------------------------------------------- |
| Published, never assigned, no saved work            | Editable              | Editable                                             |
| Assigned, en route or in progress                   | Editable              | Locked                                               |
| Awaiting review, under review or revision requested | Editable              | Locked                                               |
| Released, including a vacancy before travel         | Editable              | Locked                                               |
| Completed or cancelled                              | Locked                | Locked                                               |

An amendment cannot change the template or version. The existing draft editor retains its own template rules. If the scope must change after assignment, [cancel the original](work-order-cancellation.md) and create a replacement. Release does not restore scope editing. Coordinates must form a valid pair. A due date can be added, removed, extended or brought forward. Past dates show a warning and remain valid.

Amendments preserve assignments, pending requests, drafts, evidence, submission versions, decisions and execution timestamps. They do not notify users or update already open screens. The next read shows the new details. An earlier form or pending request approval may have a stale revision. Review the current order before retrying. A validation failure keeps the editor open. Copy unsaved text before closing it.

The server checks administrator access and the current revision inside the shared write transaction. Scope changes additionally require no assignment periods, execution activity, responses, saved drafts, evidence or submissions. A successful write advances the revision once. The **Amended** history entry records the administrator, timestamp, reason, before and after values, execution status and open assignment identities. Avoid sensitive information in reasons. No effective changes produce no event. If a connection fails, check history before retrying. An identical retry by the same administrator at the immediately preceding revision can acknowledge the committed result.

The [SQLite migration](../../prisma/migrations/20261221000300_amendments/migration.sql) rebuilds the history table to extend its event constraint and updates the execution guards. Preserve its custom triggers and indexes. Back up the private database and matching evidence before deployment. Verify original history rows, foreign keys, integrity and migration status afterward. The migration does not move evidence. Use application operations for audited writes. Restoring a backup can lose subsequent changes and requires separate approval.

## Administrator operations

The [queries](../../src/lib/work-orders/queries.ts) require an administrator session. The directory supports literal substring search, priority and status filters, allowlisted sorting and pages of 10, 25 or 50 records. Search matches title, reference, assignee or Unassigned, template name and version, priority, publication and execution status, due date and creation timestamp. Location and target asset matches are retained. The Work order heading sorts by reference. The template list validates the latest definitions on the server and returns summaries, including field counts. Details show the selected version, latest eligible version, administrator names and event history. Reuse the template preview by version UUID.

The [Server Actions](../../src/app/%28protected%29/work-orders/actions.ts) construct a specific command for each operation. Save draft accepts only creation and draft edits. [manageWorkOrder](../../src/lib/work-orders/mutations.ts) validates the [command and content](../../src/lib/work-orders/validation.ts) and checks the authenticated administrator again in the transaction, including account state, credentials, session version and deadline. It derives identity, publication timestamps and status. The following table covers the server-only operations.

| Command                  | Required input besides action | Behavior                                                                                |
| ------------------------ | ----------------------------- | --------------------------------------------------------------------------------------- |
| create, createAndPublish | creationRequestId, content    | Save a new draft or directly publish in one transaction.                                |
| save, publish            | id, revision, content         | Update a draft or publish its submitted details. Preserve the reference.                |
| unpublish                | id, revision                  | Return a published order to draft. Preserve its original publication time and template. |
| delete                   | id, revision                  | Permanently delete only a never-published draft. Keep its history and reference.        |

Content includes title, priority, templateId and templateVersionId. Optional fields are instructions, targetAsset, location, dueDate and the latitude/longitude pair. Omit both coordinates to preserve an existing point or send two nulls to clear it. Use the exact selected version UUID. Active templates with valid published definitions qualify. An unpublished template draft has no effect. An existing draft can retain a stale or inactive version during unrelated edits. Changing versions or publishing requires the latest eligible selection, including after unpublication. Show the updated version for explicit review before submitting a new selection.

Generate one request UUID per new order and retain it when retrying a lost response. The original administrator can recover the result when the normalized content and action match an unchanged order at revision zero. Reusing the key after modification, deletion or a different request returns a conflict. Refresh the directory before starting a new creation. For existing orders, use the returned revision on subsequent edits and preserve unsaved input if a concurrent change prevents saving.

An update and publication can share a revision and timestamp. History preserves the administrator and template references for each event. A competing claim can close the scope editing window before an amendment commits.

## Configuration and assumptions

| Setting       | Example                       | Operational meaning                                                                                                                                                                                   |
| ------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime       | Node.js 26, npm 11 on Windows | Use the project's installed Prisma CLI and SQLite adapter. Run the examples in PowerShell from the directory containing package.json.                                                                 |
| DATABASE_URL  | `file:./prisma/dev.db`        | Example only. Follow [SQLite placement](../configuration.md#sqlite-placement) for private absolute paths. Verify the target before migration.                                                         |
| APP_TIME_ZONE | `Asia/Jakarta`                | The [date utility](../../src/lib/date.ts) uses this default when the variable is absent. An empty or invalid zone fails allocation. Use a supported IANA zone consistently on the application server. |
| Due date      | `2026-12-31`                  | Optional calendar date with no time or timezone conversion. Creation, modification and publication use timestamps.                                                                                    |

The example configuration hides map controls with `MAP_ENABLED=false`. Follow the [basemap guide](../maps/local-basemaps.md) to enable maps. Keep the SQLite file on persistent local storage and follow the [deployment guidance](../security/authentication.md#deployment). One authoritative database owns the sequence. Independent copies allocate independently and can issue duplicate numbers across environments.

Changing APP_TIME_ZONE changes which month receives new numbers near midnight. Agree on the business timezone before first use, keep the server clock synchronized and restart after configuration changes. Existing references remain fixed. For example, 31 December 2026 at 17:00 UTC is 1 January 2027 at 00:00 in Jakarta, so the first allocation for that month is `WO-202701-000001`.

## Applying the migration

The [coordinate migration](../../prisma/migrations/20261218000100_work_order_coordinates/migration.sql) adds two nullable columns and checks that both are absent or both are numeric and in range. Existing orders start without coordinates.

The [migration](../../prisma/migrations/20261216000100_work_order_management/migration.sql) adds three tables and their constraints, indexes and triggers. It requires no backfill of users or templates. The [Prisma schema](../../prisma/schema.prisma) describes the relations and indexes. SQLite enforces additional rules in migration SQL. Preserve those rules and existing authentication and template triggers in future table rebuilds. Use the migration history instead of schema push.

1. Obtain explicit approval for the target database. Verify the project root, database path and pending migrations. Stop writes and take a consistent, restorable SQLite backup before applying changes. A copy of an open database file can omit journaled changes.
2. Validate and inspect the migration status with the installed tools.

```powershell
npm.cmd run db:validate
.\node_modules\.bin\prisma.cmd migrate status
```

3. Review every pending migration. The deploy command applies **all** pending migrations. Stop on unexpected changes, missing migration history, drift concerns or failed migrations. Do not reset the database.
4. Only after approval, apply the reviewed migrations and verify status. Stop on errors before proceeding to the next command.

```powershell
.\node_modules\.bin\prisma.cmd migrate deploy
.\node_modules\.bin\prisma.cmd migrate status
npm.cmd run db:generate
```

5. Restart the development server in the intended mode. The [database module](../../src/lib/db.ts) caches the Prisma client during development. A stale client can lack new delegates. Generating a client alone does not create tables. For production, generate the client before building the application and coordinate deployment with the database migration.

If recovery is necessary, keep writes stopped and review the failed migration and backup with the administrator. After restoring an older backup, reconcile references issued since the backup before permitting new creations. A restored counter cannot account for numbers issued after the backup. Never reset a counter to the number of remaining orders.

## Number allocation and persistence

Use [allocateWorkOrderReference](../../src/lib/work-orders/reference.ts) with the transaction client after validating the administrator and selected template. Use the server clock in production. The optional instant supports deterministic tests. Never accept the time, month or reference from the browser.

- WorkOrderSequence holds one row per YYYYMM in the application time zone. SQLite and PostgreSQL use the same parameterized upsert with RETURNING inside the creation transaction. Rollback restores the counter. Each month starts at 000001. After issuing 999999 the allocator returns null and the caller must stop creation. Never roll over within the same month.
- Allocate once on first persistence and insert the order and CREATED event in that transaction. Direct publication also requires a PUBLISHED event. Throw on a failed write to roll back the transaction. Returning an error object after a successful write can commit partial work. A rolled-back allocation was never issued.
- SQLite allows one writer at a time. The command retries verified SQLite busy errors and Prisma write conflicts at most twice, repeating authorization and eligibility checks. Other failures do not trigger automatic retries. Persistent contention returns a recoverable failure.
- Editing, publication and unpublication never call the allocator. Keep monthly rows and administrative history after deletion. Avoid direct writes and SQLite REPLACE operations on these tables. Restrict database file access to trusted operators.
- WorkOrder references one immutable [template version](work-order-templates.md). The database prevents changing the order identity or an established first publication timestamp. The current publication timestamp is present only while published. Only a draft without a previous publication may be deleted.
- WorkOrderHistory retains the reference, actor, revision, timestamp and applicable template versions. The order link becomes null when a draft is deleted. The history records events rather than full historical copies of operational text. The command layer must record events, enforce permissions, validate the latest active template, guard revisions and prevent edits to published orders.

## Operational checks

- Before rollout, verify the target database, backup, migration status and business timezone. Confirm that the application can read an existing published template. An empty template selector can mean that no active template has a valid latest publication.
- If a save conflicts with another administrator's change, reopen the order and compare its current state and history before applying edits. After an uncertain publication or deletion, clear filters and search by reference before retrying. A deleted draft disappears from the directory.
- If writes repeatedly fail due to contention, check for other processes holding SQLite write transactions. Keep the database, sequence and history together during recovery. Never reset the monthly counter to fill gaps.

## Verification

```powershell
npm.cmd test -- src/lib/work-orders
npm.cmd run check
npm.cmd run build
```

The [test database helper](../../src/lib/test-database.ts) applies migrations in temporary databases. The tests exercise month boundaries, overflow, contention, atomic rollback, deletion, reference retention and publication guards. Passing these tests does not establish the migration status of any deployed database.

Concurrency tests use separate SQLite connections to the same temporary file. A release request and a cancellation that observed no pending requests cannot both succeed. The committed history must agree with the winning operation. Evidence replacement must leave one current file, and submission must preserve the exact file linked at that revision. SQLite uses a single writer, so these tests must be repeated against any additional provider.

The publication and deletion race test submits both commands against the same draft revision. Exactly one may succeed. Verify that the history and surviving order agree with that outcome.

### Browser and device checklist

Use an isolated test environment with synthetic records. For a phone or tablet, follow the [LAN development guide](../security/lan-development.md).

1. Check the directory, details, preview, editor and confirmations at 320, 390, 768, 1024 and 1440 pixels. Check for horizontal clipping, unreachable controls and scrolling with the keyboard open.
2. Open the row menu with Enter. Check that Tab stays inside the open sheet or dialog. Escape should return focus to the row action. Cancelling unpublication from details should return focus to **Unpublish** in the sheet.
3. Verify that an outdated template blocks publication until explicitly replaced. Publish, unpublish and republish. Confirm the reference is unchanged and deletion remains unavailable. Test cancellation before deleting a separate never-published draft.
4. On iPhone and iPad Safari, repeat in portrait and landscape. Check touch targets, date entry and the software keyboard. With VoiceOver, check labels, validation messages, dialog announcements and focus return.

Increment 6 used headless Chrome with simulated viewport sizes and keyboard input. Physical device, software keyboard and screen reader checks remain outstanding.

See the [operational dashboard](dashboard.md) for administrator metrics, filters and limits.

### Completed month

With Completed selected, use the Completed month field to restrict results by approval time. For example, /work-orders?status=COMPLETED&completedMonth=2026-12 selects December 2026 in the application timezone. The month applies to directory search, pagination and existing filtered exports. Clear the month for all completions. Changing status clears the month. Malformed months are ignored and future months resolve to the current month. See [historical performance](dashboard.md#historical-performance) for eligibility and limits.
