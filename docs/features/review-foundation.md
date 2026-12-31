# Review persistence

Phase 1A adds the [schema](../../prisma/schema.prisma) and [SQLite migration](../../prisma/migrations/20261220000100_review_foundation/migration.sql). It preserves the [worker execution workflow](work-order-execution.md). Phase 2B adds reviewer directories. Phase 2C enables reviewer claims. Phase 3A adds read-only submission viewing. Phase 3B adds private draft feedback. Phase 4A adds server-side decision handling. Phase 4B adds worker revision drafts and evidence changes. Phase 4C enables worker resubmission. Phase 4D adds confirmed reviewer decisions. Phase 5A adds administrator submission history and Phase 5B enables read-only access to its evidence. See the [Phase 5E acceptance record](review-acceptance.md) for the release checks and known limits. Never advance orders manually in a live database.

## Persistence contract

Publication stays separate from execution. Both assignees remain on the same work order through completion. The original worker start time and reviewer claim time are retained. The work order holds the working responses and the latest submission timestamp. Its revision tracks writes. Its submission number counts attempts starting at one, with zero for unsubmitted orders.

| Transition                        | Database behavior                                                              |
| --------------------------------- | ------------------------------------------------------------------------------ |
| In Progress → Awaiting Review     | Capture submission 1 and its current attachments. No reviewer is assigned.     |
| Awaiting Review → Under Review    | Require a distinct active reviewer and a claim time at or after submission.    |
| Under Review → Under Review       | Allow draft progress without changing the worker's submission.                 |
| Under Review → Revision Requested | Require a finalized revision request for this attempt. Keep both owners.       |
| Revision Requested → Under Review | Capture the next attempt. Keep the original reviewer.                          |
| Under Review → Completed          | Require approval of this attempt and use its finalization time for completion. |

The SQLite `snapshot_submission` trigger inserts the snapshot and attachment references, then advances the counter in the same statement. Do not insert another snapshot or increment the counter from Prisma. Read the new counter and attempt ID in the same transaction after updating the order. SQLite RETURNING may reflect values before AFTER triggers. The submission history trigger links the existing worker event by order and revision. Reviewer events supply the matching submission ID explicitly.

The migration preserves historical IDs and revisions. Each existing awaiting-review order gets attempt 1 with the original responses, worker, timestamp and template version. It links the original event by order, actor and revision. No worker action or evidence copy is required.

### PostgreSQL migration preparation

The [4C.4 migration](../../prisma/postgresql/migrations/20261227000400_submissions_and_reviews/migration.sql) captures each attempt after the work order changes state. It copies current evidence links before advancing the submission counter. Updating the counter alone cannot fire the submission trigger again. The application rereads the snapshot in the same transaction. Keep direct writes to submission tables restricted to the trigger owner.

Attachment and review writes lock the parent order while checking its current state. Review handover preserves the original contributor and records the current draft writer or final decision maker separately. Test competing submissions, evidence changes, decisions and cancellations on separate connections before deployment. The [rollback-only tests](../../prisma/postgresql/tests/submissions_and_reviews.sql) cover single-session behavior and require an isolated database. The [file recovery checks](../../src/lib/work-orders/evidence-recovery.test.ts) exercise both providers with temporary private storage. Verify the actual storage and backup procedures separately.

## Evidence and privacy

Each upload creates immutable file metadata and an automatic current attachment for its work order and field. The current mapping is unique per field. Submission mappings preserve immutable file IDs and allow unchanged bytes to serve multiple attempts. A referenced file cannot be deleted through the database. SQLite cannot protect against storage loss or external edits.

### Phase 1B — Current attachments and retention

Worker form retrieval, draft validation, submission verification and the private download route now select only evidence with a current mapping. The order evidence relation alone includes historical files. The download route checks the current mapping again after reading the bytes. A detached file ID returns HTTP 404 even for the original uploader. Administrators use the submission history view for historical downloads.

Replacement and removal check the worker, execution state, revision and expected file ID. The transaction detaches the exact current mapping and deletes metadata only when no current or submitted reference remains. An upload automatically becomes current through the database trigger on each provider. The revision, mapping changes and audit event commit together. After commit, cleanup checks for retained metadata before unlinking bytes. If cleanup fails, reconcile private storage against all evidence metadata, including historical files. Never use the current mappings alone as a deletion list.

