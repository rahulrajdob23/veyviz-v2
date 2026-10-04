# R05 native owner / cold-read preparation

Prepared on 2026-10-03 for the R05 acceptance row. This is source and receipt tracing only: no runtime was launched, no database was changed, and no owner response was mocked.

## Acceptance oracle

R05 requires Watchlist profile inventory and profile changes to remain distinct from period matches, plus Forensics job outcomes. Current inventory must be labelled as a capture-time, tenant-wide view; period activity must be tied to the selected cameras and half-open `[from,to)` window. Aggregate output must contain no profile names, image data, person IDs, search IDs, task IDs, or result payloads.

## Actual owner behavior found

- `WatchlistDomainService.reportSummary` authenticates the internal token, parses the shared owner request, resolves the selected site/camera scope through real Topology, then calls `WatchlistStore.summarizeReportScope` and validates `watchlistReportSummarySchema`.
- The Watchlist owner currently returns `profiles.total` from the active tenant profile collection with `basis: current_tenant_profile_inventory`, `attribution: tenant_wide`, capture time, and no `dataThrough`. It separately counts distinct retained match IDs in `[from,to)` by decision category and selected camera. Match coverage is partial for a nonempty camera scope because there is no completeness watermark.
- There is no profile-change field in `watchlistReportSummarySchema` or `summarizeReportScope`. Profile changes are available through the separate Redis-backed `listChanges` feed; that feed returns full change records rather than an aggregate. Current `updatedAt` values cannot establish a complete change history and do not count deletions. R05’s literal “profile changes” oracle therefore has no current aggregate source.
- `ForensicsStore.getSiteSummary` reads actual PostgreSQL search/task/result rows, filtering by tenant, site, selected cameras, and `created_at >= from AND created_at < to`. It returns search and task status counts, completed-with/without-results, result count, and retained-row bounds; it marks retained coverage incomplete and emits no search/task/result identifiers.
- `readSiteReportFacts` calls the native `watchlist.report_summary` and `forensics.report.site-summary` owners, validates exact scope and counter reconciliation, and emits Watchlist profile inventory separately from period match counts. Forensics counts remain separate from Watchlist activity.

## Existing native evidence and alignment limit

`reports-real-owners.json` is an actual read-only Reports/Topology/Watchlist owner pass over its retained Mongo fixture. It reports current tenant-wide profile inventory `3` and period match categories `2 matched / 1 below-threshold / 1 indeterminate / 1 unknown`, with the selected site and two camera references over `[100,200)`. Its Forensics owner is deliberately unavailable, so it is not R05 completion evidence.

`forensics-real-pg-journey.json` is a separate real PostgreSQL/Nest workflow pass with tenant `tenant-a`, site `site-a`, camera `resource-a`, and actual queued/running/error/done task transitions. It uses a different run-owned PostgreSQL database and a different retained Mongo database from the Reports fixture; it does not contain a Reports cold summary, and its receipt does not record `getSiteSummary` counts. Combining the two receipts would not prove one aligned scope/window.

The next R05 execution needs one isolated Reports read path where the actual Watchlist owner and actual PostgreSQL Forensics owner are both queried for the same tenant/site/camera/window, followed by a fresh owner/store connection for the cold read. Use real owner methods and existing native transports; retain only aggregate outputs and before/after database hashes/counts. The period window must include actual fixture timestamps, and the report must preserve the Watchlist inventory’s tenant-wide attribution. Keep the existing two receipts immutable.

## Exact source/receipt fingerprints reviewed

```text
ea80f4fc3f1ba9629b62e77c968de76fc0f5f6ca22debd41d9d68c8325e93787  services/watchlist/src/domains/watchlist/watchlist.service.ts
c5b505f627a05ab1d353ae6b091adb383771c0cfa9e924bdc8b4787f90ca98ee  services/watchlist/src/services/watchlist.store.ts
9ce5c2656a7f35e9a5eb13865d58b4093d5fb2af2948c6a59f9543a1d0fa7815  services/forensics/src/services/forensics.store.ts
d09d39b4f0e6734cf74edc65d42c44aab6aed2dc2a052fa31787b5996e732838  services/reports/src/services/report-site-facts.ts
1020a11fe6a3ca6ddbc1fcfac8e6b90f685455424e8ffcada2287a86bb57037c  execution/reports/reuse-real-owners.cjs
5408bb42bb884ccba23144f6bc27ac42f3c036d70fbe798b710cbcd450f8cf0f  execution/reports/reports-real-owners.json
49a59a9b80c5f51443fca3bb0bee4c44986596e23ab04160e4b8b07a7f60a94c  execution/owners/forensics-real-pg-journey.json
```

R05 remains unexecuted. This note is preparation evidence only, not a pass claim.
