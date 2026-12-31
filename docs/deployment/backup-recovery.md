# Backup, restore and rollback

Agree on acceptable data loss and downtime, retention, responsible operators and a restore schedule. Include the database and private evidence in one recovery set. Record release ID, provider, migration status, timestamp, file counts and integrity checksums. Protect the manifest. Store secrets and recovery keys separately under access control.

## Create a consistent set

1. Schedule a maintenance window. Drain requests, stop the application and all other writers, and keep them stopped until both components are captured. Verify the selected database and matching evidence root.
2. For PostgreSQL 17 use [pg_dump](https://www.postgresql.org/docs/17/backup-dump.html) in custom format with a backup identity able to read all required objects and rows. Check completion and archive contents. Preserve the role, ownership and grants provisioning plan separately.
3. For SQLite use a [SQLite backup operation](https://www.sqlite.org/backup.html) to a fresh local file. A live database file alone may omit committed WAL data. Check integrity and foreign keys on the copy.
4. Copy the evidence directory including its marker. Verify checksums and record missing or unexpected files for investigation. Resume only after checking that the service points to the original data.
5. Encrypt and transfer completed sets to restricted off-host storage. A NAS may hold backups. Restore SQLite to local disk before opening it. Verify the copied checksums and keep a recovery copy protected from writes by the application identity.

## Rehearse restoration

Restore a trusted set into an isolated empty destination with outbound mail disabled, separate secrets and no production routing. Recreate PostgreSQL role names and ownership before using pg_restore. Verify grants, schema history and the matching evidence directory. For SQLite check integrity and foreign keys again. Confirm login, record counts, historical downloads, byte hashes and an approved report with its attachments. Record elapsed time and recovery point against the agreed targets.

## Roll back

Stop traffic on failure and preserve the failed state. Return to the previous release only after confirming schema and data compatibility. Otherwise obtain explicit operator approval for the recovery point and any changes that would be lost. Restore the paired set into a separate destination, validate it, then switch the application and evidence settings together. Review restored account state and invalidate prior sessions with a fresh session secret before reopening. Never overwrite the only working copy.