Workers can change current evidence during In Progress and Revision Requested. Submitted links retain earlier files.

Keep reviewer reads scoped to the claimed submission. Never return working corrections, evidence identifiers or previews in the available pool. A reviewer waiting on corrections may only see finalized submitted material. Keep review drafts private. Keep answers and attachments out of general administrative work order details.

### Phase 1C — Worker submission snapshots and retries

The worker submission action reads back the expected attempt after the SQLite trigger runs. It checks the work order, next attempt number, submitting worker, template version and resulting revision before recording the submission ID in history. A missing snapshot or failed audit insert rolls back the transaction. Phase 1C uses the existing migration.

View Submission reads the assigned worker's current awaiting-review attempt in a single transaction. The [worker form query](../../src/lib/work-orders/submissions.ts) selects the immutable responses, submitted time, recorded template version and linked evidence metadata. It never substitutes working answers or the latest template if the snapshot is missing. The existing publication and response validators still run, including required fields and evidence constraints. The view excludes storage paths, hashes, uploader details and review data. In Progress continues to load the editable draft and current attachments.

An exact retry of the initial submission can confirm the original result while Awaiting Review or Under Review, even after a claim advances the work order revision. The request must use the submission revision or its immediate predecessor and match the validated answers. The result describes the original submission. Refresh the directory for the live status. A retry creates no event, changes no ownership and does not reverify historical bytes. Changed answers, other revisions and other workers cannot replay the submission.

Submitted forms resolve evidence through immutable submission links. Worker downloads require the current attachment. Reviewer and administrator access use the submission route with separate role checks.

### Phase 1D — Workload counts

The [workload predicates](../../src/lib/work-orders/workload.ts) count published orders by execution state. Scope each query to the relevant worker or reviewer. Count each order once regardless of its number of submissions. The last submission time remains available during corrections and cannot determine who needs to act.

| State                                 | Worker | Reviewer |
| ------------------------------------- | ------ | -------- |
| Draft or unassigned                   | 0      | 0        |
| Assigned, En Route or In Progress     | 1      | 0        |
| Awaiting Review                       | 0      | 0        |
| Under Review, including resubmissions | 0      | 1        |
| Revision Requested                    | 1      | 0        |
| Completed                             | 0      | 0        |

Worker claim warnings, administrator user search and user details share the worker predicate. WORKER_RECOMMENDED_ACTIVE_ORDERS defaults to 5 and accepts positive integers up to 2,147,483,646. Claiming above the recommendation requires acknowledgement. Returning work for correction or resubmitting it must never require a new claim or capacity acknowledgement.

Phase 1D adds the reviewer predicate. Tests exercise the future review transitions directly in an isolated database. No migration or UI change is required.

## Phase 2A — Reviewer directory queries

The [server-only queries](../../src/lib/work-orders/queries.ts) require a normal REVIEWER session on every call. The existing two-hour session limit, mandatory password change and database revocation checks apply. No role inherits reviewer access. The authenticated account supplies the reviewer ID. A reviewer cannot discover orders they previously submitted as a worker.

| Operation                                    | Scope                                                                                                     |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| listAvailableReviews, availableReviewDetails | Published, Awaiting Review, no reviewer                                                                   |
| listMyReviews, myReviewDetails               | Published, assigned to the caller, Under Review or Revision Requested                                     |
| reviewWorkload                               | All published Under Review orders assigned to the caller, independent of directory filters and pagination |

Lists, counts and details share the parameterized SQL predicate `reviewScope`. It excludes anyone who ever held a worker assignment on the order. A single submission must match the order ID, current attempt number and template version, and its submitter must differ from the reviewer. The submitter can differ from the current worker after reassignment.

Prisma field references cannot compare these columns across models in a relation filter. Correlated `EXISTS` checks apply eligibility before pagination without duplicating orders with multiple attempts. A new claim independently checks assignment history and the current snapshot inside the write transaction. Verify the same behavior on PostgreSQL before enabling it, including stale attempts, mismatched template versions and former workers.

