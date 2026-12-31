# Export work orders

For a single approved submission with responses and evidence, use [Download PDF](completed-work-order-pdf.md) in the completed work order details.

Administrators can choose **Export work orders** in the work order directory, review the matching count, select a format and choose **Export workbook**. **Import workbook** is selected by default. **Operational register** is for reporting and cannot be re-imported. Both filenames use the application time zone.

The export follows the current search, status, priority and sort across all pages. Publication checkboxes have no effect. Drafts, published, assigned, completed and cancelled work orders are eligible. The server reads the latest saved definitions, including amendments, in one database transaction. The directory count can change before download. The download notification uses the actual count.

## Import workbook

The filename is `work-orders-export-YYYYMMDD.xlsx`.

### Limits

- Export 1–100 matching work orders. Narrow the search or filters for larger sets. No partial workbook is returned.
- The [Excel import](bulk-work-order-import.md) limits apply, including 1 MiB compressed and 10 MiB expanded. The server reads the workbook back and checks the exported values before download.
- The administrator-only endpoint accepts same-origin JSON requests up to 4 KiB. It rejects pagination and selected IDs. Files are generated in memory and responses disable caching. Search can scan the full filtered directory to match formatted values.
- Before sending either workbook, the server rechecks the original administrator's active account, role, credential state, session version and absolute deadline. If access has expired or been revoked, the server returns HTTP 403 and withholds the file.

### Review before importing

The workbook uses the import template with title, template, priority, target asset, location, instructions, due date, latitude and longitude. Text is written as literal cells. Check dates, including past deadlines, before importing. Blank deadlines stay blank. Protect downloaded files because instructions and locations may be sensitive.

Template names come from the latest published version of the original template. An unavailable template with a reliable name produces a warning. If the association cannot be represented safely, the entire export stops. Import resolves names again against active published templates. Names can change or be reused after download, so verify the template in preview and correct unavailable names before confirmation.

Import creates new work orders with new references as drafts or immediately published. Originals remain unchanged. The workbook excludes source references, internal IDs, status, assignments, submissions, evidence, review data and history. It cannot restore a historical template version or update existing orders.

## Operational register

The filename is `work-orders-register-YYYYMMDD.xlsx`. Export 1?10,000 matches. The server rejects larger results in full. Narrow the search or filters and retry. The same administrator, origin and request protections apply. The import file size limits apply only to the import format.

**Work Orders** contains one row per matching order. The first row contains filterable headers. Directory ordering is preserved with ascending internal ID as the tie-breaker. The register uses literal text, numeric coordinates and counts, Yes/No indicators and blank cells for missing values. Status and priority codes retain their application spelling.

| Columns in worksheet order                   | Meaning                                                                                                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reference, Title, Instructions               | Original reference as text and latest saved content                                                                                                      |
| Template, Template Version                   | Name and version attached to this order, even if a newer version exists                                                                                  |
| Target Asset, Location, Latitude, Longitude  | Saved asset, location and decimal coordinates                                                                                                            |
| Priority, Deadline                           | Current priority and calendar date without time zone conversion. Dates before 1900 remain ISO text because Excel cannot display them as standard dates   |
| Publication Status, Execution Status         | Stored publication and execution states. ASSIGNED represents a worker who has not yet begun execution. A blank execution state means no applicable stage |
| Cancelled, Overdue                           | Cancellation is independent of publication. Overdue follows the dashboard rule for active orders due before today                                        |
| Worker, Worker Email, Worker Changed         | Current or final worker and lifetime change indicator                                                                                                    |
| Reviewer, Reviewer Email, Reviewer Changed   | Current or final reviewer and independent lifetime change indicator                                                                                      |
| Created At, First Published At, Published At | Creation, original publication and latest recorded publication                                                                                           |
| Worker Assigned At, En Route At, Started At  | Assignment and execution times from the displayed worker's period                                                                                        |
| Submitted At, Reviewer Assigned At           | Latest actual submission across all attempts and assignment time of the displayed reviewer                                                               |
| Completed At, Cancelled At, Last Updated At  | Completion, cancellation and latest work order update                                                                                                    |
| Revision Count                               | Lifetime count of finalized requests for revision, including earlier assignment pairings. Draft decisions and approvals are excluded                     |

For completed work, personnel must match the assignment closed at completion. Names and emails come from the associated user records at export time. Vacancies and cancelled orders show no responsible person or corresponding assignment times. Cancellation can retain the last recorded execution stage and submission. Each change indicator becomes Yes once two distinct user IDs have held that role. Release alone, same-person reclaim and revisions alone leave it unchanged. Returning to the original person does not reset it.

**Export Information** records the report name, export time, administrator, actual count, search, filters, ordering, application time zone and interpretation notes. Excel timestamps are local wall times to the second. The workbook is a snapshot and excludes full histories, responses, evidence, review comments and audit details. Protect downloads containing email addresses, instructions and locations.

Generation is synchronous and in memory. Large descriptions, long assignment histories and broad searches can increase memory use and response time. The 10,000-row cap is provisional.
