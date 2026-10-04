# Dashboard / Alerts second batch: prepared, unrun

The initial real staging receipt remains failed for three checks. Its bytes, fixture manifest, wrapper and harness are preserved in `initial-batch-failure/`. Initial public IDs are already deduplicated and cannot prove a fresh socket broadcast on recovery. No staging request, browser launch, or product edit was made while preparing this batch.

The second batch uses the same isolated `gated-community` site/floor/zone/camera authority and a distinct custom type `workflow-owner-20261002-fde507d6-alerts-second`. Stable event IDs end in `alerts-second-event-1` and `alerts-second-event-2`; their exact bodies and timestamps are saved before execution in `owned-alert-manifest-second.json`. Its receipt is `staging-connected-second.json`. Existing first-batch files are not overwritten by this mode.

The existing exact cold type policy gate remains mandatory before every create/replay: owned site/camera scope, empty WhatsApp/email/severity recipient arrays, no watchlist input, remap, schedule or threshold override. Missing/altered policy refuses writes. Only exact prepared custom-type and event POST bodies are permitted. No deployment, shared type modification, scheduled send, provider delivery or unrelated record mutation is included.

Source diagnoses and bounded oracle repairs:

- `services/api-gateway/src/ws/realtime-ws.service.ts:245` reads the internal `kind` envelope and broadcasts its `payload`. The browser parser now accepts only the direct owned ID/type/camera tuple on `/ws/alerts`. Both IDs must actually be created during this run; existing IDs never count as initial-broadcast proof.
- `services/api-gateway/src/api/analytics/analytics.service.ts:490` merges actual Alerts detection stats scoped by `agentId`; the owner matches that ID against agent or floor. The default time range is the owner's current event-time day, with all listed severities. The oracle reads the actual owner `from/to`, queries complete scoped event membership, and compares independently computed category count. `AppService.stats` defaults `floorName` to `floorId`, and the Gateway preserves that label. The selector uses the exact owner floor-ID-derived label, not an assumed hydrated Topology name. Numeric actual/expected and only owned floor metadata are retained even on failure. Both batches can contribute to the aggregate; two new owned detections are checked separately and do not replace the aggregate expected count.
- `apps/web/app/[locale]/alerts/page.tsx:2286` opens the Sheet for the loaded linked alert and renders its resolved type label and camera metadata. The cold check waits for the actual scoped alert-ID response, verifies exact owned ID/type/camera, then checks the single visible dialog, camera, bounded title, Escape and retained explicit URL identity. A missing dialog remains a failure; custom type label presence is not substituted for ownership proof. No raw customer body, WebSocket frame, ticket, credential or unrelated UI text is retained.

Prepared root-only serialized command:

```powershell
rtk proxy powershell -NoProfile -File artifacts/workflow-recovery-20261001/execution/dashboard-alerts/run-staging-connected.ps1 -SecondBatch
```

This command performs the explicitly selected isolated staging writes. It was not launched during preparation. Syntax was checked only. Existing matrix-family limitations in `PREPARED.md` remain; this batch cannot prove the excluded queue-threshold type, inference, native device, viewer roles, retention, DST or provider delivery.