A missing, stale or inaccessible detail returns null. Both directories expose only order metadata, the worker's display name, template name and version, submission time and attempt number, execution state and order revision. Details also include instructions, target asset, start time and reviewer claim time. Neither directory loads or searches submitted responses, attachment metadata, file bytes, template definitions, review remarks or drafts. The worker evidence route remains worker-only.

### Filters and limits

- Default order is highest priority first, then oldest submission, then order ID. Other sort keys are reference number, title, location, due date, submission time, worker name and template name. Use asc for oldest-first submission time. Geography and proximity are excluded.
- My Reviews accepts reviewStatus values all, UNDER_REVIEW (first attempt), RESUBMITTED (later actionable attempts) and REVISION_REQUESTED (Awaiting Worker Revision). Completed orders are excluded. Resubmitted is derived from the attempt number.
- Search accepts up to 120 trimmed characters without control characters. It matches general directory fields, target asset, worker name, template version, submission number, status label and submission time in the application time zone. As in worker discovery, text search filters eligible metadata in server memory before pagination. Large pools can increase memory use.
- Pages start at 1 and accept up to 1,000,000. Page sizes are 10, 25 or 50 with a default of 10. Requests beyond the result set return the last available page. Unknown fields and invalid filter values fail validation.

### Recommended review capacity

Set `REVIEWER_RECOMMENDED_ACTIVE_ORDERS` independently from the worker setting. An unset value defaults to 5. Use decimal integers from 1 through 2,147,483,646 without leading zeros. Empty or malformed settings fail validation. The recommendation is advisory. Workload and directory reads can occur at different times, so claims recheck ownership and workload in their own transaction. Resubmission must remain possible above the recommendation.

Phase 2A introduces no migration, public route, navigation, claim operation or workload warning. See the [isolated directory tests](../../src/lib/work-orders/review-queries.test.ts) for authorization, filtering and privacy coverage.

## Phase 2B — Reviewer directories

Reviewers can open **Available Reviews** at `/available-reviews` and **My Reviews** at `/my-reviews` from the protected sidebar. Select a work order title to open its details. Close the sheet or press Escape to return to the directory. If the order has left the current queue, closing the unavailable message refreshes the list.

- **Available Reviews** shows unclaimed submissions. **My Reviews** distinguishes **Under Review**, **Resubmitted** and **Awaiting Worker Revision**. Each row identifies the submission number and assigned worker. Submission timestamps use APP_TIME_ZONE. Due dates remain calendar dates.
- Use the priority filter on either page and the review status filter in My Reviews. Search waits 350 ms after typing and keeps the query out of the URL. Use the column headers or the sort selector and direction button. The selector also reaches columns hidden on smaller screens. Clear filters preserves the current ordering.
- Both pages show the total active review count and recommended workload. **Above recommendation** is advisory. The count includes actionable resubmissions and excludes orders waiting for workers. Each directory request reloads the count separately from the list, so concurrent activity can briefly produce differences. Use **Refresh** to check for new submissions or changes. There is no background polling.
- Available Reviews shows metadata and the claim action only. My Reviews opens with metadata and offers **View Submission** for the assigned reviewer. No additional migration or dependency is required.

The [directory rendering tests](../../src/app/%28protected%29/%28reviewer%29/reviewer-directory.test.ts) cover status labels, controls, empty states and metadata. A local headless Edge check used a disposable database and synthetic reviewer. Both pages fit 375 px and 1440 px viewports without page-level horizontal overflow. The check exercised search in Available Reviews, opening both details sheets, Escape and focus restoration. Physical mobile devices and screen readers remain unverified.

## Phase 2C — Claiming a review

Select **Claim** in Available Reviews or **Claim review** in the details sheet. Confirm to take responsibility for the order. Cancel leaves the order available. The success message links to **My Reviews**. Refresh the directory if another reviewer claimed the order or the request outcome is uncertain.

The server derives identity from the normal reviewer session and rechecks the account, role, session version and deadline in the transaction. The order must be published, awaiting review, assigned to another person as worker and still unclaimed at the displayed revision. The current submission must match the worker, template version and revision. Only the order UUID, expected revision and optional workload acknowledgement are accepted.

When the active count is at or above the recommendation, check the proposed count and select **Claim anyway** to proceed. The server recalculates the count and recommendation on confirmation. If either changes and a warning is still required, acknowledge the updated figures. Only the first crossing from the recommendation to one above it records WORKLOAD_THRESHOLD_EXCEEDED. Further claims above the recommendation still require confirmation.

