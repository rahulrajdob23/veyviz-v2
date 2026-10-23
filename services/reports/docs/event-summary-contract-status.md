# Event summary implementation status

Reports keeps a tenant-scoped incident projection and synchronizes only changes after its saved Alerts revision. Each applied create, correction, reassignment, or delete updates the detection projection and its hourly/daily buckets in the same transaction. Replays at an already-applied revision do not duplicate changes. A missing or expired cursor recovers from an Alerts-owned snapshot; incomplete baselines remain labelled partial.

For fully covered report intervals, hourly and daily summaries are read from those persisted buckets. Only partially covered edge intervals are recalculated from detections in the requested window. Site, camera, timezone, and tenant are part of the bucket selection/key, and incident IDs are deduplicated across dimension rows while detection counts are summed. Report runs freeze the exact selected facts and source cursor, so rerunning the same report key returns its original figures.

## Source evidence

- `services/alerts/src/services/alerts-incident-journal.service.ts` owns the revisioned change page, pinned high-watermark, gap detection, and reset signal.
- `services/alerts/src/app.service.ts` writes alert, incident link, revision, and immutable change event together. Change events include before/after facts for correction, reassignment, and deletion.
- `services/reports/src/services/report-incident-projection.service.ts` advances from its persisted tenant cursor, applies each page transactionally, and atomically maintains timezone-specific buckets.
- `services/reports/src/services/report-incident-facts.ts` defines event-derived grouped-incident semantics and local-time bucket boundaries.
- `services/reports/src/services/report-snapshots.service.ts` freezes the template, verified facts, and source cursor per `(tenantId, reportRunId)`.

## Remaining operational gaps

- Existing Alerts records without journal markers still require the tenant-scoped `backfillIncidentReadModel` repair. It has not been run against staging data; Reports correctly marks an incomplete source baseline partial until repaired.
- A lost Reports cache can rebuild from the source snapshot. A source snapshot that exceeds the owner’s recovery bound fails closed; no unsafe partial replacement is attempted.
- No staging backfill or delivery/deployment verification is claimed here. Journal retention/pruning remains unsupported until Alerts publishes a retention floor and snapshot recovery contract.
