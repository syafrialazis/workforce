# Work Order Templates

Administrators use `/templates` to define reusable forms for work orders. The builder supports one shared draft per template and keeps every published version. Use a published version to [create work orders](work-orders.md). Workers [submit answers and evidence](work-order-execution.md) for [review](review-foundation.md).

## Editing and publishing

The [red asterisk](ui-conventions.md) marks editable values needed to save, including the template name, field type and file settings for allowed types and maximum size. Choose at least one allowed type. Camera capture is optional. Inactive templates are read-only.

Drafts can omit fields, labels and options. Publishing requires at least one field, a label for each field and at least two labeled options for each choice field. The editor explains these publication rules separately. The Required checkbox controls whether the worker must answer a field.

Create a form at `/templates/new`. The first **Save draft** creates its permanent template ID and opens `/templates/[id]`. The editor loads the saved draft when one exists, otherwise it starts from the latest published version. Opening a template creates no records.

Use the field table to configure labels, required flags, choices and file restrictions. Move fields and options with the up and down controls. The directory searches published and draft names, latest version labels, displayed badges and update timestamps. Sort by heading or use the narrow-screen controls. Updated defaults to newest first. Template sorts by the primary name. Status sorts by Draft, Draft changes, Published and Inactive in ascending order. Inactive takes precedence when multiple badges appear. Search waits 350 ms after typing and keeps search text out of the URL.

| Action        | Effect                                                                                                                                        |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Save draft    | Saves a shared working copy. Other administrators can continue editing it. The current publication stays available.                           |
| Publish       | Validates the current editor contents, including unsaved changes, creates the next permanent version and clears the draft in one transaction. |
| Delete draft  | Permanently removes a template that has never been published.                                                                                 |
| Discard draft | Removes pending changes from a published template. The editor returns to the latest publication.                                              |
| Deactivate    | Makes the template read-only and keeps its draft, names and history. Reactivation restores editing.                                           |

A pending rename reserves both the current and proposed names. Publishing releases the previous name. Discarding releases the proposed name. Inactive templates retain their reservations. Historical snapshots keep their original display names even after another template takes a released name.

## Definitions and validation

Each definition contains `schemaVersion: 1` and an ordered array of fields. Array position determines display order. Fields and choice options have UUIDs independent of their labels. Renaming or moving an item preserves its ID. Changing a field type creates a replacement field with a new ID and resets type-specific settings.

| Field            | Configuration                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Input            | Single-line text                                                                                                          |
| Textarea         | Multiline plain text                                                                                                      |
| Checkbox         | A single Boolean acknowledgement                                                                                          |
| Radio and Select | One selection from 2–50 named options at publication                                                                      |
| File Upload      | One file. JPEG, PNG and PDF are enabled by default. HEIC is optional. The default limit is 5 MB and the maximum is 10 MB. |

The [Zod schemas](../../src/lib/templates/validation.ts) validate editor input and stored definitions. Drafts require a name but may have no fields, blank labels or unfinished choices. Publication requires 1–100 fields, nonempty labels and complete choice lists. Both schemas reject unsupported properties, duplicate field IDs, duplicate option IDs within a field and duplicate nonempty option labels within a list.

Names and labels are limited to 120 characters, descriptions to 1,000 characters and serialized definitions to 256 KiB in UTF-8. Name and option comparisons trim surrounding whitespace, normalize Unicode to NFC and lowercase the result.

## Architecture and safeguards

The [App Router pages](../../src/app/%28protected%29/templates) load data on the server. Client components handle editing, confirmations and previews. [Server Actions](../../src/app/%28protected%29/templates/actions.ts) delegate to [queries](../../src/lib/templates/queries.ts) and [mutations](../../src/lib/templates/mutations.ts). Each protected operation checks administrator access. Writes also verify the administrator's active account, credential state, session version and deadline inside the transaction. See [authentication security](../security/authentication.md).

The [Prisma schema](../../prisma/schema.prisma) separates the template identity from its published contents. Three counters serve different purposes.