A successful claim sets the reviewer and original claim timestamp, advances the revision once and enters Under Review. REVIEW_CLAIMED and any threshold event reference the submission and commit with ownership. A concurrent loser cannot take ownership. Repeating a claim as the assigned reviewer while Under Review returns the existing assignment without another write. Worker ownership, submitted responses and evidence remain unchanged. The worker retains **View Submission** in My Work.

**Operational limit.** Claims persist. The worker and reviewer remain assigned through every correction and after completion. Release and reassignment are unavailable.

### Claim verification

The [isolated tests](../../src/lib/work-orders/management.test.ts) exercise competing claims through two SQLite connections, duplicate requests, stale acknowledgement, session changes, assignment retention and rollback on audit failure. A local headless Edge run with synthetic data verified cancellation and table claiming, then a second claim through the details sheet at 375 px with a recommendation of one. The warning allowed confirmation and both assignments appeared in My Reviews. Physical mobile devices were not tested.

## Phase 3A — Viewing submitted work

In **My Reviews**, select an assigned work order and choose **View Submission**. The sheet shows the submission number and time, the recorded template name and version, answers and submitted evidence. Use **Preview** for images and **Download** for files. Close the sheet or press Escape to return to the directory. The worker and reviewer share the form renderer, including choice labels, checkbox values and unanswered fields. Worker data remains read-only when the separate draft controls are available.

The [submission query](../../src/lib/work-orders/queries.ts) authorizes the reviewer independently of the directory. The server checks the published order, assigned reviewer, current attempt number and active session. Only Under Review and Awaiting Worker Revision allow access. During corrections, the last submitted snapshot stays visible. Unsaved and saved worker corrections remain private until resubmission. The server validates the recorded definition and responses, including submitted file metadata. Invalid submissions cannot fall back to a working copy or a newer template.

The [read-only evidence route](../../src/app/api/work-orders/%5Bid%5D/submissions/%5Bnumber%5D/evidence/%5BfieldId%5D/route.ts) resolves the exact work order, attempt number, field and file through the immutable submission mapping. It checks assignment and session version before and after file verification. Missing or inaccessible links return 404, invalid sessions return 403 and storage or integrity errors return 503. Downloads use private, non-cacheable attachment responses. Upload, replacement and removal remain restricted to the worker route.

- Opening the form loads metadata only for attachments. Preview and download verify file size and SHA-256 on demand. The existing 10 MiB per-file ceiling and lower template limits apply. PDFs are download-only. HEIC preview depends on the browser. Treat downloads as untrusted.
- After resubmission, older attempt links stop working. Reopen the sheet for current data. Previously loaded answers, previews and downloaded copies cannot be remotely withdrawn. There is no automatic polling or historical browsing.
- No additional migration or dependency is required. Administrator access remains unchanged.

### Viewer verification

Isolated tests cover all six field types, role and ownership checks, stale attempt numbers, worker corrections, replacement evidence and corrupted bytes. A local headless Edge run used a disposable database and synthetic PNG. The reviewer claimed an order, opened View Submission, previewed the image and fetched the download successfully. The sheet fit 375 px and 1440 px viewports. PUT and DELETE returned 405 on the submission route and 403 on the worker route under the reviewer session. Physical devices, native download prompts and HEIC decoding were not verified.

## Phase 3B — Private review drafts

Red asterisks indicate requirements for final submission. A draft may remain undecided and omit remarks. Submission requires a decision. Requesting revision also requires an explanation in Overall remarks. Field comments are optional and cannot replace the revision reason. Switching to approval removes the remarks requirement and preserves existing text.

In **My Reviews**, open an assigned order and choose **View Submission**. While the order is Under Review, enter an optional comment for any field, including an attachment. Add overall remarks and choose **Undecided**, **Approve** or **Request revision** as a proposed decision. **Save Draft** stores the current entries together. Incomplete drafts are allowed, including a proposed revision without remarks. Reopen the submission to continue. A draft never sends feedback to the worker or changes the lifecycle, assignments or workload.

