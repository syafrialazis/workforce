# Work order execution

The [completed report](completed-work-order-pdf.md) preserves originals linked to the approved submission, including evidence retained across worker assignments.

The [review persistence foundation](review-foundation.md) supersedes the original database and evidence relationship descriptions below. After a reviewer claims a submission, My Work shows **Under Review**. The assigned worker can still use **View Submission** to see the recorded answers and current evidence. Editing is disabled.

## Phase 3 through Increment 6D

The [schema](../../prisma/schema.prisma) and [migration](../../prisma/migrations/20261219000100_work_order_execution/migration.sql) establish persistence. Increments 2 through 5 add retrieval, validation, execution transitions, manual draft saves, evidence handling and submission without further migrations. Increment 6 adds the worker interface to My Work using the same schema. Do not advance production orders with manual SQL.

## Working from My Work

Open an assigned order to review instructions, priority, location, due date and template version. **Mark En Route** is optional. **Start Work** records the start immediately and opens the finalized form. If loading fails after starting, refresh My Work and choose **Continue Work**. No additional start time is recorded.

- **Save Draft** persists the current responses, including incomplete forms. Required fields are marked with an asterisk. Field errors appear next to the affected answers. The footer shows unsaved edits or the last saved draft time in the application timezone.
- **Select file** and **Replace file** upload valid selections immediately. **Take photo** waits for **Use photo**. Resolve pending selections before submission. Closing without saving responses does not undo saved file changes.
- **Submit for Review** asks for confirmation and includes current answers even without a prior draft. **View Submission** displays read-only answers and download links. A revision request reopens all fields for the assigned worker. Choose **Revise Work**, then **Resubmit for Review** to return the corrections to the same reviewer. Approval removes the order from active queues.

Failed writes keep local input while the sheet remains open. If the revision changed or a request outcome is uncertain, compare against the current order in another tab before closing. The sheet warns on discard and requests a browser unload warning. Browser navigation, session expiry, tab termination and mobile app shutdown can still lose local changes. There is no offline queue, automatic save or merge.

### Finding work

**Available Work** and **My Work** show your active work orders and recommended workload below the page description. The count covers all your actionable assignments, including orders returned for revision. It excludes work awaiting review, under review or completed. Search, filters, distance and pagination do not affect this count.

The recommendation uses `WORKER_RECOMMENDED_ACTIVE_ORDERS` and defaults to 5. **Above recommendation** appears only when the count exceeds that value. Claiming additional orders remains possible after acknowledgement. The count refreshes with the directory, including after a claim or submission. Use **Refresh** for changes made elsewhere. The count and list are separate reads and may briefly differ during concurrent updates.

Available Work and My Work share a selector and direction button for title, location, reference, priority and due date. Available Work adds publication date and optional nearest-first ordering. My Work adds claim date and execution status in lifecycle order from Assigned through En Route and In Progress to Awaiting Review, Under Review and Revision Requested.

Search matches displayed priorities, locations, titles, references and due dates along with existing target asset and template name matches. My Work also matches the claim timestamp and execution status. Available Work matches rounded distances only when proximity is enabled. Search does not acquire a position or expose assignee names.

The [worker directory](../../src/lib/work-orders/queries.ts) uses Prisma for pages ordered by reference, due date, publication date or claim date when search and proximity are off. The count, page, pinned template versions and any pending worker requests share one read transaction. Only the page's orders contribute IDs to the related queries.

Search, proximity, case-insensitive text ordering and custom priority or execution ranks use the shared SQL directory. Both paths require published, incomplete, uncancelled orders. Available Work requires a vacancy and excludes anyone who previously reviewed the order, including closed reviewer assignments. My Work requires the current worker's assignment.

## Worker operations

The [worker Server Action](../../src/app/%28protected%29/%28worker%29/actions.ts) delegates to [executeWorkOrder](../../src/lib/work-orders/mutations.ts). Send the order UUID as `id`, its expected integer `revision` from 0 through 2,147,483,646 and one action. `saveDraft`, `submit` and `resubmit` require `responses`. The server derives identity, timestamps and state.

