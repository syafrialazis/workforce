# Completed work order PDFs

In **Work orders**, open a completed order and select **Download PDF**. Keep the details sheet open while Workforce prepares the download. Closing it cancels the browser request. An administrator with a normal active session can request one work order at a time using this action. The filename follows the work order reference, for example `WO-202612-000128.pdf`.

## What the report represents

The report records the final approval. It carries no digital signature or independent certification. It uses the saved title, priority, asset, location, coordinates, instructions and deadline on the completed order. Published refers to the publication used for execution. Execution started means the earliest recorded worker assignment start, where available. Time between events does not measure hours worked. All timestamps use the application time zone shown next to the generation time. Deadlines are calendar dates.

The server requires a published, uncancelled order with completed execution, a completion timestamp and an exact numbered submission for the same order and template version. Its review must have a finalizing reviewer and an approval finalized at the completion instant. The submission supplies the form definition, option labels, answers, submitter and evidence links. The report follows template order, retains explicit No answers and distinguishes unanswered fields. Only the corresponding finalized comments and remarks are included. Empty optional text is shown as unanswered.

The final submitter and approver may inherit work. Assignment notes indicate when earlier workers or reviewers may have contributed. Individual answer authorship cannot be reconstructed. Names come from current user records and may change on a later export. The report omits the exporting administrator's name. Generation adds no history event or permanent report copy.

## Retrieve original evidence

Each file response carries an evidence reference such as E01. Save the PDF locally, open it in a desktop reader that supports embedded files, open **Attachments**, select the matching prefixed filename and save the attachment. Some readers hide attachments or restrict extraction. A missing attachments panel does not prove the file is absent. The register shows original names, fields, uploaders, upload times and rounded sizes. Reference prefixes distinguish duplicate filenames.

- JPEG and PNG previews use locally generated copies. Orientation is corrected and the entire image fits within the page. For fine markings extract the original.
- HEIC is attached without conversion. Supporting PDFs are embedded as files without interpreting their pages. No HEVC codec or browser service is required.
- An unsupported, oversized or undecodable preview is identified in the document and download notification. Its original is still included.
- Storage access, file size, SHA-256 and structural validation must succeed for every submitted file. Missing, inconsistent or unverifiable evidence, invalid approval data, unsupported font characters and embedding failures block the download. Restore matching originals using the normal backup process. Never change a recorded checksum to resolve a mismatch.

Treat the entire PDF as sensitive. Original files retain metadata, including possible GPS coordinates, and may contain unsafe content. Checksums verify preservation only. Opening a file requires trust in its source. Exported copies cannot be revoked. Secure downloads and backups accordingly.

## Development assumption for attachments

Where a downloadable PDF is required, we assume the evidence linked to the **final approved submission** fits within one report. Earlier attempts do not add to that total unless their files are reused in the final submission. This is a design assumption for template authors. Successful uploads and work order approval do not guarantee PDF generation.

For example, six fields that each allow a 9 MiB file can accept 54 MiB of originals. This exceeds the 50 MiB report limit even though each file is below 10 MiB. Generation stops without returning a partial report or dropping attachments. The completed order and its evidence remain unchanged. Administrators can retrieve individual originals through submission history.

When designing a template, count all file fields that could be populated together, including optional fields, and add their configured maximum sizes. If a PDF is required, plan for at most 25 originals and 50 MiB combined. Test a representative completed order as well. Prepared previews and the final PDF have separate limits below. The current limits remain in place for this development cycle.

## Limits and operation

| Resource          | Limit per report                                                   |
| ----------------- | ------------------------------------------------------------------ |
| Original files    | 25, up to the historical field limit and 10 MiB each, 50 MiB total |
| Image decoder     | 40 million pixels, 12,000 pixels per axis, single frame            |
| Prepared previews | 2,400 pixels on the longer edge without enlargement, 30 MiB total  |
| Final PDF         | 100 MiB                                                            |
| Time budget       | 60 seconds including queue time, enforced cooperatively            |

Two Node worker threads perform image processing, rendering and embedding per server process. A process admits 25 requests including active work and queued requests. A full queue returns HTTP 429 with Retry-After. Try again later. Waiting requests retain no evidence buffers. The application checks the administrator on arrival, again after waiting and before returning the file. Evidence is verified sequentially after admission. The database read transaction ends before file processing. Disconnecting removes waiting work and signals active workers. Storage operations and serialization may take time to finish after cancellation. The time budget does not forcibly interrupt synchronous operations.

Run from the application root with Node 26 and the existing npm build and start commands. Keep the two static TTFs and OFL notice under `src/lib/work-orders/report/fonts` available locally. Next.js Turbopack builds the worker. Install Sharp for the target OS and CPU. Reuse the configured private evidence root, storage marker, application time zone and exact public origin. No migration or new environment variable is required. Only orders with files require working evidence storage.

Allow at least 90 seconds initially at the reverse proxy, enforce small request sizes and preserve private no-store responses. Avoid retaining sensitive bodies in proxy logs, caches or temporary storage. Plan around 2 GiB additional memory headroom for reporting per process as a starting estimate. Measure on the actual server. Slow downloads, high-resolution images and extra replicas can increase memory. On Windows the isolated two-worker experiment reached about 1 GiB of server RSS at 25 simultaneous requests with 25 files and 50 MiB per report. This is a synthetic result, not a capacity guarantee.

## Dependencies and verification

React PDF 4.9.2 (MIT) renders A4 pages. pdf-lib 1.17.1 (MIT) attaches originals to internally generated PDFs only. Review its older release and file specification handling on upgrades. Sharp 0.35.6 (Apache-2.0) uses native components including LGPL-licensed libvips. Retain applicable distribution notices. Noto Sans Regular and Bold use the bundled SIL Open Font License. The font does not cover every script, mathematical symbol or emoji. The error identifies unsupported code points to prevent silent omissions.

Run `npm run check` and `npm run build`. The test script compiles the worker separately for Vitest. Restart watch mode after worker edits. For a release, use an isolated database and matching private storage. Test an approval after reassignment and revisions, inspect the historical labels, comments and evidence, and compare extracted SHA-256 values with the originals. Check an order without files, long unbroken answers, duplicate filenames, missing files, checksums, expiry and concurrent requests. Verify repeated generation leaves the records unchanged.

The local production-mode test used Windows, a disposable SQLite database, authenticated loopback requests and independent PDF.js attachment extraction. Check grayscale printing, offline use, Acrobat Reader, Edge, Chrome, macOS Preview and mobile readers on target devices. Native reader behavior, Linux, slow network storage and deployment proxies still need environment-specific validation.