The editable review sheet expands to 64rem (1,024px at the default font size). With at least 768px of form content width, each submitted item and its comment share a row in equal columns. In narrower windows or at higher zoom, each comment appears below its item. Overall remarks and the proposed decision span the form. Details and read-only sheets keep their existing widths.

- Only the assigned reviewer can load and save the current attempt's draft. The previous submitted material remains read-only during worker corrections. No previous comments are carried forward automatically.
- Each save replaces the full draft. Removing a comment or leaving only whitespace clears it. Comments use stable field IDs. Limits are 2,000 UTF-16 code units per comment, 5,000 for remarks and 256 KiB of serialized UTF-8 JSON for all comments, remarks and the proposed decision together. Tabs and line breaks are allowed. Other control characters and unknown fields are rejected.
- The [draft service](../../src/lib/work-orders/review-drafts.ts) rechecks assignment, attempt ID, attempt number, revision, session and finalization. A changed save increments the work order revision and records REVIEW_DRAFT_SAVED in the same transaction. Administrators see the event without the feedback. Only the latest draft is retained. An identical retry at the current or immediately preceding revision returns the saved timestamp without another event.
- There is no autosave, offline storage or automatic merge. A failed save leaves edits visible. For a conflict, copy local changes before reopening and comparing against the saved version. Closing with unsaved changes asks for confirmation. The browser unload prompt is best effort. Session expiry, navigation or closing the browser can lose unsaved text.
- No new migration or dependency is required. Final approval and sending revision requests are outside this phase.

### Draft verification

Isolated tests cover all six field types, incomplete drafts, unauthorized access, invalid comments, stale attempts, concurrent saves, unchanged retries, audit rollback and privacy. A local headless Edge check with synthetic orders exercised text and photo comments, overall remarks, keyboard selection of Approve, Keep editing, Save Draft, Discard changes and reopening the saved draft. It also checked the submission layout at 375 px and 1440 px. Concurrent writes were exercised through the service tests. Two live browser tabs, physical devices and native unload prompts were not verified.

## Phase 4A — Final review decisions

The server-only [review service](../../src/lib/work-orders/review-drafts.ts) exposes `finalizeReview` to application code. The reviewer submission action invokes this service after confirmation. **Save Draft** remains private and never issues a decision. No new migration is required.

Only the assigned reviewer with an active session can decide the current Under Review attempt. Send the complete feedback with the order ID, submission ID, submission number and expected order revision. A prior draft is optional. The same field IDs, character limits and combined 256 KiB limit apply as for drafts. Blank comments are omitted. Approval allows empty remarks. Requesting revision requires overall remarks containing non-whitespace text, even when field comments exist.

The transaction finalizes the review first, advances the order revision once and records a submission-linked history event. A failure rolls back all three writes. Both owners, the submission snapshot and its evidence remain intact.

- **Approve** records REVIEW_APPROVED and completes the order at the exact finalization time. Both active queues exclude it.
- **Request revision** records REVISION_REQUESTED and returns the order to the worker's workload. It remains in My Reviews without counting toward active reviews.

An identical normalized retry returns the original finalization time only while the same attempt, resulting status and immediately following revision still match. Changed decisions, later edits and new attempts require a refresh. Finalized feedback cannot be overwritten. Audit entries contain no comment text.

Isolated tests in `review-queries.test.ts` exercise both paths, authorization, invalid feedback, stale and competing decisions, retries, evidence retention, workload changes and rollback on audit failure. Phase 4C also exercises the worker service across multiple cycles.

## Phase 4B — Worker revision drafts

In **My Work**, filter by **Revision Requested**, open the order and choose **Revise Work**. The assigned worker sees the latest finalized revision reason and any reviewer comments beneath the corresponding fields, including evidence. Comments use the original template field IDs. Editing or clearing an answer does not dismiss feedback. Private review drafts and earlier review attempts are excluded.

All fields are editable. **Save Draft** allows incomplete responses. The draft timestamp describes corrections since the current revision request. File changes are saved separately when confirmed, even if the response draft is discarded. The existing file restrictions, verification and stale revision checks still apply. Replacing or removing evidence changes the current attachment only. Submitted files remain linked to their original attempts.

The worker retains the order and its workload count. The reviewer retains ownership and sees the last submitted snapshot while corrections are in progress. Changed drafts record RESPONSES_SAVED. File operations record EVIDENCE_ADDED, EVIDENCE_REPLACED or EVIDENCE_REMOVED. These events use the existing order revision and actor. No migration is required.

