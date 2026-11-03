# D1 and I5 source reconciliation

Reconciled in the consolidated checkout. This is source reconciliation, not integrated-build or staging acceptance. No test, build, Cloud, runtime, browser, or deployment action was run for this reconciliation.

## Sources

- D1 candidate `ff0d4ec2877be4a14e657f00453ef4f6aaa482b3`; Gateway base `548bc7f802df0d7c4b849f2e9ae4a85376603ffc`; Topology base `465c5b74ef28ebb22efd95ff68f456d913bb4438`.
- I5 Ledger `f86c44ffb12efeffa08bbedd48aa6d777282cc8a` (merge base `0db5eeb014fee99d6e0f20a4e26450463f6219fd`), Alerts `5f11948b33bc090cba740ad4b9bfa11512a9a985` (base `786ec000808b5f3af200cc49306e81321197d24b`), IAM `fbf34e4e224cec575e72c1678485ea45ee84c10e` (base `4bafc5ee2e9571a9fb33e83b9648b53437b80e42`), Gateway `548bc7f802df0d7c4b849f2e9ae4a85376603ffc` (base `49de4ce1af5b4c738db9c3d7a47c3fdb4cbb42d8`), Web `7c7cac4d6c9630d203fe7545b5c5501ef20c2e31` (base `38b53e3b471d5142fce0040e4d87e12f78b01f07`).

## D1 paths

Candidate overlays applied or reconciled; already present paths retained. Conflicts were resolved in the working tree.

### Applied

- `services/api-gateway/src/api-domain.module.ts`
- `services/topology/src/models/camera-calibration-readiness.model.ts`
- `services/topology/src/modules/shared-domain-imports.ts`
- `services/topology/src/modules/site-operator-fact-configuration.module.ts`
- `services/topology/src/services/camera-calibration-assignment-readiness.mongo.spec.ts`
- `services/topology/src/services/tenant-purge.service.spec.ts`
- `services/topology/src/services/tenant-purge.service.ts`
- `services/topology/src/domains/topology/topology.service.spec.ts`

### Already present

- `services/api-gateway/src/api/service-clients/service-clients.controller.ts`
- `services/api-gateway/src/common/measurement-work-header.spec.ts`
- `services/api-gateway/src/common/measurement-work-header.ts`
- `services/api-gateway/src/api/topology/camera-calibration-readiness.controller.spec.ts`
- `services/api-gateway/src/api/topology/camera-calibration-readiness.controller.ts`
- `services/topology/src/services/runtime-config-device-identity.source.ts`
- `services/topology/src/services/site-operator-fact-configuration.service.spec.ts`
- `services/topology/src/services/site-operator-fact-configuration.service.ts`
- `services/topology/src/services/topology-reference-validation.service.spec.ts`
- `services/topology/src/services/topology-reference-validation.service.ts`

### Manually reconciled

- `services/api-gateway/src/dto/service-client.dto.ts`
- `services/api-gateway/src/api/service-clients/service-clients.service.spec.ts`
- `services/api-gateway/src/api/service-clients/service-clients.service.ts`
- `services/api-gateway/src/api/topology/ai-rule-measurements.controller.spec.ts`
- `services/api-gateway/src/api/topology/ai-rule-measurements.controller.ts`
- `services/api-gateway/src/api/topology/ai-rule-measurements.service.spec.ts`
- `services/api-gateway/src/api/topology/ai-rule-measurements.service.ts`
- `services/api-gateway/src/api/topology/camera-calibration-readiness.service.spec.ts`
- `services/api-gateway/src/api/topology/camera-calibration-readiness.service.ts`
- `services/api-gateway/src/api/topology/measurement-work-gateway.client.spec.ts`
- `services/api-gateway/src/api/topology/measurement-work-gateway.client.ts`
- `services/topology/src/services/camera-calibration-readiness.service.spec.ts`
- `services/topology/src/services/camera-calibration-readiness.service.ts`
- `services/topology/src/services/derived-measurement-configuration.service.spec.ts`
- `services/topology/src/services/derived-measurement-configuration.service.ts`
- `services/topology/src/domains/topology/topology.service.ts`

## I5 paths

The qualified feature was reconciled with existing I4 and other pack behavior, including source present in the earlier native baselines.

### Applied

