# Work order assignments

[Work order cancellation](features/work-order-cancellation.md) also closes both assignment roles and invalidates their pending requests. The earlier increments below describe the original assignment lifecycle.

## Increment 1

The [SQLite migration](../prisma/migrations/20261221000100_assignment_foundation/migration.sql) adds persistence and integrity rules. Existing claims, execution, draft saves and completion populate the new records. Do not use manual database updates to operate this workflow.

## Ownership and authorship

- WorkOrder holds current ownership. SQLite triggers open a WorkOrderAssignment for each claim, copy worker travel and start times, and close periods at replacement, release or completion. Completion preserves final ownership fields. A later claim by the same person gets a new period ID. Do not insert a second period in application code.
- Before this migration, assignment was permanent and self-claimed. Backfill uses claim timestamps and owners. Completed periods close at completion under the approving reviewer. Historical draft attribution follows the sole owner at the saved timestamp. Old history events keep their original fields and have no new assignment links.
- WorkOrder.draftSavedById identifies the latest draft writer. WorkOrderReview.reviewerId identifies the original contributor, draftSavedById the latest draft writer and finalizedById the decision maker. A first-time decision can have no saved draft. Earlier draft contents are not versioned. Submission authors, evidence uploaders and sealed evidence links remain unchanged.
- Worker replacement clears active execution times. Inherited responses and draft timestamps can predate the new claim. Existing distance filters use transient location data. No travel coordinates or travel distance are recorded.
- An order with assignment history cannot be unpublished or have its original details edited after release.

### PostgreSQL migration preparation

The [4C.3 migration](../prisma/postgresql/migrations/20261227000300_work_order_lifecycle/migration.sql) uses partial unique indexes for one open period and one pending request per order and role. The ownership trigger closes the previous period before creating its replacement. It uses native UUID generation, stores text IDs and runs with its owner's privileges and a fixed search path. Keep runtime access to assignment periods read-only. Request resolution must precede period closure except for invalidation.

Live testing remains pending. Verify that a failed handover rolls back both the request and ownership changes. The unique indexes do not coordinate a simultaneous request and release. Test that pair separately when implementing PostgreSQL transactions.

## Increment 2

[changeAssignment](../src/lib/work-orders/assignments.ts) is a server-only administrator operation. Increment 6 connects it to the work order details sheet. No new migration or dependency is required.

Supply the work order ID, assignment period ID, current revision, action (release or reassign) and a trimmed reason of 1–2,000 characters. Reassignment requires a replacement ID. The server derives the role from the period and checks the administrator again inside the transaction. Only the immediately preceding identical operation by the same administrator can be acknowledged as a retry. Refresh after any other conflict.

| Current work                      | Worker change                                                                        | Reviewer change                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Assigned, en route or in progress | Clear active execution times and restart as assigned or vacant. Preserve saved work. | Unavailable                                                      |
| Awaiting review                   | Keep submission and waiting state                                                    | Vacant already                                                   |
| Under review                      | Keep reviewer and submission                                                         | Release returns to awaiting review. Transfer stays under review. |
| Revision requested                | Keep correction context                                                              | Keep correction context even during a vacancy                    |
| Completed or unpublished          | Blocked                                                                              | Blocked                                                          |

Replacement accounts must be active, have the correct role and have completed credential setup. Current assignees and users with any opposite-role period on the same order are excluded. This deliberately covers historical participation even without a final submission or decision.

Claims and transfers use the same workload warning. Transfers only check the threshold when the affected responsibility counts as active. At or above the recommendation, return the current active count and recommendation for explicit acknowledgement. Discard that acknowledgement when changing candidates. A stale count or recommendation prompts another warning. As with claims, only the first crossing logs a threshold event. It references the incoming assignment and the administrator who acknowledged the warning.

The assignment event references the outgoing period. Its end time matches the incoming period's assignment time for direct transfers. The same transaction records the administrator reason, invalidates a superseded pending request on that period and preserves the opposite assignment. A failed audit insert rolls back the entire change. Released orders remain protected from administrative editing and unpublishing.

### SQLite concurrency