## Phase 4C — Worker resubmission

In **My Work**, choose **Revise Work**, correct the form and confirm **Resubmit for Review**. The confirmation sends all current responses and already saved evidence. A separate draft save, changed answer or acknowledgment of each comment is optional. Resolve pending file selections first. Required fields and evidence are checked again, including file size and hash.

Only the assigned worker can resubmit from Revision Requested. The initial `submit` action cannot resubmit. The existing transaction increments the attempt number through the SQLite trigger, snapshots answers and current file references, and records RESUBMITTED_FOR_REVIEW against that new submission. An audit failure rolls back the transition. Earlier attempts, reviews and file links remain intact.

The order becomes read-only for the worker and returns directly to **My Reviews** as **Under Review** with the **Resubmitted** indicator. It leaves the worker's active count and reenters the assigned reviewer's count without a new claim or capacity check. Refresh an already open directory to see changes. Each attempt starts without reviewer comments.

An identical retry can confirm the current submitted snapshot using its revision or the immediately preceding revision. A different payload, superseded attempt or later revision request cannot overwrite that snapshot. Reopen My Work after an uncertain result. No new migration is required.

## Phase 4D — Confirming a decision

Open **My Reviews** and select **View Submission** on an actionable order. Choose a **Proposed decision**. **Save Draft** remains private and allows incomplete feedback. The primary button changes from **Submit Review** to the selected action. Check the order reference and submission number in the confirmation dialog. Cancel to keep editing.

- **Approve** finalizes the current feedback and completes the order. Overall remarks are optional. Completed orders disappear from My Work and My Reviews. Both owners remain recorded.
- **Request Revision** requires a nonblank reason in **Overall remarks**. The assigned worker sees the reason and current field comments. The review remains in My Reviews as **Awaiting Worker Revision** until resubmission.

Confirmation sends the current form, including unsaved edits. No prior draft save is required. The pending request disables further changes. Confirmed decisions cannot be edited or undone. After success the sheet closes and My Reviews reloads its current filters and workload. Other open sessions must refresh. If a request fails, preserve local edits and check the current order before retrying. A lost response does not imply that the transaction failed.

The existing review and audit tables support both decisions without another migration. The action refreshes affected worker, reviewer and administrative pages. Detailed historical browsing remains outside this phase.

## Phase 5A — Administrative submission history

In **Work Orders**, open an order and scroll to **History**. The details include the assigned reviewer, claim time and completion time when recorded. Submission and resubmission events offer **View Submission #** followed by the attempt number. Related events show their recorded submission number. Closing the submission returns to the history. An event without a submission link is left unnumbered. The application never guesses the attempt from the order's current state.

The [administrator query](../../src/lib/work-orders/queries.ts) loads one historical attempt on demand by order ID and submission number. The normal details payload excludes answers and feedback. Only an authenticated administrator can request the historical view. It shows the original template version, submitted answers, submitter and submission time. Names reflect current account display names. Dates use the application time zone.

Only a finalized review for that attempt supplies a decision, reviewer, decision time, overall remarks and field comments. Review draft events remain in history without draft contents. **No finalized review** covers both an untouched attempt and work in progress. Working corrections are never substituted for the recorded submission. Reopen to refresh. Missing or invalid snapshots are unavailable.

## Phase 5B — Historical evidence for administrators

Open **Work Orders**, select an order, then choose **View Submission** for the required attempt in **History**. Each file field shows its submitted attachment, including the filename, size and upload time. **Preview** loads an image on demand. JPEG, PNG and HEIC display depends on browser support. Use **Download** for PDFs, other supported files or images the browser cannot display. No upload, replacement or removal controls are available.

