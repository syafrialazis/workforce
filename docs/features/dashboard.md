# Administrator dashboard

After authentication, /dashboard sends administrators to /dashboard/operations, workers to /my-work and reviewers to /my-reviews. Only administrators see the Dashboard link. Both the operational page and its server-only query enforce administrator access. Existing password-change and session restrictions apply.

The snapshot uses a single read transaction and one clock reading. Reload the page to refresh counts and elapsed times. There is no polling. A directory opened later can reflect intervening changes or a new calendar day. Errors show a retry action, never a fabricated count.

Conditional counts share the directory filters. Capacity uses a left join so active users with no work still count below the threshold. Keep assignment conditions in the join when adapting this query. Filtering those rows afterward can silently omit idle users.

The overview uses a repeatable-read snapshot on PostgreSQL. Quoted aliases preserve count keys across providers. [Shared reporting checks](../../src/lib/dashboard/test-reports.ts) verify workload changes, availability timestamps, a local midnight deadline and monthly totals. The [read regression suite](../../src/lib/read-regression.test.ts) checks tied preview rows with reverse insertion order. SQLite filter tests and PostgreSQL lifecycle tests cover impossible dates.

## Operational filters

The Work Orders status selector supports the following values. All six require PUBLISHED, no cancellation, no completion timestamp and an execution status other than COMPLETED, including null. Cancelled orders can retain execution states.

| Status       | Additional eligibility                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------ |
| ACTIVE       | All eligible work orders                                                                         |
| UNCLAIMED    | No current worker owner. Individual claim restrictions still apply.                              |
| IN_EXECUTION | Worker assigned and execution status null (claimed), EN_ROUTE, IN_PROGRESS or REVISION_REQUESTED |
| REVIEW       | AWAITING_REVIEW or UNDER_REVIEW                                                                  |
| OVERDUE      | Valid calendar deadline before today                                                             |
| UPCOMING     | Valid calendar deadline today or later, without a future cutoff                                  |

Counts overlap. A worker release during review can leave an order both unclaimed and in review. A released revision remains unclaimed until assigned. Overdue applies throughout review and revision. Submission alone never satisfies a deadline.

Deadlines are ISO calendar dates. The full day is available in APP_TIME_ZONE (default Asia/Jakarta). Missing and invalid dates are excluded. The next five deadlines sort by date and then work order ID ascending. SQLite checks calendar validity in the operational filters. PostgreSQL validates stored dates with a table constraint.

## Waiting and requests

The five longest waits sort by current availability ascending, then work order ID ascending. Current publication replaces earlier publication after republication. For a previously assigned order, use the later of current publication and the latest worker period's RELEASED end. Ownership triggers maintain periods on both providers. Reviewer releases and ordinary edits do not restart the wait. Direct transfers remain assigned.

The latest worker period endpoint must coincide with a release. A transfer and a release can share a millisecond, so the calculation uses the maximum release and end timestamps without ordering random IDs. Missing publication, incomplete release data or future timestamps yield Unknown, sorted last. With no worker periods the system assumes initial availability at publication. Deleted or absent legacy assignment history cannot be distinguished from an order never claimed. The derived timestamp can require sorting all eligible orders before limiting the result.

Pending requests count individual PENDING release and reassignment requests for either role. Approved, rejected, withdrawn and invalidated requests are excluded. The five oldest sort by requested time ascending and ID descending for ties, matching Assignment Requests. Open a row to see current details and resolve it there. See all uses /assignment-requests?order=asc. The request parameter accepts a request UUID.

## Capacity

Only active accounts contribute to below, at and above totals, including people with zero assignments. The configured recommendations WORKER_RECOMMENDED_ACTIVE_ORDERS and REVIEWER_RECOMMENDED_ACTIVE_ORDERS default to five each and remain advisory. Up to five people at or above capacity appear per role, ordered by active count descending, then name and ID. Inactive accounts with open assignment periods are counted separately. Their link opens all inactive accounts of that role.

The workload SQL mirrors activeWork and activeReviews in workload.ts. Keep these predicates and parity tests together when changing lifecycle rules. Published, uncancelled worker assignments count when claimed but unstarted, en route, in progress or awaiting revision. Reviewer assignments count only under review. Submission suspends worker workload and revision suspends reviewer workload. An open assignment can still carry responsibility in either case.

## Directory links and limits

Work Orders accepts status, priority, sort, direction, page and limit (10, 25 or 50). The order parameter remains a detail UUID. For example, /work-orders?status=UNCLAIMED&sort=availableSince&direction=asc shows the oldest waits first. Waiting since is available only with UNCLAIMED. Deadline links use sort=dueDate and direction=asc. Invalid filters fall back to safe defaults. Clear filters resets the directory. Search text stays out of the URL. Existing filtered export limits apply.

Previews are capped at five rows each. See all opens complete paginated results. The dashboard has no export action. For monthly completions use the Completed filter with completedMonth=YYYY-MM.

## Historical performance

Administrators can select a calendar month below the live overview. The URL /dashboard/operations?month=2026-12 retains the selection on reload. Missing, repeated, malformed or future months default to the current month. The supported format is YYYY-MM from 0001-01 through the current month. Selecting a month never changes the live filters. A new request can still reflect concurrent operational updates.

The population contains published, uncancelled orders with execution status COMPLETED and completedAt in the selected month. The approval instant determines the month, even when publication and submission occurred earlier. The range includes the start of the month and excludes the start of the next. Month-to-date includes the captured current millisecond. Boundaries use Node 26 Temporal and the configured APP_TIME_ZONE, including calendar and daylight-saving transitions. Changing that setting can reclassify past dates. The completed count opens the same population in Work Orders. Other aggregate metrics have narrower eligibility, so only highlighted records link to details.

