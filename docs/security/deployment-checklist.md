# Site acceptance checklist

Use with the [installation guide](../deployment/README.md). Review the [Windows observations](../deployment/installation-acceptance.md#windows-observations) before testing service shutdown. S2.4-A and B define the policy. S2.4-C through F require a real site and remain deferred. Keep completed records private. Record release, date, operator, OS, proxy, provider and topology. For each row capture pass, fail, pending or justified non-applicability, sanitized evidence, owner and next action. Use disposable accounts and isolated records for writes.

| Stage      | Check      | Evidence required for acceptance                                                                                                                                                                                |
| ---------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C · DEP-01 | Network    | VPN-only reachability, trusted certificate and renewal owner, canonical HTTPS origin, restricted backend and protected remote hops                                                                              |
| C · DID-02 | Browser    | Verify sign-in, sign-out, protected redirects and secure HttpOnly session cookies with intended SameSite scope. Record attributes only. Check the original two-hour deadline across restart.                    |
| C · DID-02 | Delivery   | Check protected cache policy, framing, referrer and MIME policies. Verify evidence upload and retrieval, workbook transfer, PDF attachment and optional map rendering through the proxy. Review sanitized logs. |
| D · DEP-02 | PostgreSQL | Confirm actual application grants, separate migration credentials, schema ownership and search path. For remote connections verify encrypted sessions and certificate validation for both clients.              |
| D · DEP-02 | SQLite     | Verify physical local storage, file and parent permissions, journal creation and absence of network or synchronization layers.                                                                                  |
| D · DEP-03 | Service    | Verify one supervised process, graceful stop and port release, restart behavior, private evidence root, marker and permissions. Confirm proxy identity cannot read private files.                               |
| D · DEP-04 | Secrets    | Record provisioning and rotation owners, independent secrets and protected runtime settings. Exclude migration credentials, environment dumps and token-bearing URLs from evidence.                             |
| E · DEP-03 | Recovery   | Record [paired restore](../deployment/backup-recovery.md) checks, protected off-host copy, actual recovery point and elapsed time.                                                                              |
| F          | Decision   | Record unresolved items, accepted exceptions, rollback owner, approval authority and explicit go or hold decision.                                                                                              |

Leave the decision pending while required evidence is missing. A local build or loopback staging result cannot establish site acceptance.