| Value                              | Purpose                                                                                                                                                      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WorkOrderTemplate.revision`       | Detects concurrent changes. Existing-template writes check the expected revision and active state. After a conflict, review the latest data before retrying. |
| `WorkOrderTemplateVersion.version` | Numbers publications sequentially from 1 within a template. The highest number is current. Draft saves consume no publication numbers.                       |
| `definition.schemaVersion`         | Identifies the JSON format understood by the validator and renderer. Future format changes must account for older snapshots.                                 |

Each publication stores its own UUID, name, description, complete JSON definition, publisher and publication time. A complete snapshot lets the renderer reproduce the original field order, labels and options without consulting mutable draft data. The template records its creator and latest editor. Intermediate draft edits have no separate audit history.

The [SQLite migration](../../prisma/migrations/20261215000100_work_order_templates/migration.sql) combines unique indexes with triggers to prevent name conflicts across draft and published columns. It also rejects updates, deletes and conflicting replacement inserts on published versions. Preserve these triggers when rebuilding tables. The [persistence tests](../../src/lib/templates/persistence.test.ts) exercise these protections, rollback and concurrent publication on isolated SQLite databases.

The [PostgreSQL 4C.2 migration](../../prisma/postgresql/migrations/20261227000200_identity_and_templates/migration.sql) reserves both names through a single primary key in `workforce.template_name_reservation`. Identical keys on one template occupy one row. A rename retains the published name until publication. Discard releases the draft name and deletion cascades to the reservations. A conflicting key aborts the write, including any reservation changes. Deactivation retains names. The application must have no direct privileges on this table. Preserve it and its trigger when reviewing future Prisma diffs.

PostgreSQL enforces positive, unique version numbers and rejects changes to published rows. The application still allocates the next version. Live PostgreSQL tests, including competing draft and publication writes, remain pending.

Template writes reserve the SQLite writer after checking administrator access and before checking names and revisions. Transient contention triggers up to two retries of the whole transaction. If the writer remains busy, the operation reports a conflict and leaves the saved template unchanged.

Without search, the [directory](../../src/lib/templates/directory.ts) counts templates with Prisma and reads the page from the same snapshot. An active published template with draft changes matches both filters. Search counts matches after checking displayed labels and timestamps.

The page and search queries use an indexed SQL lookup for the latest publication. In a SQLite query trace with Prisma 7.10.1, nested `take: 1` fetched all versions for the selected templates before returning one per template. Recheck the generated SQL before replacing this lookup.

## Preview and future work orders

**Preview form** uses the current editor contents. The directory opens the latest publication and **Version history** loads a specific snapshot by its version UUID. All three use the [same renderer](../../src/components/templates/template-form.tsx). Closing the preview clears temporary answers and file selections. Preview creates no work order, uploads no files and saves no answers.

**Allow camera capture** is off by default and requires at least one image format. Removing the last image format clears the setting. On browsers that expose camera capture, **Take photo** requests the rear camera through the native file picker. The device controls which interface opens. **Select file** remains available. In [worker execution](work-order-execution.md#automatic-uploads-and-recovery-increment-6d) only the dedicated camera action requires confirmation before uploading. Template previews keep all selections local.

The [file field](../../src/components/templates/file-field.tsx) checks the configured size and format before replacing the selection. The UI uses MB for 1,048,576 bytes. Cancellation and invalid replacements preserve the current file. After capture, **Retake photo** reopens the camera picker. **Replace file** uses the standard picker and **Remove file** clears the selection.

Image thumbnails use temporary browser URLs that are released on replacement, removal, preview failure or closing the sheet. PDFs show file details only. If the browser cannot display an image, including HEIC, the file remains selected. Preview does not convert or compress files. [Client checks](../../src/lib/templates/file-validation.ts) rely on file metadata. The [evidence endpoint](work-order-execution.md) checks uploaded file structure and size on the server.

A future work order must store the selected `WorkOrderTemplateVersion.id` throughout execution, corrections and review. For example, if an inspection starts on v1 and an administrator publishes v2, the worker and reviewer must continue using v1. Resolve answers by field ID and choices by option ID against that exact snapshot.

## Local development

After Prisma model changes, regenerate the client with `npm run db:generate` and restart the development server. The [database module](../../src/lib/db.ts) caches the client across hot reloads. A running server can retain an older client that lacks a new model even when the database migration is current.