- `services/operations-ledger/src/common/internal-tcp-client.ts`
- `services/operations-ledger/src/domain/operations-ledger-compatibility.mongo.spec.ts`
- `services/operations-ledger/src/domain/operations-ledger-domain.mongo.spec.ts`
- `services/operations-ledger/src/models/operations-ledger-event.model.ts`
- `services/operations-ledger/src/models/operations-ledger-settings.model.ts`
- `services/operations-ledger/src/operations-ledger.module.ts`
- `services/operations-ledger/src/services/ledger-fact-dispatcher.spec.ts`
- `services/operations-ledger/src/services/ledger-fact-dispatcher.ts`
- `services/alerts/src/domains/alerts/alerts.controller.ts`
- `services/alerts/src/domains/alerts/alerts.service.spec.ts`
- `services/alerts/src/domains/alerts/alerts.service.ts`
- `services/alerts/src/models/alerts-incident-journal.model.ts`
- `services/alerts/src/modules/alerts-core.module.ts`
- `services/alerts/src/services/alerts-incident-journal.service.ts`
- `services/alerts/src/services/alerts-ledger-facts.service.spec.ts`
- `services/alerts/src/services/alerts-ledger-facts.service.ts`
- `services/alerts/src/services/alerts-triage.service.spec.ts`
- `services/alerts/src/services/alerts-triage.service.ts`
- `services/alerts/src/services/alerts-workspace.mongo.spec.ts`
- `services/alerts/src/services/alerts-workspace.store.ts`
- `services/iam/src/domain/iam.service.ts`
- `services/iam/src/iam.controller.spec.ts`
- `services/iam/src/iam.controller.ts`
- `services/api-gateway/src/api/iam/iam.controller.spec.ts`
- `services/api-gateway/src/api/iam/iam.controller.ts`
- `services/api-gateway/src/api/iam/iam.service.spec.ts`
- `services/api-gateway/src/api/iam/iam.service.ts`
- `services/api-gateway/src/api/operations-ledger/operations-ledger.schemas.ts`
- `services/api-gateway/src/api/operations-ledger/operations-ledger.workspace.controller.spec.ts`
- `apps/web/components/operations-ledger/operations-ledger-workspace.tsx`
- `apps/web/lib/operations-ledger.ts`
- `apps/web/lib/operations-ledger-decision.spec.ts`
- `apps/web/components/alerts/incident-event-history.tsx`
- `apps/web/components/alerts/incident-event-history.spec.tsx`

### Manually reconciled

- `services/operations-ledger/src/contracts/operations-ledger-command-contracts.spec.ts`
- `services/operations-ledger/src/domain/operations-ledger-domain.service.spec.ts`
- `services/operations-ledger/src/domain/operations-ledger-domain.service.ts`
- `services/operations-ledger/src/operations-ledger-command.controller.ts`
- `services/operations-ledger/src/operations-ledger.service.spec.ts`
- `services/operations-ledger/src/operations-ledger.service.ts`
- `services/alerts/src/app.service.rule-episode-isolation.spec.ts`
- `services/alerts/src/app.service.ts`
- `services/iam/src/domain/iam.authorization.scope.spec.ts`
- `services/api-gateway/src/api/operations-ledger/operations-ledger.controller.ts`
- `services/api-gateway/src/api/operations-ledger/operations-ledger.service.spec.ts`
- `services/api-gateway/src/api/operations-ledger/operations-ledger.service.ts`
- `apps/web/tests/e2e/operations-ledger-ui.spec.ts`

## Preservation and review boundaries

- D1 Gateway retains the existing U1 batch and crossing paths while adding assigned-frame routing; existing service-client validation and topology sync behavior remain alongside the D1 admission checks.
- Alerts retains the existing I4 source-association behavior and its tests while adding the I5 verified owner-fact timeline and transaction path.
- Ledger task read and write paths share the qualified policy and transition evaluator. A normalized byte comparison found all qualified Ledger source files identical except the command-contract spec, which keeps a non-brittle containment assertion. The Gateway Operations Ledger source differs only in an existing workspace controller spec; qualified IAM source and all six leased Web files match their respective qualified sources after line-ending normalization.
- Shared contracts are owned and reconciled separately by the coordinator; this change does not edit them. Source consistency across the combined branch and its full runtime behavior still need the authorized integrated Cloud checks and product assertions. Original staging and rollback assertions are not established by this document.
- Merge receipts and original conflict material are in `artifacts/veyviz-readiness-963d39125/i5-delivery/product-outcome/reconcile-integration/`. A scoped whitespace/conflict-marker inspection passed; this is not compilation or a product test.
