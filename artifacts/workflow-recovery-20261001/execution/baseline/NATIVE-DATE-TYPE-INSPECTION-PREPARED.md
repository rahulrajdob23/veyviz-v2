# Native BSON date-type inspection

`native-date-type-inspection.cjs` is prepared for a root-owned serial launch. It has not connected to MongoDB or queried these collections.

The runner reads only the four named immutable receipts, verifies their success markers, and derives tenant predicates from those receipts. For A07 it also checks that the summary receipt's Analytics database agrees with the current `ANALYTICS_DEFAULT_DATABASE` source value. It inspects at most 100 documents per tenant and collection, emits type counts for that bounded sample, and retains only three `_id`/date-type/epoch rows per collection. Each aggregate is capped at five seconds and projects no business payload fields.

The planned inspection scopes are:

- A07 and summary admission: the configured Analytics database, with each receipt's own tenant; `camera_calibrations` (`createdAt`, `updatedAt`, `publishedAt`, embedded `frame.capturedAt`), `camera_calibration_frames` (`capturedAt`, `createdAt`), `camera_calibration_readiness` (`checkedAt`, `appliedAt`, `receivedAt`), and `perimeter_events` (`tsDate`). Summary admission additionally checks `reportRuns.frozenAt`.
- LPR-to-Reports admission: its receipt-named isolated database and tenant; `lpr_outbox_events` (`occurredAt`, `nextAttemptAt`, `publishedAt`) and `reportRuns.frozenAt`.
- LPR recovery conflicts: no collection query. Its retained receipt names an isolated database but omits the tenant ID that its runner generated, so the inspection fails closed instead of scanning that database. The omitted tenant manifest also prevents checking `lpr_outbox_events` and `lpr_analytics_summary_facts.receivedAt` for that proof.

Collection names and fields were checked against the source audit and schemas: `camera-calibration.model.ts`, `camera-calibration-frame.model.ts`, `camera-calibration-readiness.model.ts`, `perimeter-event.model.ts`, `report-run.model.ts`, `lpr-outbox.schemas.ts`, and `lpr-analytics-summary-fact.model.ts`. No source files or retained receipts are modified. On launch, the runner writes a new unique `wx` JSON receipt; it performs no Mongo writes, index creation, or cleanup.

Root actual execution completed for all four scopes in `native-date-type-inspection-2026-10-02T15-10-15.110Z-baf1d16f-37ff-42eb-af78-4dd4b16eb324.json`. All inspected present Date fields were BSON Date; no numeric date values found. Optional missing fields remain missing. The earlier three-scope receipt is retained. Root bound recovery using exactly one source-declared `fixture-decisions-<uuid>` tenant from the native visit owner inside the receipt-owned isolated UUID database, projected no business fields, and then used exact tenant predicates for both collections. Ambiguous binding fails closed. This supersedes the prepared skip above.

Initial preflight failed because the summary receipt uses `checks[].passed`, whereas recovery uses `checks[].pass`; root corrected only the summary key and preserved the exact initial runner. The current named-date reproof for scheduler remains independent. This audit adds type evidence, not new workflow or full-family acceptance.