| Operation           | Action      | Allowed starting state            | Effect                                                              |
| ------------------- | ----------- | --------------------------------- | ------------------------------------------------------------------- |
| Mark en route       | `enRoute`   | Assigned                          | Optional departure with an EN_ROUTE event                           |
| Start work          | `start`     | Assigned or en route              | Records WORK_STARTED and enters IN_PROGRESS                         |
| Save draft          | `saveDraft` | In progress or revision requested | Saves the complete response object and records RESPONSES_SAVED      |
| Submit for Review   | `submit`    | In progress                       | Saves final answers and records SUBMITTED_FOR_REVIEW                |
| Resubmit for Review | `resubmit`  | Revision requested                | Returns to the assigned reviewer and records RESUBMITTED_FOR_REVIEW |
| Continue work       | Read only   | In progress                       | Reloads the saved form without a new timestamp or history entry     |

Every change requires the authenticated assignee, a published order and the current revision. The transaction rechecks account state, role, credentials, session version and deadline. The conditional write checks assignment, publication, execution state and revision again. The history event and order change commit together. The service retries recognized SQLite contention or Prisma write conflicts at most twice. It rolls back if recording history fails or the session expires before commit.

Send the full set of non-file answers on each manual save. Omitted answers are cleared. An empty object is a valid first draft. Saving does not modify evidence, change publication status or reduce active workload. Only the latest saved response is retained. Events contain no answer text. No autosave or offline recovery is available.

Use the returned revision for the next change. Repeating a departure or start while still in its resulting state, or saving identical answers, returns existing timestamps without another write. A retry can use the immediately preceding revision only for these unchanged outcomes. Older revisions, future revisions and conflicting changes require a fresh read. Preserve local input for comparison and never automatically retry changed answers against a newer revision. Awaiting-review work rejects departure, start and draft changes.

## Submission for review

Red asterisks identify responses and evidence required by the assigned template for submission or resubmission. Workers can save incomplete drafts. Submitted responses and evidence are read-only and omit these markers. Administrator previews retain the template indicators.

Send all final non-file responses in one request. A separate draft save is optional. Omitted optional answers are cleared. The server validates the complete response against the recorded template version, including required answers and evidence. Clients cannot supply file references. Finish any pending evidence changes first and use the resulting revision.

The server reads each saved file in sequence and verifies its size and SHA-256 before opening the write transaction. Missing, unreadable or changed files block submission, including optional attachments. Verification time depends on total attachment size and storage speed. Inside the transaction the server checks the revision and exact set of immutable evidence IDs again. SQLite cannot lock external bytes against direct filesystem changes between verification and commit.

Final responses, submittedAt, AWAITING_REVIEW, the new revision and one audit event commit together. The last draft timestamp is preserved. A competing save or evidence change requires reloading the latest version. A retry with identical validated responses and the current or immediately previous revision returns the original submission without another event or file check.