- A normal administrator session can read any recorded submission, including unclaimed, superseded and completed attempts. The server checks the order, attempt number, field and file ID against the submission link. A current worker attachment alone grants no historical access. An unchanged file may be linked to multiple attempts.
- The same GET route restricts reviewers to the current attempt on their assigned orders during review or worker correction. Workers continue to use the current attachment route. Draft responses, unsubmitted replacements, private review comments, storage paths and hashes are excluded from administrator history.
- The [download handler](../../src/app/api/work-orders/%5Bid%5D/submissions/%5Bnumber%5D/evidence/%5BfieldId%5D/route.ts) uses the existing private storage reader. It verifies size and SHA-256, rechecks the submission link and checks session validity before returning an attachment with private, no-store headers. A mismatched link returns 404. Storage or integrity failures return 503. Never substitute a current file for missing historical bytes.
- Previously downloaded copies cannot be revoked. Protect downloaded evidence and keep file URLs out of logs. Viewing and downloading do not change the order or create history events. Existing retention rules preserve submitted bytes after replacement and removal. No migration, file duplication or new dependency is required.

## Phase 5C — Integrated lifecycle verification

Two local production-build runs exercised the same order lifecycle in three independent headless Edge browser contexts. Each run used a fresh disposable SQLite database with all ten migrations, private temporary evidence storage, synthetic accounts, one published template and eleven unassigned orders for pagination. The administrator created and published the order under test through the UI. No live records or files were used.

| Run | Worker viewport | Reviewer and administrator viewports |
| --- | --------------- | ------------------------------------ |
| 1   | 375 × 870       | 1440 × 870                           |
| 2   | 1440 × 870      | 375 × 870                            |

### Repeating the check

1. Sign in sequentially and keep all three sessions open. Use **Work Orders** to create and publish an order with required text and image fields. In **Available Work**, go to page two, search by title and check that the filtered results return to page one. Claim and start the order.
2. Edit the reading, close the sheet and choose **Keep editing**. Attach a PNG, save a draft and submit. Verify the worker count falls from one to zero. The order enters Awaiting Review without a reviewer. The submitted reading must stay out of the review pool.
3. Claim the review and check that **My Reviews** shows one active review. Save a proposed revision with a field comment and no reason. Reopen it and verify the private comment persists. Check that the worker and administrator cannot see that comment and the administrator sees **No finalized review**. Verify that submitting without a reason fails.
4. Enter a reason and request revision. Check one active worker order and zero active reviews. The reviewer retains the order under **Awaiting Worker Revision**. In **My Work**, compare the Assigned and Revision Requested filters. Reopen the correction, verify the reason and field comment, change the reading, replace the image, save, close and reopen. Verify both the edit and comment persist.
5. Resubmit. Verify the original pair remains assigned, the order bypasses **Available Reviews**, and the counts return to zero worker orders and one review. Compare the Under Review and Resubmitted filters. The new review starts without the previous comments. Request a second revision. Clear the Resubmitted filter to see the returned order. Repeat correction and resubmission with a new reading and unchanged image.
6. Approve submission 3. Check both active queues after refreshing. In administrator history, open all three attempts and compare readings, comments, reasons and approval. Preview and fetch each linked image. Compare the submission and decision timestamps and actors against the linked history events.

### Results and limits

Both runs completed with three snapshots, two revision requests, one approval and 17 history events for this sequence. The first image remained accessible after replacement. Attempts 2 and 3 referenced the same replacement file. The test used two distinct uploads of the same small PNG and compared their file IDs. The second run additionally checked the status filters and worker-side review draft privacy.

These were one-time browser checks with emulated viewport sizes. They do not cover physical devices, native file pickers, accessibility testing or simultaneous conflicting writes. The [authentication capacity limit](../security/authentication.md) allows two concurrent credential checks per process. One of three simultaneous sign-ins returned temporary unavailability during setup. Sequential sign-ins succeeded.

The independent SQLite writer case intermittently returned sequence 1 instead of 10 during full checks. Phase 5D investigated this failure. Migration rehearsal against pre-existing data and final acceptance remain in Phase 5E.

## Phase 5D — Security, concurrency and integrity verification

Use disposable data and independent sessions. The checks below exercise the existing authorization and transaction rules without changing application permissions, timeouts or business rules.

### Automated checks