The installed adapter starts deferred transactions. Two readers can otherwise contend while upgrading to writers, including a claim and transfer on different orders for one candidate. After checking authorization, the shared writeOrder transaction issues a zero-row update before reading ownership or workload. SQLite reserves the writer without changing rows or firing row triggers. Busy upgrades use the existing bounded transaction retries. Sustained contention can still return a retryable failure.

### PostgreSQL concurrency

Serializable writes take a shared lock on the acting account before checking the role and session version. Reassignment and nomination also protect the candidate's eligibility. [Order locks](../src/lib/work-orders/write-locks.ts) coordinate ownership changes with request decisions, cancellation and review writes. Publication batches acquire locks in ID order. Keep the revision, ownership and workload checks inside the retried transaction. A serialization conflict requires a new snapshot and a fresh authorization check.

## Increment 3

### Claims and vacancies

- Pool lists, direct lookups and claim writes exclude previous participants in the opposite role. Completed orders cannot be claimed even with a vacant worker. A released order keeps its management restrictions. The administrator directory shows execution status independently of worker ownership.
- Both roles can be vacant while awaiting review. A reviewer can claim the latest submitted version and approve it without a current worker. A worker claiming a waiting order has read-only access to the current submission. Waiting claims do not add active workload or trigger warnings. A later revision activates the worker under the existing workload rules.
- A vacant review during revision becomes claimable after resubmission. The worker creates exactly one new snapshot. An assigned reviewer resumes automatically. Neither a claim nor a transfer creates a submission.
- Pool responses contain operational metadata only. Claiming a released in-progress order requires a fresh start before accessing responses and attachments. A correction uses the existing revision workflow without another travel or start step.

### Access and attribution

Current ownership grants access to the applicable persisted work. The latest submission is addressed by order and submission number. Its author and revision can differ from the current owner and order revision. The reviewer can edit an unfinalized inherited draft. Saved comments and remarks carry over, and any previous proposed decision is shown separately. The new reviewer must select a decision before finalizing. Historical review details identify the actual finalizer.

Worker evidence downloads check the active current worker and current attachment before and after file verification, regardless of uploader. Reviewer downloads remain scoped to the current submitted version. Transfers do not copy or delete files. An upload losing its revision or owner before attachment cannot overwrite the file. Existing cleanup removes unused staged bytes.

Ownership changes increment the order revision. Writes require the current actor and revision, including after the same user returns. A submission retry cannot cross a worker transfer. Reads and downloads already delivered to a browser cannot be recalled. Unsaved edits never transfer. An open screen can remain stale until refresh or a subsequent operation. A conflict requires reloading before continuing.

### Remaining limits

The inheritance notice records prior worker participation, not field-level authorship. Earlier drafts are not versioned. The current review editor exposes the current attempt only. Historical submission browsing remains administrator-only.

## Increment 4

The [request operations](../src/lib/work-orders/assignment-requests.ts), [approval operation](../src/lib/work-orders/assignments.ts) and [request queries](../src/lib/work-orders/assignment-request-queries.ts) are server-only. There are no new pages, public actions, notifications or migration in this increment.

### Lifecycle

| Outcome     | Who can cause it                                      | Effect                                                                                               |
| ----------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Pending     | Current worker or reviewer                            | One request per open assignment role. Ownership, workload, access and order revision stay unchanged. |
| Withdrawn   | Original requester                                    | Optional explanation defaults to “Withdrawn by requester.”                                           |
| Rejected    | Administrator                                         | A decision reason is required. The existing assignment continues.                                    |
| Approved    | Administrator                                         | The selected release or reassignment and the decision commit together.                               |
| Invalidated | Server during a direct ownership change or completion | A direct change supersedes the affected period only. Completion closes both roles' pending requests. |

Resolved requests are terminal. Submit a new request to change a withdrawal or rejection. For a pending change of mind, withdraw first. A request remains valid across travel, draft saves, evidence edits, submissions, review claims, revision and resubmission. An inactive assignee can still be replaced. A nominee losing eligibility does not close the request.

### Calling the operations