My Work keeps the assignment and displays **Awaiting Review** and the submission date in details. Submission ends this round of work. It does not approve or close the order. Claim advisories and administrator workload counts follow the [actionable lifecycle states](review-foundation.md#phase-1d--workload-counts). A returned order counts again even though it retains the last submission timestamp.

## Execution retrieval

[myWorkExecution](../../src/lib/work-orders/queries.ts) checks the worker session before validating the order UUID. The published order must belong to that worker. In Progress and Revision Requested load editable working data. Awaiting Review and Under Review load the latest immutable submission. Missing and inaccessible orders both return null. Unstarted and en route assignments continue to use summary details.

The read transaction retrieves the revision, answers, evidence metadata and recorded template version together. The stored definition must pass the [publication schema](../../src/lib/templates/validation.ts) even when the source is inactive. Invalid definitions and invalid saved answers fail explicitly. Never substitute the latest version or silently reset saved data. An unsaved response starts as an empty object. Ordinary details do not include answers or the definition.

## Response contract

[validateResponses](../../src/lib/work-orders/responses.ts) accepts a validated finalized definition, an untrusted answer object, evidence metadata from the same authorized order and the server-selected mode. Use draft validation for working answers, including revision drafts. Validate every submitted snapshot and every submission or resubmission in submission mode. Writes repeat validation inside the authorized transaction. Return field errors by UUID and show record-level errors separately.

- Use a plain JSON object keyed by the exact non-file field UUIDs. Omit unanswered fields. Reject unknown keys, null answers, nested objects, arrays, file identifiers and template overrides.
- Drafts may omit required fields. Every supplied value must match its type and limits. Submission requires nonblank required text, checked required checkboxes, valid required choices and required evidence.
- Preserve text as entered. Single-line text rejects control characters. Multiline text allows tabs and line breaks. Text limits use JavaScript UTF-16 code units. The total limit counts UTF-8 bytes after JSON serialization, including keys and escapes.
- Radio and select values must be option UUIDs belonging to the specific field. Omit an unset choice instead of sending an empty string. Checkboxes accept booleans only.
- Evidence is separate. Check one record per file field, allowed MIME type and positive byte count within the finalized limit, including optional files. Only display metadata is returned. These checks cannot establish that stored bytes are present, intact or safe. Uploads check file structure and downloads verify the stored hash. Submission verifies all attached files.

## Lifecycle

Publication stays separate from execution. Existing assignments start with a null execution status. The review migration backfills the first snapshot for previously submitted orders.

| Execution status   | Meaning                                               | Milestone                       |
| ------------------ | ----------------------------------------------------- | ------------------------------- |
| Null               | Unstarted, displayed as Assigned when claimed         | Existing claim time             |
| EN_ROUTE           | Optional travel                                       | enRouteAt                       |
| IN_PROGRESS        | Start directly or after departure                     | startedAt                       |
| AWAITING_REVIEW    | Submit for review ends this round of worker execution | submittedAt                     |
| UNDER_REVIEW       | Assigned reviewer is reviewing a submission           | reviewerClaimedAt (first claim) |
| REVISION_REQUESTED | Assigned worker can correct and resubmit              | Finalized review time           |
| COMPLETED          | Approved and removed from active queues               | completedAt                     |

Record server timestamps only. There is no separate End work action, physical completion time, timekeeping calculation or execution location record. Discovery location remains transient. Submission does not imply acceptance or closure.

The database locks submitted snapshots and evidence metadata. See [worker resubmission](review-foundation.md#phase-4c--worker-resubmission) for subsequent attempts.

Use the recorded immutable template version even after the source changes. A published order must return to draft before changing versions. Claimed orders cannot be unpublished. Use the shared work order revision, assignment, state and session checks on every future write. Record history and update the order in one transaction. Evidence events require a field ID. History contains no answer or file payloads.

## Limits

| Item                 | Limit and enforcement                                                                                                                                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Finalized definition | Existing publication validation permits 1–100 fields, up to 50 options per choice and 256 KiB per definition.                                                                                                                            |
| Responses            | SQLite accepts a JSON object up to 512 KiB serialized. Store non-file answers by finalized field UUID. Save incomplete answers during execution or requested revisions with draftSavedAt.                                                |
| Response validation  | 500 UTF-16 code units for single-line text and 5,000 for multiline text. Required checkboxes must be checked at submission. Choice IDs must belong to the recorded field.                                                                |
| Evidence             | One current file per work order and field. SQLite limits metadata to JPEG, PNG, PDF or HEIC and 1 byte through 10 MiB. Existing template defaults are JPEG, PNG and PDF with a 5 MiB limit. The finalized field may be more restrictive. |
| Capacity             | No aggregate file quota. A template with 100 maximum-size file fields could require 1,000 MiB per order before backups.                                                                                                                  |

## Private evidence storage

Keep DATABASE_URL on local persistent storage. Evidence bytes live outside SQLite. Configure EVIDENCE_ROOT in the server environment with an absolute private directory outside the application. Examples for Windows and Linux follow. Choose one.

```dotenv
EVIDENCE_ROOT="D:/WFM/evidence"
# EVIDENCE_ROOT="//nas/share/wfm-evidence"
# EVIDENCE_ROOT="/mnt/wfm-evidence"
```

Provision a dedicated directory outside every web root. Limit access to the service identity and trusted operators. On Windows, verify both the share and NTFS permissions. On Linux, limit owner access to the service account. Never put share credentials in this setting. Restart the application after changing the path.

Create an empty regular file named `.wfm-evidence` in the provisioned directory. For a NAS, verify the mount first and create the marker **only on the share**. Leave the underlying mount point empty. The marker guards against accidental fallback but cannot authenticate a particular volume. Verify mount identity operationally. An absent setting, missing marker, unavailable directory or redirected root prevents evidence storage. The application never creates the directory automatically.

### Operations and limits

The [evidence route](../../src/app/api/work-orders/%5Bid%5D/evidence/%5BfieldId%5D/route.ts) accepts one raw binary file per PUT at `/api/work-orders/{id}/evidence/{fieldId}`. PUT and DELETE require the exact configured NEXTAUTH_URL origin, a normal worker session, ownership, IN_PROGRESS or REVISION_REQUESTED, and the current X-Work-Order-Revision. For replacement or deletion, also send X-Evidence-Id with the current file UUID. PUT requires a percent-encoded X-File-Name and a matching file extension. Send the browser MIME type when available. The name is trimmed and limited to 200 UTF-16 code units. Paths, control characters and reserved filename punctuation are rejected.

### Automatic uploads and recovery (Increment 6D)

The [file picker](../../src/components/templates/file-field.tsx) validates each selection locally before sending it to the server. Template previews never upload. In My Work, selecting a valid file starts the upload immediately, including when replacing a saved file. Cancelling the picker or choosing an invalid file preserves the prior selection. **Remove saved file** requires confirmation.

**Allow camera capture** is optional and off by default. On supported devices, **Take photo** opens a dedicated picker. Review the local image and choose **Use photo**, **Retake photo** or **Discard**. Only confirmation starts the transfer. If the ordinary file picker offers a camera, the browser cannot reliably distinguish a new photograph from a gallery selection. That path uploads immediately.

Each field indicates its own activity. The spinner is indeterminate because the current fetch request provides no upload percentage. One file change runs at a time per open work order. Evidence, draft and submission writes share a revision. Other answers remain editable during an upload. Draft saving, submission and sheet closure wait for the request to finish. A successful upload changes evidence and revision without saving responses or advancing execution.

After a confirmed failure, retry the retained file, choose another file or discard the selection. Unconfirmed photographs and failed selections stay in browser memory only and are lost when the form closes or reloads. A failed replacement before commit leaves the previous file intact. A lost response can also mean the change committed.

After a network failure, conflict or server error, the form checks the authorized order again. If the revision is unchanged, retry is available. If the check fails, use **Check evidence** when connected. If the order changed, review the latest files and copy unsaved answers before reopening. The form blocks writes and keeps local answers visible. It cannot safely attribute a competing revision to this upload or merge another session's answers. No automatic retries run.

**Preview** fetches a saved image on demand through the protected download route. Temporary image URLs are released on closing the preview, switching files or leaving the form. Use **Download** for PDFs and unsupported images. Read-only submissions have no upload or removal controls.

The worker download route permits only the assigned uploader to retrieve the current attachment on a started, published order, using GET with the file UUID in the `file` query parameter. A saved link can still work after completion while these checks pass. The server verifies size and SHA-256 before returning a private, non-cacheable attachment. Keep request bodies, filenames and evidence identifiers out of access logs and analytics. Do not expose storage through static hosting.

The [format checks](../../src/lib/work-orders/evidence-format.ts) inspect JPEG frames and scans, PNG chunk lengths and checksums, PDF header and cross-reference structure, and HEIC brands and container metadata. They do not fully decode files, remove active content, strip photograph metadata or scan for malware. Unusual valid encodings may be rejected. Treat downloaded files as untrusted. Verify HEIC support on target devices. Use endpoint scanning and operational controls appropriate for the deployment. See the [OWASP File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).

Set reverse proxy body limits and concurrency controls for the deployment. Individual uploads are bounded by the finalized field limit up to 10 MiB. Reads, writes and verification use memory proportional to the file limit. There is no aggregate quota or background scanning service.

### Recovery and backups

- The server creates a fresh UUID file exclusively, flushes and verifies it before committing metadata, revision and the history event together. Replacement retains the previous file until commit. Failures attempt cleanup after checking the database reference. Filesystem writes and database transactions commit separately on both providers.
- After an uncertain upload result, PostgreSQL cleanup locks the parent work order before checking the new file ID in a separate query. This waits for an outstanding commit or rollback. If the lock or lookup fails, cleanup leaves the file in place and logs a generic warning. Reload the order before retrying.
- Keep the database and private evidence directory together as one recovery set. Pause all writers and allow in-flight uploads to finish before taking backups. Rehearse recovery in an isolated location with the marker and restricted permissions. Check both current and historical submissions against all retained metadata. A file can still belong to an earlier submission after a worker removes it from a correction.
- The [recovery test](../../src/lib/work-orders/evidence-recovery.test.ts) restores synthetic bytes into a second private directory against the same disposable database. A full database restore and storage-specific failure testing remain deployment checks.
- If a process stops mid-write or cleanup logs a warning, pause writes and take a backup. Compare UUID filenames to WorkOrderEvidence.id. Check referenced files against sizeBytes and sha256. Recover missing or damaged files from backup. Quarantine unreferenced files for operator review before any approved deletion. Never remove the marker or edit database references to hide a mismatch. No automated sweep runs.
- Submission rechecks saved files. Database locks cannot prevent direct edits on a NAS. Limit filesystem access and protect backups.
- Back up SQLite and the evidence directory together with writes paused. Restore and verify referenced files and hashes together. Changing the root does not transfer existing evidence. Copy and verify the collection before switching paths.

## Migration and verification

Follow the [database deployment procedure](work-orders.md#applying-the-migration). The migration rebuilds history to expand its event constraint and restores its indexes and reference protection. Rehearse on a consistent backup, compare existing columns and triggers, and run SQLite integrity and foreign key checks. Recovery requires restoring the pre-migration database with writes stopped and reconciling any later activity.

Run `npm.cmd run check` and `npm.cmd run build`. Route tests use isolated databases and private temporary directories. They do not verify live NAS failover, real camera capture or malware protection.

### Increment 6A verification

On Node 26.15.0, `npm.cmd run check` passed schema validation, type checking, lint, formatting and 312 tests across 38 files. The Next.js 16.5.1 production build passed. The [migration test](../../src/lib/work-orders/persistence.test.ts) applied the execution migration to an in-memory database with existing workload history and verified history preservation and foreign keys.

Prisma reported all nine migrations applied locally. The recorded checksums matched the migration files. SQLite returned `ok` for `quick_check` and no foreign key violations. The execution, evidence and session revocation triggers were present. No local migration was pending. The configured evidence directory and marker were present. Live storage writes and recovery were not tested.

### Increment 6B

Use **All statuses** in My Work to filter by **Assigned**, **En Route**, **In Progress**, **Awaiting Review**, **Under Review** or **Revision Requested**. Assigned means the worker has claimed the order and has yet to record departure or start work. The server applies the filter to the current worker's published assignments before counting and paginating. Clear filters resets the selection. An order can leave the filtered list when its status changes.

Administrative work order details show **Execution status** alongside the assignee and claim time. Departure, start, last draft save and submission appear only when recorded, in the application time zone. Publication status remains separate. The general details query excludes response values and evidence files. Administrators can open a specific submission through [History](review-foundation.md#phase-5a--administrative-submission-history) to inspect the recorded answers, evidence and finalized feedback. Existing history still identifies events and actors.

The implementation reuses the directory filter and sheet detail components described in the [UI conventions](ui-conventions.md). No schema or dependency changes were needed. All nine migrations were current. The production build and all 314 tests passed, including checks for worker isolation, invalid filters, milestone visibility, response privacy and one new threshold event after submission and another claim.

A local headless Edge run used synthetic accounts, a separate SQLite database and temporary evidence storage. It covered claiming, filtering by Assigned, marking departure, starting, saving and reopening a draft, uploading and replacing a PNG, fetching its bytes, removing it, saving another file, submitting, filtering by Awaiting Review and reopening the submission. The administrator then viewed the status and recorded milestones. This was a one-time browser check.

### Increment 6D verification

The production build and all 314 automated tests passed. Rendering checks cover the local picker, saved image and PDF actions and read-only controls. Route tests check that file writes leave responses, execution status and draft timestamps unchanged.

A separate headless Edge run used a disposable SQLite database, temporary storage, two file fields and synthetic PNGs. It checked invalid selections, camera confirmation, retaking and discarding without requests, authenticated image preview, automatic upload, retry after a simulated network failure, removal and submission. A delayed transfer blocked other writes while allowing text edits. The fields fit a 375 px viewport without horizontal overflow.

The browser also simulated losing a replacement response after the server committed. The form showed the new file, retained local text and blocked writes. Closing through the discard dialog and reopening restored the last saved text and the replacement file. The submitted order retained the file with editing disabled.

### Remaining limits

- Execution opens in a sheet at `/my-work`. There is no direct link to an individual form. Reloading closes the sheet and can lose unsaved input.
- Physical camera capture, native download prompts and broader device testing remain unverified. Later [review acceptance checks](review-acceptance.md) covered competing sessions and canceling native Edge reloads with unsaved edits.
- Optional location capture at departure or start remains outside the implemented workflow.
