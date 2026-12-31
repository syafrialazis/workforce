# Application UI conventions

In the work order directory, **Export work orders** is a secondary action beside import. Its dialog explains the scope across pages. Publication checkboxes apply only to publication. See [export limits](work-order-export.md).

Use **Create user** as the reference for forms and sheets, [User Management](user-management.md) for administrator and reviewer tables, and [Available Work](work-order-execution.md#finding-work) for worker tables. [Work Order Templates](work-order-templates.md) demonstrates editable collections. Start with the existing components in [src/components/ui](../../src/components/ui). Keep page-specific overrides local so changes to an administrative screen do not affect sign-in, password setup or the mobile sidebar.

## Forms and sheets

For a required import action, mark the radio group legend once with RequiredMark and provide an accessible group name and required semantics. Default to drafts. Keep the publication consequence visible before confirmation.

### Administrator table selection

Use a narrow leading checkbox column with accessible row references. Show a minus for partial selection. Disable unavailable controls and explain ineligible drafts in the work order cell. Limit selection to the visible page and clear it on reload. Show the count, **Clear selection** and primary action in a light-blue strip below filters only during selection. Preserve table spacing, responsive columns and the sticky actions menu.

### Form layout

| Element        | Convention                                                                                                             |
| -------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Page           | Use the protected layout's responsive padding. Separate major sections with `space-y-6`.                               |
| Page title     | `text-3xl font-bold tracking-tight` with a slate description below                                                     |
| Sheet          | `w-full gap-0 sm:max-w-[480px]` for standard forms. Allow 576px for preview and 896px for workbook reports.            |
| Sheet header   | `border-b p-6`, `text-xl` title and the default sheet description. Leave room for the close button on long titles.     |
| Sheet body     | `flex-1 overflow-y-auto px-6 py-5` with `space-y-5` between field groups. Keep the header and actions visible.         |
| Sheet footer   | `flex-row flex-wrap justify-end border-t p-5`. Place the ghost cancel action before the primary action.                |
| Label          | Use `Label` with a matching control ID. Its `mb-2 block text-sm font-semibold` already provides an 8px gap.            |
| Standard input | Full width, `h-13 rounded-xl px-4 text-base`. Use the same typography for multiline text and full-size selects.        |
| Compact input  | `h-10 rounded-lg` for filters, inline editing and option lists. Keep text inputs readable on mobile.                   |
| Field feedback | `mt-1 text-sm` with slate hints or red errors. Connect messages to their control and retain keyboard focus indicators. |

Mark mandatory editable fields and group legends with a red asterisk using `RequiredMark` from the shared label module. Keep the mark hidden from assistive technology and set required semantics on the control. Leave optional, disabled and read-only fields unmarked. Omit visible `(optional)` and `(required)` suffixes. Apply this convention to new forms and update existing screens incrementally. In form previews, show the configured required indicators so administrators can check the worker-facing form. Keep descriptive radio cards for roles and setup methods. Simple choices can use compact rows.

Group confirmation titles and descriptions in `AlertDialogHeader`. Use `max-h-[90dvh] overflow-y-auto` for short viewports. Reserve red confirmation buttons for consequential actions. Preserve cancel, focus restoration and pending protections.

### Discarding unsaved changes

Use [DiscardChangesDialog](../../src/components/ui/discard-changes-dialog.tsx) when leaving an edited form. Each form decides whether it has unsaved input and whether an operation prevents closing. Route Cancel, the close icon, Escape and outside dismissal through the same check. Close unchanged forms immediately. Clear the warning after a successful save and preserve input after a failed save.

Use **Discard changes?** with a short description of the information at risk. Left-align the title and description. Keep the actions right-aligned and allow wrapping. Focus **Keep editing** first. It and Escape dismiss the warning and preserve the form. Only the red **Discard changes** action abandons local edits. Clicking outside the warning does not confirm it.

In My Work, discarding abandons unsaved responses and local file selections. Uploaded evidence and the last saved draft remain available. Deleting a saved draft, removing evidence, publishing and submitting require their own operation-specific confirmations.

Create User, Edit User, work order forms, the template editor and My Work use [the unload warning](../../src/hooks/use-before-unload.ts). Browsers control the refresh and tab-close prompt and may suppress it, especially without prior interaction or on mobile. The template editor also checks **Back to templates** and ordinary same-tab links to other application pages. Modified clicks, downloads and links opening another tab retain browser behavior. Browser history, session expiry, programmatic redirects and process termination can still lose edits. This warning provides no automatic recovery.

Increment 6F was checked in headless Edge with an isolated database and temporary evidence. Checks covered unchanged forms, Cancel, the close icon, Escape, outside clicks, initial focus, return to the edited input, template links and successful saves. Reopening My Work after discard at 375 px restored the saved answer and uploaded file. A synthetic unload event checked warning registration and removal. Native prompt appearance and physical mobile devices were not tested.

### Grouped forms

Keep related fields in the same groups and reading order across Create, Edit and View sheets. The opening fields can rely on the sheet title for context. Keep administrative history and other read-only details in the View sheet.

Use sections when a form covers several distinct tasks or topics, as in the [work order form](../../src/app/%28protected%29/work-orders/_components/work-order-form.tsx). Keep single-topic forms unsectioned. Continue using a fieldset and legend for related choices within one field.

- Use a sentence-case heading (`text-base font-semibold`) with 12px before the first field. Keep 20px between fields and the standard 8px label-to-control gap.
- Separate sections with a thin `border-slate-200` divider aligned with the inputs. Use the sheet body's existing 20px spacing above the divider and `border-t pt-5` on each subsequent section for 20px below it.
- Keep the white sheet background and existing alignment. Omit dividers above the first section and below the last.

## Directories and collections

Use a white `rounded-xl` surface with a slate border and `shadow-xs`. Put the wrapping toolbar inside the surface with `gap-2 p-4`. Use a slate-50 header, 44px header cells, 12px semibold headings, 14px body text and 16px horizontal cell padding. Keep row actions reachable during horizontal scrolling. Pair badge colors with text.

Use [TableSearch, Choice, ClearFilters and TablePagination](../../src/components/ui/table-controls.tsx) for searchable directories and import reports. The [search hook](../../src/hooks/use-table-search.ts) waits 350 ms after typing. Keep search terms out of URLs. Reset to page one when filters or row limits change. Keep workbook filtering local.

Pass the current page, page count, limit and callbacks into `TablePagination`. It displays 10, 25 or 50 rows per page and disables arrows at the boundaries. The parent owns fetching, state and the record summary rendered inside the footer. Use `disablePaging` to pause the arrows during a search. Use `inert` on the navigation controls when a save must also block the size selector.

For editable collections, place **Add field** or **Add option** beside the heading, above the list. Keep ordering actions visible. The field editor uses 8px horizontal padding and stacks rows below 52rem of available container width. Check with both sidebar states. Keep the numbered option list and its instructional empty state. For a filtered directory with no results, suggest another search or clearing filters.

### Directory search and sorting

Search every authorized displayable value, including secondary lines, badges, versions, counts and fields hidden by responsive layouts or column preferences. Exclude actions, credentials, internal IDs, undisclosed coordinates, worker answers and evidence contents. Preserve existing authorized detail matches. Use concise labels such as **Search users**. Align secondary lines with the primary text. Use primary blue for active controls and slate for secondary text on white surfaces.

- **Administrator and reviewer tables** follow [User Management](../../src/app/%28protected%29/users/_components/user-table.tsx). Use [SortableTableHead](../../src/components/ui/table-controls.tsx) with keyboard-accessible header buttons, direction icons and `aria-sort`. Start a new column ascending and reverse on the next activation. Keep sorting available on narrow screens. Actions and multiline report details have no sorting control.
- **Worker tables** follow [Available Work](../../src/app/%28protected%29/%28worker%29/_components/worker-directory.tsx). Keep headers informational. Place a compact sorting selector beside a direction button with an accessible action label. Offer **Nearest first** only with an available position and hide the direction button in that mode.
- **All directories** combine filters with case-insensitive literal search. Match one phrase within any eligible value. Keep **Active** distinct from the **Inactive** badge. Support displayed timestamps and ISO dates in the application time zone. Preserve calendar-only dates. Searching must never request location access.

Authorize queries and validate inputs before reading records. Filter and sort the complete eligible set before pagination. Use a stable ID or workbook row to break ties and place missing values last where applicable. Search, filter, sort and page size changes reset to page one. **Clear filters** retains the selected ordering when valid. Preserve each directory's default ordering.

### Search limits

The database enforces scope and structured filters. Directory searches compare eligible metadata on the server and return one page. This can require scanning all eligible rows and calculating workload counts. Memory and processing time grow with the result set. Recheck performance at deployment volumes. Workbook reports stay local. Search does not combine words across separate values. SQLite text ordering uses built-in case folding for users and orders. Template sorting uses normalized name keys and joins only the latest publication to avoid binding a parameter for each template.

### Increment 6E verification

A local production build in headless Edge used an isolated database with 1,002 users, 1,001 work orders and 1,001 templates. Checks covered desktop keyboard sorting, reversing priority, resetting pagination, keeping search terms out of URLs and operating template and worker sort controls at 375 px. A regression test exercises the last page of a 1,001-template search. A synthetic workbook verified import preview issue search and status sorting. Automated tests covered results and warnings. No import was committed or email sent. Deployment capacity remains unmeasured. No reviewer-specific directory exists yet.

## Verification

Check narrow and wide viewports, long labels, keyboard navigation, errors, disabled controls and dialog scrolling. Exercise first, intermediate, last and empty pages. Verify that filtering and changing page size reset the page and that the record count remains correct. Use isolated test data for browser checks.