- Read the open period with myAssignmentContext. Create with its assignmentId, a fresh creationRequestId UUID, type and reason. Only REASSIGNMENT accepts nominatedUserId. Supply the same key and identical normalized content when retrying. A retry returns the original request ID even after resolution. Reusing a key for different content fails.
- Approve with requestId, the latest order revision, a decision reason and an explicit replacementId for reassignment. A stale revision requires refreshing the order and reviewing it again. A warning leaves the request pending. Only acknowledge the displayed active and recommended counts for the selected candidate. Nomination neither reserves capacity nor grants access.
- Use approveAssignmentRequest for approval. A direct changeAssignment supersedes the pending request. Rejection and withdrawal require the request ID. All explicit reasons are trimmed and limited to 1–2,000 characters. Matching retries acknowledge the recorded outcome without repeating the change. Conflicting decisions fail.
- Authorization, eligibility, resolution, ownership and history writes share the existing transaction. SQLite checks that the original period is open at approval. The approval record is written immediately before changing ownership. Any subsequent failure rolls back the entire operation. Request events link to the request and assignment. The actor of an automatic invalidation is the user whose action triggered it.

### Privacy and query limits

Personal history defaults to all statuses. It includes the reference number and the request outcome after loss of ownership, without the current order contents. Administrators default to pending requests and can filter by role, status and type. Both lists support reference search and pages of 10, 25 or 50, newest first. Administrator search also matches requester name. Reasons are visible to administrators and the requester. Keep sensitive details out of URLs, logs and general directory searches.

Nomination search requires an owned open period and a nonempty name search. It returns up to ten eligible names and IDs, without email or workload. Names may be shared or change over time. Account IDs are authoritative. Final replacement selection and workload confirmation belong to the administrator. No replacement acceptance step is required.

## Increment 5

Open an assigned order from **My Work** or **My Reviews**. In the details sheet, choose **Request release** or **Request reassignment**. Enter a reason and optionally search for a replacement by name for reassignment. If names are ambiguous, leave the nomination empty. Administrators make the final selection. A pending request does not change ownership, execution status or workload. Continue work as usual.

The personal directory shows a separate pending badge. Open the assignment to see the reason, date and nominee. **Withdraw request** is available there and in **My Requests** while the request is pending. Withdrawal accepts an optional reason. To change a pending request, withdraw it and submit a new one.

**My Requests** opens a paginated history sheet from either personal directory, including when there are no current assignments. Search by order number or filter by status. Resolved records show the outcome and any actual replacement. The history does not link back to protected work contents. Available pools receive no pending indicators or reasons.

### Operational limits

- The [Server Actions](<../src/app/(protected)/work-orders/request-actions.ts>) use the existing role and ownership checks. The details query supplies the assignment period and a server-generated creation key. Retries from the same loaded panel reuse that key. After a connection failure, check My Requests before submitting again.
- Closing a dialog discards unsent input. Request controls live in the assignment summary. Save open work or review drafts before leaving the editor to request a change.
- Successful submissions and withdrawals refresh the current directory. There are no live notifications or background polling. Refresh the directory or reopen My Requests to see changes made elsewhere.
- There is no automatic expiry. A request can remain pending until the requester withdraws it, an administrator decides it or the underlying assignment ends.

## Increment 6

Administrators can open **Assignment Requests** from the sidebar. The directory starts with pending requests, newest first. Select a work order title to compare the original request with current ownership and execution status. The request and its outcome remain visible when ownership changes later.

### Administrator table

- Filter by role, request type and status. Search matches one literal phrase of up to 120 characters, ignoring case, after a 350 ms pause. It covers work order title and number, requester, role, request type, nominated replacement, status and requested time (displayed text or YYYY-MM-DD in the application time zone). Hidden columns remain searchable. Open the details sheet to read reasons. Reasons are excluded from table cells and search.
- Select a heading to sort ascending, then select it again to reverse. Narrow screens also have a sort selector and direction button. Work order sorts by title and requester by name. Missing nominees come last in both directions. Request ID breaks ties.
- Search, filter, sort and page size changes return to page one. **Clear filters** restores pending requests and retains ordering and page size. The URL retains filters, sort, page and page size (10, 25 or 50). Browser reload clears search and column preferences. The in-page **Refresh** button keeps both. The work order column stays visible so details remain accessible.
- Search and sorting by title, requester or nominee can scan all matching directory metadata on the server before paging. Memory and processing time grow with the filtered set. Only one page of full request records is returned to the administrator, including reasons for the details sheet. Hiding a column is a display preference.

