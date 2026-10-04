# AI03 supported legacy correlation group — prepared, not run

Root serial command from repository root:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/ai-sync/ai03-correlation-group-real-mongo.cjs
```

Requires current compiled Topology/shared/contracts, root dependencies and retained Mongo replica set `127.0.0.1:51469`. No Analytics/DeviceIdentity/server bootstrap is required. No launch, syntax check, test or build was performed during preparation.

The runner calls actual `CameraCalibrationFramesService.create`, legacy `CameraCalibrationsService.saveDraft/publishDraft`, `AiRuleCriteriaService.activateRevision` twice, then actual legacy save/publish again. It omits canonical `drawingRuleSet` deliberately: canonical V2 publishes the complete set in one calibration event and does not imply legacy criterion rows. The owner legacy rebind path (`camera-calibrations.service.ts:304–319`, `ai-rule-criteria.service.ts:215–273,290–328`) emits two old-criterion tombstones, two rebound criterion upserts and the calibration upsert in its real transaction. `TopologySyncOutboxService.withTransaction` assigns the owner correlation ID; the harness never seeds events or calls append methods directly.

A fresh Mongo connection independently reads the retained batch and creates actual `TopologySyncService`. It requires one nonempty correlation ID across at least two events, checks the exact five expected owner events and version membership, then compares nominal-limit1 changes with every stored event field/payload/tombstone. Exact replay and resumed empty tail are also required. `topology-sync.service.ts:180–198` completes the tail correlation group. Initial site/camera store rows and header-only PNG are explicit fixture seams; no media decode, Gateway admission or external worker application is claimed.

UUID databases remain retained. UUID-named receipts preserve failures separately from the latest JSON. Source, compiled-module and harness SHA256s are captured in the receipt, including shared criteria/calibration source schemas. Failures retain a bounded stage and sanitized error. This is prepared owner-group evidence, not complete AI03 acceptance.

Prepared source SHA256s (runtime receipts capture actual executed source/dist/harness hashes again):

| Source under `services/topology/src/services/` | SHA256 |
| --- | --- |
| `camera-calibrations.service.ts` | `1e28097c238feae0177d15205a03f52fdc3d659fa65a7e43429d3eae3f173c06` |
| `ai-rule-criteria.service.ts` | `d6aafb08f5711582aa069ae682bf89585fcf6a2695903bee591387c30bf4617f` |
| `topology-sync-outbox.service.ts` | `0e1a8bac0a965a99de2b16c64c5dc4217c4995ec1bf20a4e480f66e38bf3dc09` |
| `topology-sync.service.ts` | `8f07d9610e91fe92b008c32f6d07ced3a3d2118dabc972b2680e26122ab817be` |
