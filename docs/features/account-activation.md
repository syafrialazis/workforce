# Account activation

## Stage 5A — server foundation

The administrator enables the account. Its owner must establish a password before normal sign-in. The default for creation and reactivation is email when configured and a manual link otherwise. A temporary password remains available.

The server can issue one 24-hour invitation for a new, reactivated or pending account. It stores only the SHA-256 digest of a 32-byte random token and the expiration. A separate random password is hashed and discarded so an older password cannot work. The token grants no session. A link cannot be requested through the established-password reset operation.

Validation leaves the link usable, including when a scanner previews it or a user abandons setup. The permanent password must satisfy the existing policy. Completion checks the digest, deadline, account state, email and session version again after Argon2id hashing. One conditional update replaces the password and removes the invitation. The session trigger revokes old sessions. The same transaction clears the login throttle. Sign in normally afterward.

A valid token allows 20 validation checks and five setup attempts per 15-minute window in separate buckets. Unknown tokens do not create throttle records. The shared VPN gateway should limit aggregate requests.

## Stage 5B - manual activation

In User Management choose **Create user** or **Activate account** and select the setup method. Copy the credential within five minutes. Closing the sheet without copying requires confirmation. The display timeout does not shorten the 24-hour validity period. Send it through an approved secure channel and clear clipboard history.

For a pending or expired invitation choose **Replace setup credentials**. This also allows switching methods. Only the newest credential works. Verify the recipient before sharing a link. Established accounts still use **Reset password** and a temporary password.

The recipient connects to the VPN and opens the complete link. The existing /change-password page uses a non-secret setup flag to display the invitation flow. The browser removes the fragment before validation. Reopen the original link after a refresh. Opening or abandoning the form leaves the invitation usable until expiry or replacement. Only submitting a valid password consumes it. Sign in afterward. The ordinary /change-password route still requires a restricted session.

The directory shows pending and expired invitation status as of its latest refresh. View details for the expiry in the configured time zone. Role or email changes and deactivation invalidate setup credentials.

## Stage 5C - optional SMTP

The approved delivery method uses the self-hosted SMTP relay and English Workforce branding. No external email service, worker or queue is required. Disabled or invalid settings leave both manual methods available. A valid configuration enables email by default for creation, reactivation and replacement. It does not test connectivity.

1. Copy the SMTP settings from .env.example into the server environment. Leave SMTP_ENABLED=false until a relay is available.
2. Set SMTP_HOST to the relay DNS name. Use SMTP_SECURITY=starttls with SMTP_PORT=587 for mandatory STARTTLS, or SMTP_SECURITY=tls with SMTP_PORT=465 for implicit TLS. Follow the relay operator's port settings. Both modes require a trusted certificate matching the host and TLS 1.2 or newer.
3. Set SMTP_USER, SMTP_PASSWORD and SMTP_FROM_ADDRESS to credentials and a sender address authorized by the relay. Username and password authentication must be permitted. Keep secrets out of source control.
4. Set NEXTAUTH_URL to the deployed HTTPS origin reachable over VPN. Enable SMTP_ENABLED=true, restart the server and verify delivery to an approved test mailbox. Check that gateway rewriting preserves the fragment.

The account and new invitation commit before SMTP submission. Only the relay receives the invitation from the server. Acceptance does not guarantee mailbox delivery. The server waits up to 15 seconds. A timeout can mean the relay accepted the message without returning confirmation.

If submission fails, keep the existing account. Under **Replace setup credentials**, retry email or select a manual method. Each replacement invalidates earlier credentials even if a delayed message subsequently arrives. No automatic retry or fallback occurs. Five email submissions per account within 15 minutes trigger a 15-minute cooldown. A blocked resend preserves the latest credential. Manual issuance remains available.

## Deployment

The additive migration adds nullable activationTokenHash and activationExpiresAt fields and a unique index. Existing users need no backfill. Regenerate the Prisma client and restart the server. Never expose the token or digest in account details, URLs logged by servers, request logs or analytics.
