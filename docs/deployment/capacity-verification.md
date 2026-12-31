# Capacity verification plan

**Deferred.** S2.5 closed with [planning estimates](capacity-planning.md). No profile was run. Retain this plan for sites that need measured capacity or observe sustained delays. Obtain separate approval for the environment, fixture size, resource ceilings, workload, duration, monitoring and cleanup before execution. These scenarios do not define supported customer sizes.

## Comparable workload profiles

| Profile | Accounts | Active users (worker / reviewer / admin) | Orders in fixture | Completed orders with evidence |
| ------- | -------- | ---------------------------------------- | ----------------- | ------------------------------ |
| Small   | 25       | 5 (3 / 1 / 1)                            | 500               | 50                             |
| Medium  | 100      | 20 (14 / 5 / 1)                          | 5,000             | 500                            |
| Large   | 500      | 50 (35 / 13 / 2)                         | 20,000            | 2,000                          |

Use the same synthetic dataset per provider comparison. For the first proposal allocate 60% completed, 20% available, 10% assigned and 10% awaiting review over 12 reporting months. Include closed periods, returned submissions and reassignments. Use valid synthetic files averaging 2 MiB retained per evidence-bearing completed order. This adds about 100, 1,000 or 4,000 MiB respectively before other data and recovery space. Record actual counts, bytes, image dimensions, template complexity and a reproducible fixture identifier. Confirm generation support separately for each provider.

## Proposed first measurement for review

Start with the small profile, one local provider per run and one production-mode process. Use the same build revision with the correct generated client for each provider. Compare results only after confirming equivalent fixtures. Defer larger profiles, remote PostgreSQL and deployed proxy measurements until separately scheduled.

1. Record OS, CPU, RAM, disk, Node and database versions, connection limits, provider, release, network path and sampling method. Agree on response targets by operation, host reserves, maximum database connections and termination conditions. Leave the run pending if these are unknown.
2. Confirm a disposable database, separate private evidence root and temporary output storage. Use a dedicated test environment with no production credentials, outbound mail or shared development files. Confirm the chosen client, database identity, evidence marker and available space before writes. Use isolated test accounts and synthetic content only.
3. Propose two minutes idle, two minutes warm-up, ten minutes measured activity and two minutes recovery. Each active user performs one operation at a time, with at least 15 seconds between completed actions and the next start. Cap the measured phase at 40 actions per user. Keep one run per environment and record actual completed work. Do not automatically escalate or retry failed requests.
4. Stagger sign-ins during warm-up. Workers alternate between pool or assigned lists, viewing an assignment, saving drafts and submitting prepared work. Reviewers view their queue, claim eligible submissions and record decisions. Administrators alternate filtered directory and dashboard reads. Prepare enough valid workflow states and never count a denied transition as completed work.
5. In separate approved comparisons replace an ordinary action with a single evidence upload or download, import preview, register export or completed PDF. Start with a 2 MiB file, 10-row workbook, 100-row register and one approved report with one attachment. Compare equivalent operations without reporting. Larger documents, simultaneous reports, import commits and the provisional register ceiling require individual budgets.
6. Stop on a breached resource reserve, unexpected external connection, loss of isolation, inconsistent persisted outcome or service failure. Stop issuing work, allow in-flight requests to settle and preserve sanitized observations. Investigate before another run. Cleanup applies only to the approved disposable resources.

## Measurement and decision record

Record the following per run in a private operator record. Exclude credentials, cookies, request bodies, identifying data and physical storage paths.

| Measure   | Record                                                                                                                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Requests  | Counts by operation, offered and completed actions per minute, median, p95 and maximum end-to-end latency, timeouts, 429s and other failures. Show individual durations for sparse samples and avoid percentile claims for a single report. |
| Host      | Idle, peak and recovery process RSS, host available memory, CPU, paging, disk space and I/O. Start with five-second samples and note that short peaks can be missed.                                                                        |
| Database  | PostgreSQL active and waiting connections against the agreed budget, or SQLite write waits and busy outcomes. Record observable conflicts and retries separately. Mark unavailable counters unknown.                                        |
| Integrity | Compare accepted operations with persisted revisions, assignment periods, submissions, decisions and audit events. Compare evidence sizes and checksums. Verify exports and reports leave source records unchanged.                         |
| Recovery  | Compare responsiveness and resource use with the idle baseline. Record time to settle or report that recovery was not observed during the window.                                                                                           |

Require correct persisted outcomes, no unexplained failures and compliance with pre-agreed latency, recovery and resource budgets. Record pass, fail or inconclusive per operation with the measured environment and sample count. Repeat only with approval. A passing local sample cannot establish VPN performance or a maximum user count. Update [sizing guidance](capacity-planning.md) only with reproducible findings. Any tuning or code change needs its own decision.
