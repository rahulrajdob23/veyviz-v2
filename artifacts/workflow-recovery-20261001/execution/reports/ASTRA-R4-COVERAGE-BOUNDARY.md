# R4 historical coverage boundary — Astra medium

2026-10-02. Bounded read-only review. No code, tests, deployment or sends; host memory constraint respected.

## Decision

No reviewed existing field proves 84 complete historical local-calendar days. Keep product forecast status unavailable with a typed coverage-authority diagnostic until the authenticated Alerts owner supplies justified event-time coverage at the same frozen revision as the history.

An isolated controlled 84-day fixture with an explicit fixture coverage manifest can prove the algorithm plus actual owner/Reports integration. It cannot establish real tenant coverage, enable product forecasts, or prove that the deployed owner supplies completeness authority.

## Existing source and its precise limits

- services/alerts/src/models/alerts-incident-journal.model.ts: journal rows have revision, sourceEventId and occurredAt; cursor has tenantId and revision only. There is no authoritative historical coverage start/end.
- services/alerts/src/models/alerts-incident-change.model.ts: detection changes have revision and before/after facts; cursor has tenantId and revision only. No event-time retention/coverage bounds.
- services/alerts/src/services/alerts-incident-changes.service.ts:165 and journal service:169 set retainedFromRevision to 1 for a nonempty feed. This is a change-sequence boundary, not the first complete event-time day. Page gap checks are useful but cannot manufacture historical acquisition/retention coverage.
- Changes service readSnapshot, lines 225–317, pins the owner revision in a Mongo snapshot and sets baselineComplete when there is no overflow and every retained Alert row is linked to an incident. That proves the retained snapshot is representable by linked detections. It does not prove that older alerts were never expired, discarded or absent before journaling began.
- No expiry index in the reviewed journal/change model establishes the opposite: absence of a declared TTL is not proof against earlier deletion/import gaps or missing historical capture.
- Reports incident facts schema fixes detection_event_time and freezes baselineComplete/revision; prior ASTRA-R3-R4-METHODOLOGY-RULING.md requires 84 complete local days and says absent rows become zero only with completeness authority.

Oldest event timestamp, newest event timestamp, database creation time, number of returned rows, all-pages-read, a high revision, a complete-looking series and all-zero observations are insufficient substitutes. Authenticated transport establishes who answered, not that their completeness claim is supported.

## Smallest product-source addition

Extend the existing authenticated owner snapshot/history response with an optional typed coverage descriptor, tied to its throughRevision and the exact tenant/site/historical scope. Reuse the existing source version and scope fields rather than creating a new service. Minimum semantic content:

- metric identity: accepted owner detection facts, not real-world activity or camera uptime;
- one guaranteed contiguous event-time interval [completeFrom, completeThrough), or explicitly declared disjoint complete intervals if gaps must be represented;
- basis/provenance for the guarantee and its owner revision; absent/unknown coverage remains absent/unknown;
- scope identity sufficient to establish the same historical site/camera selection as the requested facts, rather than today's topology alone.

For the first implementation, a single contiguous interval is sufficient: forecasts remain unavailable when any of the requested 84 full local-day intervals lies outside it. Day boundaries are calculated in the frozen report timezone, including 23/25-hour DST days. Do not demand per-day database rows when one genuinely authoritative interval covers them.

The descriptor needs actual owner evidence behind it. Minimal durable storage can extend the existing owner cursor/checkpoint with coverage metadata ONLY if the owner also establishes and maintains its invariant: known baseline or verified import, complete subsequent journal mutation coverage, retention gaps narrowing coverage, and captured correction/deletion state at the response revision. An optional response field filled from oldest-row/minimum-date/config alone is not authority. Do not retroactively assert a historical start absent evidence. New tracking may begin from a defensible checkpoint and accumulate coverage naturally; no backfill is authorized by this ruling.

Clarify finality rather than overpromise it: coverage may mean all committed owner detection facts as of revision R, allowing later corrections in new report runs. That is appropriate to the frozen-report contract. It does not prove all late-arriving external detections have arrived, or that camera outages contained zero real-world detections. If the product intends a finalized-event-time guarantee beyond committed-owner completeness, an ingestion lateness/watermark authority is additionally required. Do not silently expand the forecast's claim.

Corrections/deletions must be applied at the same revision. A legitimate correction/retraction changes the as-of fact set; a retention purge without a recoverable fact archive breaks coverage. Freeze the coverage descriptor with forecast inputs so a later owner change cannot alter an old report.

## Controlled fixture boundary

Create/use only an authorized isolated fixture scope, with a manifest of exact 84-day local boundaries, expected sourceEventIds/incident memberships, intentionally empty complete days, timezone and declared fixture coverage. Feed actual owner create/observe and mutation paths where possible, then read through the authenticated owner adapter/projection under one revision. A test-provided coverage seam must be named explicitly as synthetic, not attributed to an implemented owner capability. Golden fixture counts come from an independent manifest, not from the function being verified.

This can prove source identity, complete fetch under the fixture's declared universe, correction/delete handling, day bucketing, zero-day materialization, frozen revision/coverage, deterministic forecast and render integration. Real-tenant coverage remains unproved and unavailable.

## Required gates (not run)

1. Missing owner coverage with baselineComplete=true still yields unavailable; empty/all-zero/all-pages-read input does not bypass the gate.
2. Exact 84 complete local days pass; an uncovered first/last day, interior gap, partial current day, scope mismatch or revision mismatch fails.
3. DST 23/25-hour days use calendar boundaries, not 84 fixed 24-hour durations.
4. Correction/delete/retention-loss tests distinguish a revised authoritative fact set from missing retained history and update availability accordingly.
5. Controlled real-owner fixture agrees with independent manifest; old frozen run remains unchanged after later corrections/coverage movement.
6. Authenticated owner response integration proves coverage provenance is supplied by the owner; a caller/body/config cannot inject completeness.

No speculative service, fake detection, permissive fallback or unreviewed historical backfill is required. Continue the typed adapter and unavailable diagnostics now; product forecast activation waits for actual owner coverage evidence.
