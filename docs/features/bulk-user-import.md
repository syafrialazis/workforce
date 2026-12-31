# Bulk user import

## Stage 6A — Excel template and workbook checks

Sign in as an administrator and open `/api/users/import/template` on your Workforce site. The server checks the current administrator session before serving the private, static workbook. No database or SMTP configuration changes are required.

Keep the visible Users worksheet and row 1. Enter plain text in Full Name, Email and Role. Use WORKER, REVIEWER or ADMIN. Review ADMIN assignments carefully. Leave passwords out of the file. The dropdown is an editing aid. Server-side account validation is still required before provisioning.

Use at most 100 nonempty records per workbook, within rows 2–1001. Split the initial 200 accounts across two files. Keep personal data in approved locations.

## Reader behavior

The approved static template and dedicated reader avoid a runtime Excel writer. Update the workbook and tests together if roles or columns change.

- Accept .xlsx files up to 1 MiB compressed and 10 MiB expanded, with at most 128 archive entries. The server checks sizes and CRCs in memory and passes only inspected parts to the reader.
- Use the original worksheet and columns A–C. Header order, surrounding spaces and case can vary. Extra cell coordinates, missing or repeated headers, additional sheets, protected sheets, merged cells and unsupported workbook content fail the file. Start from a fresh template if another editor adds unsupported parts.
- Skip blank lines. Keep Excel row numbers and duplicate records for later validation. Hidden populated rows, formula cells and non-text values produce row issues. Treat any row with issues as ineligible for creation. The reader never evaluates formulas or follows links. Excel-generated mailto hyperlinks are allowed as inert metadata.
- The reader returns untrusted values. Never log workbook contents. The next stage must validate every row and check duplicates before any account writes.

The template alone is intentionally empty and fails the minimum record check.

## Stage 6B — Administrator preview

In User Management, choose **Import users**, download the template, select the completed file and choose **Preview users**. Check the administrator count and Excel row numbers. Correct errors in the original workbook and select it again. Closing the sheet clears the preview. This step creates no accounts and sends no email.

The preview and results share the same table controls. Search locally by Excel row, name, email, role, status, issues or displayed delivery feedback. Filter by status and select a heading to sort. Details are searchable and keep their original message order. Choose 10, 25 or 50 rows per page. Changing search, status, sorting or page size returns to page one.

**Import users** at the bottom right always includes every ready row in the workbook, even when the current page or filter hides some of them. Review the full count and administrator count before confirming.

The browser posts the workbook bytes to the same origin without the local filename. The server checks the administrator session and upload size, then applies the existing account validation and configured email domain. Roles are case-insensitive. Only WORKER, REVIEWER and ADMIN are accepted. The first valid occurrence of each normalized email wins. Later duplicates point to its row. Existing accounts fail even when inactive.

## Stage 6C — Confirm and create accounts

After previewing, check the names, emails and administrator count. Choose **Import users** below the table and confirm with your own administrator password once per batch. SMTP must be configured. Each eligible account receives its spreadsheet role and a single-use activation link valid for 24 hours. The existing change-password page handles setup. No passwords or links appear in the results.

The browser resubmits the workbook with the preview digest and eligible row numbers. The digest detects accidental file changes. The server independently validates the workbook and identity rules again. Submitted row numbers can only narrow the eligible set. Five import attempts per administrator trigger a 15-minute cooldown. Password verification retains the existing account throttle.

Each row uses a separate transaction with the original session deadline and administrator version checked at the write. A duplicate detected during creation fails that row. Revocation or expiry stops further creation. Existing accounts remain unchanged. The application sends each invitation after the transaction commits.

### Delivery and recovery

- **Created** means the account exists. SMTP acceptance does not guarantee inbox delivery. Ethereal captures test messages. Use synthetic test accounts only with a test relay.
- **Created with an email warning** means submission could not be confirmed. Look up the user in the directory and reissue the invitation. This invalidates the previous link.
- **Failed** rows show the reason alongside their Excel row number. Correct those rows and preview again.
- Keep the sheet open. Processing runs sequentially in the request. Large batches or slow SMTP can exceed proxy timeouts. If interrupted, check the directory before retrying. Committed accounts remain and reimporting skips them. Reissue any missing invitations separately.

Results disappear when the sheet closes. Keep request body logging disabled at the reverse proxy and application because confirmation includes a password and personal data.

## Stage 6D — Review import results

After confirmation finishes, the sheet shows the results for the whole workbook. **Processed** includes all reported data rows. **Success** counts created accounts, including those with email warnings. **Failed** counts rows that did not create an account. Review the Details column before correcting the original Excel rows.

Search names or email addresses, choose a status or email warnings, and select a column heading to change the sort order. Excel row numbers sort numerically. The totals always describe the entire batch. The page controls apply only to matching records.

The report uses the existing directory controls and processes up to 100 rows in browser memory. Search terms and results stay out of the URL and browser storage. **Done**, closing the sheet or **Import another file** clears the report. Record any follow-up actions first.

## Stage 6D.2 — Status badges

Preview and results use green Ready or Success badges and red Failed badges. Failed rows keep a neutral background and readable details. An amber Email warning badge appears alongside the delivery details for an account that was created successfully.

Run `npm test -- src/lib/users/import` for focused checks.