- [Order management](../../src/lib/work-orders/management.test.ts) uses separate Prisma connections to one temporary SQLite database. A draft save racing finalization can commit only one change at the original revision. If the draft wins, the reviewer must refresh before finalizing. Duplicate worker resubmissions produce one new attempt and one resubmission event. A simulated deadline expiry before commit rolls back finalization and history together. Deactivating and reactivating a reviewer does not restore access to the old session.
- [Review checks](../../src/lib/work-orders/review-queries.test.ts) cover stale and conflicting decisions, exact retries, submission identity, private feedback, history rollback and repeated cycles. [Persistence checks](../../src/lib/work-orders/review-persistence.test.ts) cover snapshot and finalized review immutability.
- [Evidence checks](../../src/app/api/work-orders/%5Bid%5D/evidence/%5BfieldId%5D/route.test.ts) cover retained links, unauthorized reads and writes, and unavailable or corrupted files. A missing file is simulated by switching between isolated storage roots. Restore the correct storage before retrying. A 503 does not imply that the submission link was removed.

The [reference allocation test](../../src/lib/work-orders/reference.test.ts) reproduced the intermittent failure in the independent writer's COMMIT with SQLite error 5 (database locked). Its uncommitted counter was lost when that worker exited. The test connection now waits up to two seconds for a lock and the test requires a clean exit as well as the original expected reference. Four consecutive full-suite runs passed after the change. Production reference allocation is unchanged.

### Browser checks and limits

A one-time headless Edge run used a loopback production build with five separate browser contexts. Two reviewers raced to claim one order. Exactly one claim event was recorded. Direct submission downloads were denied before claim and to the losing reviewer. The winning reviewer could read evidence but could not replace or delete it through either route. Administrator access remained available.

Two sessions for the winning reviewer raced different draft saves, then reopened the saved version and raced approval against revision. The database recorded one draft event and one final event matching the resulting state. Deactivating the account in the isolated database invalidated both sessions on subsequent evidence requests. Previously displayed or downloaded content cannot be withdrawn.

An earlier automated run stalled during direct navigation away from unsaved changes. The completed run used **Close** and **Discard changes** for the losing edits. Phase 5E verified cancellation of a native reload in Edge. These checks sample concurrent requests on one local server. They do not establish behavior under sustained load or every possible scheduling order.

## Validation and maintenance

- Each submission retains a JSON response object up to 512 KiB and references the recorded immutable template version. Continue server validation against that version, including field types, required responses and evidence.
- One review per submission. A null finalization timestamp denotes a draft. A draft may omit the decision, remarks and comments. Finalization requires APPROVE or REQUEST_REVISION. A revision requires a nonblank reason. Finalized reviews cannot be edited, replaced or deleted.
- SQLite limits individual field comments to 2,000 characters, remarks to 5,000 characters and the serialized field comment object to 256 KiB. Keys must match recorded field IDs, including evidence fields. The 256 KiB database limit covers comments alone. Draft saves and final decisions enforce the combined payload limit. SQLite character counts and JavaScript UTF-16 lengths can differ.
- Perform authorization, session revocation checks, expected revision and current submission checks at every write. Save or finalize the review, update the order and record history in one transaction. Database constraints alone cannot verify a session, produce every audit event or require all these operations to be issued together.
- Follow the existing white and blue directory and sheet conventions for Available Reviews and My Reviews. Reuse worker discovery controls without proximity. Display Resubmitted from the attempt number when under review.

## Migration and recovery

Pause writes and verify stored responses against recorded templates and file sizes and hashes against private storage. Rehearse the migration on a disposable copy. The SQL rebuilds WorkOrder, WorkOrderHistory and WorkOrderEvidence inside a transaction using temporary copies. Allow space for temporary tables, the journal and backups. Keep manually authored triggers and checks when preparing future migrations. Prisma schema comparison alone does not cover these protections.

Back up SQLite and private evidence together. After deployment compare original columns, check the linked attempts, inspect triggers including User_revoke_sessions, run SQLite integrity_check and foreign_key_check, and confirm Prisma migration status and schema comparison. Keep backups private and outside version control.

The local Phase 1A backups are `prisma/dev.db.before-review-foundation` and the sibling of the private evidence directory with suffix `.before-review-foundation`. The latter contains the storage marker and referenced files. For recovery, pause writes, preserve any newer data, reconcile subsequent changes and restore the corresponding database, evidence and application version together with separate approval. Restoring an old snapshot can lose later work.

See [migration and lifecycle tests](../../src/lib/work-orders/review-persistence.test.ts) and [worker submission tests](../../src/lib/work-orders/management.test.ts).
