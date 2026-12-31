# Work order cancellation

## Administrator guide

Open **Work Orders**, select **View details**, then **Cancel work order**. Review the reference, current assignees and pending request count. Enter a reason of 1 to 2,000 characters after trimming and confirm. **Keep work order** dismisses the dialog without making changes.

Cancellation permanently stops work and review. Use release or reassignment when someone else should continue the work. Use unpublication for eligible orders that should return to draft. Neither never-published nor previously unpublished drafts can be cancelled. Only never-published drafts can be deleted. Completed and cancelled orders cannot be cancelled or reopened.

All other published orders are eligible, including unclaimed, assigned, en route, in progress, awaiting review, under review, revision requested and previously released orders. A vacancy in either role is allowed.

Find historical orders with **All statuses** or **Cancelled**. The Published and execution filters exclude cancellations. The details sheet shows the last execution context, final assignees where applicable, closed assignment periods, cancellation actor, time and reason. The existing submission history remains available to administrators.

The administrator directory and both Excel exports match status text against the displayed **Cancelled** badge. The stored publication status remains **Published** for historical reporting. A search for “Published” can still match another field, such as the title.

## Responsibilities and privacy

- Open worker and reviewer periods end at cancellation. Historical owner identifiers stay on the order. Closed periods confer no operational access or active workload.
- Pending release and reassignment requests for both roles become **Invalidated**. Requesters see ?Work order cancelled.? in their request history. The full administrative reason stays in administrator history. Avoid credentials or unnecessary personal information in reasons.
- Saved responses, review drafts, execution timestamps, exact template version, submission snapshots, evidence links and bytes retain their original attribution. No file is removed by cancellation. Historical submitted evidence remains accessible under the existing administrator rules. No new permission grants access to unsubmitted draft files or responses.
- Unsaved browser changes are outside the retained record. The system cannot recall downloaded files or recover overwritten draft versions. There are no live notifications. Open screens can remain stale until the next read or action.

## Consistency and retries

The server verifies administrator authorization, session lifetime, explicit confirmation, reason, order revision and the pending request IDs. Requests can change without moving the revision. If the order or requests change, reopen details and review the new situation before confirming again. After an uncertain network outcome, inspect history before retrying. Repeating the original cancellation with the same actor, prior revision and normalized reason acknowledges success without creating another event.

The existing writeOrder transaction reserves the SQLite writer. The conditional update increments the revision, records cancelledAt and retains publication and execution fields. SQLite closes open assignments. The application invalidates requests and appends the CANCELLED event with previous states, assignment identities and affected request IDs in that transaction. Failure rolls back the entire operation. Use the application operation for cancellation. A manual SQL update cannot perform the full authorization, request and audit workflow.

An upload that committed first remains attached. An upload that loses the revision or cancellation race cannot attach. Existing cleanup handles unused staged files. Filesystem writes and SQLite commits are separate, so a process crash can still leave staged bytes requiring reconciliation. Existing download checks run before and after private file verification.

### PostgreSQL migration preparation

The [4C.4 migration](../../prisma/postgresql/migrations/20261227000400_submissions_and_reviews/migration.sql) permits cancellation to change only the cancellation time, revision and update attribution. It closes open worker and reviewer periods. The application still invalidates pending requests and records the audit event in the same transaction. Published amendments require an active administrator and a single revision increment. After assignment history exists, the execution guard limits changes to priority and due date. Live verification is pending.

## Maintenance and recovery

The [SQLite migration](../../prisma/migrations/20261221000200_cancellation/migration.sql) rebuilds dependent work order tables to extend manual CHECK constraints. Preserve custom triggers, partial unique indexes and the User_revoke_sessions trigger in future migrations. Operational queries must check that cancelledAt is null, even if status is PUBLISHED and completedAt is null. Display cancellation ahead of the retained execution status. Use open periods for current responsibilities. Future PostgreSQL support needs equivalent transaction serialization and integrity rules.

Before deployment stop competing writers and take a verified private SQLite backup with matching evidence storage. Keep databases, backups and evidence out of source control and external services. Allow space for table copies. Verify migration status, original column values, row counts, triggers, indexes, integrity_check and foreign_key_check. The migration does not move files. If recovery becomes necessary, preserve the current database and evidence first. Restoring the earlier database requires the matching application version and can discard later updates. Obtain explicit approval before restoring. Never reset the database as a repair.

The integration suites cover migration of populated records, both assignment roles, conflicts with claims, requests, saves, uploads, submissions and decisions, rollback on audit failure and historical access. Run npm run check and npm run build after changes.

This increment does not add account deactivation safeguards or published amendments.
