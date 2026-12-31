# Excel work order import

Start with the blank template or an [exported workbook](work-order-export.md). Both create new orders on confirmation.

## Import work orders

Sign in as an administrator and open **Work Orders > Import work orders**. Download a fresh template and use **View eligible templates** to check published names. Enter the name alone without the displayed version suffix. Different rows can use different templates.

Choose the completed file and select **Preview work orders**. Check Excel row numbers, due dates and warnings. Use **View details** beside the title for template version, priority, coordinates and instructions. Correct invalid rows in Excel and select the updated file. Previewing creates no orders.

Choose one action for the whole workbook. Both actions share the same validation, so you can change the selection without uploading again.

- **Import as drafts** is the default on each fresh preview. Drafts remain outside claim pools. Use [Publish selected](work-orders.md#publish-selected-drafts) later.
- **Import and publish** immediately makes the orders available to eligible workers after commit. Workers can claim them before you open the results.

Review the action, warnings and count before confirming. Both actions include every populated row, even those hidden by search, filtering or pagination. One invalid row blocks the whole workbook. Neither action assigns workers or starts execution. Follow the references in the results to review individual orders.

## Workbook

Use one visible **Work Orders** worksheet in an .xlsx file. Keep all nine headings in row 1. Heading order, case, outer spaces and trailing asterisks can vary. The first three fields below require values. Keep identifiers as text to preserve leading zeroes.

| Heading      | Entry                                                  | Example                |
| ------------ | ------------------------------------------------------ | ---------------------- |
| Title        | Required text, up to 200 characters                    | Inspect cooling pump   |
| Template     | Required active published name, up to 120 characters   | Pump Inspection        |
| Priority     | Required LOW, NORMAL, HIGH or URGENT, case insensitive | HIGH                   |
| Target asset | Text up to 200 characters                              | PUMP-042               |
| Location     | Text up to 300 characters                              | North utility building |
| Instructions | Text up to 5,000 characters, including line breaks     | Check pressure         |
| Due date     | YYYY-MM-DD text or Excel calendar date without time    | 2027-01-15             |
| Latitude     | Decimal from -90 to 90                                 | -6.208763              |
| Longitude    | Decimal from -180 to 180                               | 106.845599             |

Enter both coordinates or leave both blank. Numbers and decimal text with a point or comma are accepted and rounded to six places. No map selection is needed. Text is trimmed. Dates retain their calendar day. Use text formatting to prevent Excel from guessing ambiguous dates. The reader accepts date-formatted whole serial days in the 1900 and 1904 systems, excluding the fictitious 1900 leap day. Plain numbers, ambiguous text and time fractions fail. Past dates trigger a warning using the application time zone.

Use visible records and literal values. Empty rows are skipped. Partial records are checked. Remove formulas, merged cells, protections, macros, external links and embedded objects. If an editor adds unsupported parts, copy values into a fresh template.

## Limits and deployment

| Limit                                                           | Reason                                                        |
| --------------------------------------------------------------- | ------------------------------------------------------------- |
| 1 MiB per uploaded file, 10 MiB expanded, 128 ZIP entries       | Bound in-memory archive processing                            |
| 50,000 XML elements and nesting depth 64                        | Bound XML complexity                                          |
| A1 through I1001, at most 100 nonempty data rows                | Allow gaps while limiting browser work and SQLite writer time |
| 5,000 characters per text cell before field validation          | Bound preview content                                         |
| 10, 25 or 50 rows per page                                      | Keep the preview manageable                                   |
| 15 minutes per preview, capped by the original session deadline | Require fresh confirmation for delayed imports                |

Split larger jobs. These are application limits. No additional environment settings, migrations or services are needed. Include the private static workbook in deployments. Preserve the configured origin, allow the workbook request size and X-Import-Token header, and keep file bodies and confirmation headers out of logs. Uploads are processed in memory. The browser holds preview rows and the workbook only while the sheet is open.

## Integrity and recovery

The server checks administrator access for downloads, preview, confirmation and recovery. It rechecks account state and session validity at the write. Names use the same normalized published key as template management. Confirmation reparses the exact workbook and compares each resolved latest eligible version with the signed preview. If eligibility or identity changes, preview again.

A single transaction creates all orders in row order, their CREATED history and monthly sequence updates. Direct publication also records PUBLISHED at revision zero, matching individual immediate publication. Each uses the same creation time and the existing application-time-zone sequence (WO-YYYYMM-NNNNNN, up to 999999 per month). A failed write or exhausted month rolls everything back. Committed references remain issued after deletion. SQLite serializes writes and contention retries are bounded. Keep the sheet open until completion.

Identical normalized rows trigger a warning and both are created. Similar existing work orders are allowed. **A fresh preview starts a new operation.** Reimporting a file can create duplicate work orders.

Each valid preview issues two signed confirmations with one shared operation ID. The chosen action must match its signature. The first committed action wins. A competing action cannot repeat creation. Recovery reports the original action even after later publication or unpublication. Earlier tickets and receipts without an action represent drafts. Keep the X-Import-Action header intact through proxies and deploy updated clients and servers together. Both actions retain the same limits and need no new configuration or migration.

If the connection fails, use **Check result** or **Retry confirmation** for the same operation. The server checks the original administrator's creation history before attempting a new write. The unique creation request key records the Excel source, operation ID and original row. A replay returns original references even after edits or deletions. Titles reflect current records where available. The created count describes the original operation.

While confirmation is unresolved, the tab retains a signed recovery token in session storage if available. It contains operation metadata and digests. Reopen the import sheet in that tab with the same account to check the result. An empty result can mean the first request is still running. Check again and reconcile with the directory before using **Clear recovery**. Clearing recovery does not cancel a request. Closing the tab, disabled browser storage or rotating the signing secret can prevent recovery. Check the directory before uploading again.

Run `npm test -- src/lib/work-orders/import src/lib/users/import` for focused tests.
