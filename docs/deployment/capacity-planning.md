# Sizing a Workforce installation

## Starting estimates for one application host

**These examples are unbenchmarked planning estimates.** They assume one Workforce process, routine interactive work and occasional reports or bulk transfers. The user counts describe assumed demand. No minimum hardware or maximum supported user count has been established.

| Resource                    | Small installation         | Medium installation |
| --------------------------- | -------------------------- | ------------------- |
| Registered accounts         | Up to 25                   | Up to 100           |
| Simultaneously active users | 5                          | 20                  |
| CPU cores                   | 2–4                        | 4–8                 |
| Host RAM                    | 8 GB                       | 16 GB               |
| Initial SSD allocation      | 50 GB                      | 100 GB              |
| Database                    | Local SQLite or PostgreSQL | PostgreSQL          |

**Add [evidence storage](#estimate-persistent-storage) and backups separately.** Check that the base disk covers the selected OS, releases, logs, local database and working space. Size any remote database host separately. Check the [reporting allowance](#choose-a-host-and-database) within the RAM budget. Increase resources if the OS, local database and normal workload leave insufficient headroom.

Choose the closer example by peak activity. A site with 25 accounts signing in together exceeds the small example's concurrency assumption. Frequent parallel reports or imports also warrant a site-specific review. A [measurement plan](capacity-verification.md) is available if observed demand justifies benchmarking.

## What consumes resources

| Operation                                                                                                                | Current behavior                                                                                                                                      | Sizing implication                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Password operations](../../src/lib/auth/password.ts)                                                                    | The shared guard admits two operations. Argon2id uses 64 MiB per configured hash.                                                                     | Two simultaneous hashes account for about 128 MiB of working memory before other costs. Measure shift-start login timing separately from normal activity.                                                                                   |
| [Directories](../../src/lib/work-orders/directory.ts) and [dashboard](../../src/lib/dashboard/overview.ts)               | Some directory paths filter matches before slicing a page. Dashboard summaries depend on the underlying population.                                   | Compare narrow and broad filters, active workloads and long histories. Page size alone cannot predict query cost.                                                                                                                           |
| [Protected writes](../../src/lib/write-transaction.ts)                                                                   | The helper retries recognized conflicts twice after 25 and 50 ms waits. PostgreSQL uses serializable transactions here.                               | Track waiting time and consistent outcomes. Delays exclude transaction time. SQLite serializes writers.                                                                                                                                     |
| [Evidence](../features/work-order-execution.md)                                                                          | Up to 10 MiB per file, subject to field limits. Uploads reserve a buffer up to the allowed size. Downloads read and verify private files.             | Include overlapping transfers, disk throughput, proxy buffers and VPN upload speed.                                                                                                                                                         |
| [User](../features/bulk-user-import.md) and [order](../features/bulk-work-order-import.md) imports                       | 100 nonempty rows, 1 MiB compressed, 10 MiB expanded and 128 archive entries per workbook.                                                            | Parsing and previews add memory. Account provisioning and delivery affect completion time.                                                                                                                                                  |
| [Operational register](../../src/lib/work-orders/register.ts)                                                            | Provisional 10,000-row cap. Details are fetched in groups of 500 with a 30-second read transaction timeout. Workbook generation follows in memory.    | The timeout covers the read transaction only. Compare short and long histories at equal row counts. The [import-compatible export](../features/work-order-export.md) has separate limits.                                                   |
| [PDF queue](../../src/lib/work-orders/report/pool.ts)                                                                    | Two active jobs, 25 total including waiting jobs. Additional requests receive HTTP 429. The route signals cancellation after 60 seconds.              | Waiting consumes part of the time budget. Allow at least 90 seconds initially at the proxy. Observe queue delays separately where available.                                                                                                |
| [PDF attachments](../../src/lib/work-orders/report/model.ts) and [rendering](../../src/lib/work-orders/report/worker.ts) | Up to 25 originals, 10 MiB each and 50 MiB combined. Image input limit 40 million pixels. Prepared previews up to 30 MiB and final PDF up to 100 MiB. | Budget for decoding and intermediate buffers. A valid collection of individual uploads can still exceed report limits. Check the [template sizing example](../features/completed-work-order-pdf.md#development-assumption-for-attachments). |

## Choose a host and database

The [earlier Windows PDF experiment](../features/completed-work-order-pdf.md) recorded about 1 GiB process RSS for 25 simultaneous requests with 50 MiB of evidence per report. Retain the existing **2 GiB additional reporting headroom** as a provisional planning allowance. It is neither a total server specification nor a measured Linux requirement.

For a first estimate combine the OS and proxy working set, local database needs, peak application memory without reporting, reporting allowance and an operator-selected reserve. Replace the application estimate with a measured mixed-workload peak once available. Avoid adding PDF memory twice or counting worker threads separately from process RSS. Check available memory, paging and CPU alongside response times before selecting a host.

Use [local SQLite or PostgreSQL](databases.md) according to storage and write demand. Compare PostgreSQL when concurrent writes cause delays. Budget remote database CPU, disk and connection capacity separately, including network latency and TLS. The [adapter settings](../../src/lib/env.ts) do not specify a pool maximum. Confirm effective limits on the installed stack and reserve database connections for administration and backups. Measure connection use before tuning.

## Estimate persistent storage

For each order, count new file bytes retained across all attempts. Count a reused file once. Include replacements retained in historical submissions. If only final attachments are known, measure the additional historical bytes on a representative sample.

**New evidence in GiB = orders per operating day × operating days × average retained MiB per order ÷ 1,024.**

| Orders per day | Retained MiB per order | Growth over 250 operating days |
| -------------- | ---------------------- | ------------------------------ |
| 20             | 2                      | 9.8 GiB                        |
| 100            | 5                      | 122.1 GiB                      |
| 500            | 5                      | 610.4 GiB                      |
| 1,000          | 10                     | 2,441.4 GiB (2.38 TiB)         |

Add existing usage, projected database growth, journals or WAL, logs, release copies, temporary files, restore workspace and free-space reserve. Assume retained data accumulates unless an approved retention process exists. Budget [backup sets](backup-recovery.md) separately using actual archive sizes and copies retained. NAS is suitable for protected backup sets only in this deployment profile.

## Monitor and reassess

Track response percentiles by operation, busy responses, timeouts, peak memory, free space, growth per week, database waits and backup duration. Estimate days to reserve as usable free space above reserve divided by positive daily growth. Schedule expansion before that interval falls below procurement and recovery lead time. Review sustained delays, queue refusals during ordinary work, paging or missed recovery targets before adding users. Check storage and network bottlenecks before changing application limits.
