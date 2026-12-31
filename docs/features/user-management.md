# User Management

Administrators use /users to search and filter the directory, review global totals and inspect accounts. Search stays out of the URL. The display time zone is configurable. Only successful permanent sign-ins update last login.

Search matches names, email addresses, roles, account status, setup advisories, active work order counts, **High Workload** and displayed last login or **No login recorded**. Hidden columns remain searchable. **Status and Advisories** sorts by account status. Use the status filter to constrain accounts regardless of matches in other fields.

The directory sorts names case-insensitively for ASCII letters. SQLite uses `NOCASE` and PostgreSQL uses `lower` with the `C` collation. PostgreSQL orders email addresses and role names as text under the same collation. All sorts break ties by ascending user ID. Missing logins sort last in either direction. Search applies the displayed labels before counting and paging.

The count, page and workload data share one transaction snapshot. PostgreSQL uses repeatable read and SQLite retains its default transaction behavior. A later page request can see newer changes.

SQLite sorts role names alphabetically. Verify this order before enabling PostgreSQL because the schema's enum declaration order differs. The [directory tests](../../src/lib/users/queries.test.ts) cover both sort paths across page boundaries.

## Account and setup badges

Active and Inactive describe the account. A second badge beside the account status shows credential setup when relevant. Blue indicates Activation pending or Setup required. Amber indicates Invitation expired or Password expired. An active account can still require setup before sign-in.

User Management sheets keep headings and action footers visible while the body scrolls. Import sheets retain extra width for spreadsheet columns.

## Provisioning and editing

See [account activation](account-activation.md) for optional SMTP, manual delivery and recovery. Email is selected by default when configured. The administrator sees the submission outcome and never receives a copy of the emailed link. Choose **Replace setup credentials** to replace an expired or lost invitation or switch to a temporary password. Changing an email address or role cancels outstanding setup credentials. Issue a fresh credential if setup is still pending.

Creating, activating and replacing credentials default to email when SMTP is configured and a manual link otherwise. Both manual methods remain available. Password reset always generates a temporary password. Confirmation clears only the verification password so the selected method survives retries. The manual sheet and closing toast describe the returned credential. Email success means the relay accepted the message and does not guarantee inbox delivery. Never include a link or password in a toast. Bulk import remains email-only.

New accounts receive a single-use credential. See [authentication](../security/authentication.md) for delivery and session limits. Administrators verify their own password to issue credentials for another administrator.

Administrators can change only their own display name. Changing another user's sign-in email requires verification of the acting administrator's password. The approved policy retains the account password and ends current sessions. Confirm ownership before changing an address. USER_EMAIL_DOMAIN applies to creation and changed addresses, allowing existing exceptions to keep their address.

Updates check the saved revision. Refresh and review conflicting edits before retrying. The directory records the creator and latest editor. A full audit history is deferred.

Account edits, including name-only changes, reserve the SQLite writer after checking administrator access and before comparing the saved timestamp. On transient contention the server retries the whole transaction up to twice, repeating authorization and revision checks.

### Timestamp compatibility after password changes

Earlier password changes wrote UTC timestamps ending in `Z`. Prisma writes the same instants with `+00:00`. SQLite compared these as different strings, causing false edit conflicts after onboarding. Password changes now use Prisma's format. Administrative edits and credential replacements compare the stored time in milliseconds inside the SQLite write transaction and still check the session version on update.

Both formats work without a migration. Existing rows adopt the new update format on their next successful modification. If the database engine or transaction isolation changes, recheck concurrent edits before deployment.

## Role and status changes

Status actions are separate from editing. Role changes require confirmation and end existing sessions. Promotions to administrator, demotions from administrator and administrator activation or deactivation also require the operator's password.

Self-demotion and self-deactivation are blocked. Each write rechecks the operator as a distinct active administrator with permanent credentials before reducing anyone else's access. Accounts awaiting a password change cannot serve as this safeguard.

Deactivation may follow compromise. For that reason every activation replaces the previous password with a new setup credential in the same transaction. Deliver it securely and verify the recipient's identity.

## Outstanding assignments

**Deactivate account** and role changes check for open worker and reviewer assignments. An order can require further action even when the directory shows zero active workload. Workers remain responsible while awaiting review and during review. Reviewers remain responsible while waiting for revisions. Editing a display name or email alone does not change these responsibilities.

The confirmation lists open assignments oldest first, with role, status, priority and any due date. Select a reference to open its work order in a new tab. Release or reassign the responsibility in **Assignment history**, or [cancel the order](work-order-cancellation.md) if the work is no longer needed. Return to User Management and select **Check again**. No work is automatically released, transferred or cancelled.

A pending request leaves the current owner responsible. Nomination alone does not prevent deactivation. An inactive nominee remains in the request history and cannot be selected for approval. Choose another eligible replacement. Released, transferred, completed and cancelled periods retain their original attribution and no longer block the former owner.

The list is a snapshot. A new assignment can block confirmation after an earlier clear result. The server checks again in the account update using the same SQLite writer reservation and bounded retries as claims and transfers. If checking fails, retry before confirming. An open period on a terminal order displays **Check assignment** and blocks the change pending an integrity review.

**Security limit.** A blocked deactivation leaves the account and sessions unchanged. For suspected compromise, use the existing administrator password reset to revoke sessions promptly, secure the replacement credential and resolve outstanding work before deactivating. There is no emergency bypass or bulk transfer. Successful deactivation preserves existing session revocation and account updater metadata. Later account changes replace the latest updater information.

## Workload indicators

The directory shows **Active work orders** for workers and **Active reviews** for reviewers, including zero. Administrators have no workload indicator. Account details show the active count and the role's recommendation.

Each published order counts once for its assigned reviewer while under review. Unclaimed submissions, orders awaiting worker revision and completed orders are excluded. Resubmission restores the count when the order returns to review. The count measures current work, not submission attempts or completed reviews.

**High Workload** appears only above the role's recommendation. The server reads `WORKER_RECOMMENDED_ACTIVE_ORDERS` and `REVIEWER_RECOMMENDED_ACTIVE_ORDERS` independently. Both default to 5. This indicator is advisory and does not change claim rules. Search matches displayed count labels and High Workload before pagination. Counts reflect the latest directory or details request and do not update live.

## Password resets and recovery

Resetting an established password requires the acting administrator's password regardless of the target role. The old password and existing sessions stop working. The user must set a permanent password and sign in again. The permanent password change date remains unchanged until that step.

If a temporary credential is lost, expires, or has been consumed without completing the change, choose **Replace setup credentials**. Reissuance for workers and reviewers needs confirmation only. For administrators it also requires password verification. Replacement clears the target login throttle. Never use an existing session to deliver a credential to a suspected compromised account.

The five-minute display limit is separate from the 24-hour single-use credential lifetime. Confirm the recipient before delivery. A lost server response can require reissuance. Keep a second administrator with permanent credentials available for recovery.

See the [operational dashboard](dashboard.md) for administrator metrics, filters and limits.