### Assignment attribution

Each order contributes once to the completion count regardless of reassignment, release, requests, missing deadlines or missing execution evidence. The assignment-sensitive metrics require the final approved submission to match the worker period that closed at completion. The submission sequence, author, timestamps, approval decision and completion instant must agree. A replacement who inherits the approved submission without submitting a new attempt contributes to neither assignment-sensitive sample. Completion and deadline results remain independent.

Periods are identified separately even when a person returns. Ownership changes recorded in assignment periods apply whether direct or request-driven. Requests alone have no effect. The schema has no direct assignment ID on submission or review. For same-millisecond returns, lifecycle revisions can distinguish events across the boundary. Ambiguous periods, incomplete sequences and contradictory timestamps are excluded where they prevent reliable measurement. Earlier periods missing from legacy data cannot be reconstructed.

### Review outcomes

Use the final uninterrupted worker and reviewer pairing. The reviewer who finalized approval is identified by finalizedById and the reviewer assignment that ended at completion. The author of an inherited draft may differ. A new reviewer may approve a submission made before that reviewer joined. Only finalized REQUEST_REVISION decisions on the successful worker's submissions during this final pairing count. Drafts, comments, superseded decisions and submission numbers alone do not count. Unverifiable decision history excludes that order from review outcomes.

First-pass approval is the share of eligible orders with zero such revisions. It can include orders revised in earlier pairings. Average revisions divides the sum by all review-eligible orders, including zeroes. The distribution groups zero, one, two and three or more. No record is highlighted when all counts are zero.

### Execution duration

Use the successful worker period's recorded start through its first submission, including any interruptions between those events. This measures elapsed time, not verified working hours, personal productivity or total effort. Travel before start, earlier assignments, review and subsequent revisions are excluded. Inherited responses or evidence can shorten this interval. A missing start, including inherited revision work without a restart, excludes only the execution measurement. Negative intervals are invalid. Equal timestamps require an earlier execution-start event in lifecycle order.

Each measurable order contributes one duration. The mean and median use unrounded milliseconds. Even samples average the two middle values. Buckets are under 1 hour, 1 to under 2, 2 to under 4, 4 to under 8 and at least 8 hours. Valid extremes are retained. Durations can span multiple days.

### Review turnaround

For each completed order, use the later of the approved submission time and the successful reviewer's assignment time. Subtract that instant from the finalized approval time. The approval must match completion and the reviewer period must match the actual finalizer and close at completion. A returning reviewer has a separate period. An inherited draft can shorten the interval because the earlier reviewer's work is excluded. For a retained reviewer, the final resubmission restarts the interval.

Turnaround measures elapsed availability, including interruptions. It cannot establish active work, individual productivity or total review effort. Unlike execution and review outcomes, it can be measured for an inherited worker submission when the final approval and reviewer period remain clear. Missing or ambiguous reviewer evidence and negative durations are excluded. Equal timestamps require an ordered approval history event.

### Completion duration

Subtract firstPublishedAt from completedAt. The entire elapsed interval includes travel, assignment and review waits, revisions, releases, transfers and unpublished periods. Republication does not reset the start. Missing or contradictory publication evidence excludes this measurement only. Creation time, the latest publication and incomplete legacy history are never substituted.

All three duration cards use independent sample sizes and one measurement per eligible order. The arithmetic mean, median and extremes use unrounded milliseconds. Displayed durations retain days, use whole seconds and distinguish positive intervals under one second from zero. A dash means unavailable.

### Work order throughput

The selected application month ends a six-month window. Month to date uses the same cutoff as the completed count. Months with no events remain visible, even when no order completed in the selected month. At the earliest supported month (0001-01), only supported months are shown.

- Published counts firstPublishedAt once, even after unpublication, republication, completion or cancellation.
- Completed uses the same published, uncancelled completed population and completedAt as the monthly summary. The selected count is reused directly.
- Cancelled counts cancelledAt. Only published incomplete orders can be cancelled. Unpublication and draft deletion do not qualify.

One order can contribute events in different months. Completions may exceed publications. Dividing the two does not measure a completion rate, and their difference cannot establish the backlog. Bars share a zero baseline and a common maximum. Only completion counts link to the directory, which can reproduce those month filters.

### Deadline outcomes

The final recorded due date, including any amendments, applies through approval. The full local calendar day is available, matching the operational overview. A completion exactly at the following midnight is one millisecond late relative to the final eligible millisecond. The on-time share uses all valid dated completions. Average delay uses only late completions. Missing and invalid dates are shown separately and excluded from both calculations. Assignment history never changes deadline eligibility.

### Retrieval and limits

Each card shows its own eligible population. Missing estimates are distinct from zero. Highlights break ties by earliest completion then ascending order ID. All eligible orders are processed in batches of 200 with only assignment, submission, decision and relevant event metadata. A batch can contain many related events. Exact medians retain and sort one numeric value per eligible order per duration metric. The WorkOrder_completedAt_id_idx index supports range scans and stable ordering. WorkOrder_firstPublishedAt_idx and WorkOrder_cancelledAt_idx support the bounded event counts. One parameterized statement retrieves all monthly totals. There are no persisted analytics counters, historical exports or new settings.

Each load uses a fixed upper time bound and reads immutable completions across batches. It does not lock the database for the entire report. A concurrent approval committed during retrieval can appear on a subsequent refresh. A failed batch displays a retry message instead of partial totals.