### Decisions

- **Approve release** returns the responsibility to the appropriate pool when eligible. **Approve reassignment** requires an explicit eligible replacement. **Reject request** keeps ownership unchanged. Each decision requires a reason visible to the requester.
- Find a replacement by name or email. Search shows at most ten matches in name order. Refine the search when multiple people share a name. The nominee shortcut searches by name. Only the exact nominated account carries the nominated label. Ineligible nominees cannot be selected. Email addresses and workload figures are restricted to the administrator search.
- Compare current active workload, projected active workload and the recommendation. Waiting responsibilities add zero. An active assignment at or above the recommendation requires separate confirmation. Selecting a different person clears the acknowledgement. The write transaction checks eligibility and counts again.
- Resolved requests are read-only. If a concurrent decision or order change prevents approval, refresh the directory and inspect the latest details. A new request does not suspend work. The list and sheet are snapshots without live updates.

### Direct changes and history

Open **Work Orders**, select an order and find **Assignment history**. Each open period offers **Release** and **Reassign**. Confirm the role, current owner, replacement if applicable and reason. Direct changes are recorded in administrator history. They invalidate a pending request for that period with a standard explanation. Use the request page to approve the request itself.

The confirmation includes the pending request ID or an explicit absence. The server compares this with the open period inside the write transaction. If a request appears, disappears or is replaced while the sheet is open, refresh before continuing. This check matters because request creation and withdrawal do not increment the execution revision.

Assignment history includes the assignee, assigning actor, start and end times, recorded worker travel and execution times, and who ended each period. Completed periods have no assignment controls. The event timeline includes direct decision reasons and distinguishes the person who acknowledged a workload warning from the person receiving the assignment.

In **My Work** and **My Reviews**, the pending badge sits at the opposite end of the title and reference row. Execution status remains separate. No database migration or new dependency is required.

## Contract for subsequent increments

1. Authorize every operation on the server. Bind changes to an open period and compare the current order revision at write time. Bind reviews to the latest submission. A saved request remains valid across ordinary draft saves.
2. Reuse the assignment transaction for request approval. Resolve an approval while its original period is open, then update the owner. Throw to roll back if any conditional write fails. Invalidate both pending roles on completion in that same transaction.
3. Enforce one pending request per order and role. The database also enforces unique requester and creation key pairs. Supply server timestamps with millisecond precision. Trim reasons and validate 1–2,000 characters. Withdrawal and invalidation need a recorded explanation. Keep reasons out of pool queries, logs and unrelated users' views.
4. Recheck eligibility, conflicts and projected workload transactionally. Existing thresholds are recommendations with acknowledgement. Pending requests and nominations confer no access and do not affect counts.
5. Preserve revision context. Resubmission with a vacant reviewer creates one snapshot and returns to awaiting review. Releasing a reviewer under review returns to awaiting review without creating a snapshot. Preserve the original contributor when another reviewer continues a draft.
6. SQL constraints alone cannot authenticate callers. Reuse existing white-and-blue directory, sheet and confirmation components for later UI work.

## Migration and recovery

SQLite rebuilds dependent tables inside one immediate transaction. Allow space for temporary tables and a private backup. Keep the database, backups and evidence outside version control and external services. Back up via SQLite before deployment and retain matching evidence storage. This migration does not move evidence files.

Run the migration tests in src/lib/work-orders/review-persistence.test.ts and the full npm check and build scripts. Compare original columns and row counts, verify open ownership, run SQLite integrity_check and foreign_key_check, and confirm migration status. Custom triggers and partial unique indexes must survive future table rebuilds. Prisma schema generation alone does not reproduce them.

If recovery is necessary, stop writers and preserve the current database and evidence first. Restore the verified pre-migration snapshot with the matching application version only after assessing intervening writes and obtaining approval. Restoring an older database can lose later changes. Never reset the database as a migration repair.

See the [operational dashboard](features/dashboard.md) for administrator metrics, filters and limits.
