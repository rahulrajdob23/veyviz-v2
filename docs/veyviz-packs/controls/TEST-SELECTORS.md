# Existing focused test entry points

Confirmed filenames on the baseline. Choose only entries affected by the current slice; extend the listed tests or add named missing behavioral regressions from its work order. These anchors are not a full behavioral suite or a claim that today's tests already cover the new features. The deployment receipt lists the actual committed new selectors and the distinct real staging/product action. C0/C1 are preflight/contract gates, K1 uses the signed load profile and Z1 the authoritative acceptance inventory.

## I1

- `pnpm --filter @veyviz/analytics exec jest --runInBand --runTestsByPath src/services/measurement-v2-episode.spec.ts`
- `pnpm --filter @veyviz/alerts exec jest --runInBand --runTestsByPath src/dto/rule-episode.dto.spec.ts`
- `pnpm --filter @veyviz/alerts exec jest --runInBand --runTestsByPath src/app.service.incidents.spec.ts`

## U1

- `pnpm --filter @veyviz/analytics exec jest --runInBand --runTestsByPath src/dashboard-stream/dashboard-change-relay.spec.ts`
- `pnpm --filter @veyviz/analytics exec jest --runInBand --runTestsByPath src/operator-facts/site-estimate-history-reader.spec.ts`

## U5

- `pnpm --filter @veyviz/signaling exec tsx --test src/live-projection.spec.ts`
- `pnpm --filter @veyviz/signaling exec tsx --test src/media-readiness.spec.ts`
- `pnpm --filter @veyviz/api-gateway exec jest --runInBand --runTestsByPath src/api/live/live.service.spec.ts`

## D1

- `pnpm --filter @veyviz/device-identity exec jest --runInBand --runTestsByPath src/domain/ai-worker-authority.service.spec.ts`
- `pnpm --filter @veyviz/topology exec jest --runInBand --runTestsByPath src/services/camera-calibration-readiness.service.spec.ts`
- `pnpm --filter @veyviz/topology exec jest --runInBand --runTestsByPath src/services/derived-measurement-configuration.service.spec.ts`

## D2

- `pnpm --filter @veyviz/redis-publisher-bridge exec jest --runInBand --runTestsByPath src/redis-publisher-bridge.spec.ts`
- `pnpm --filter @veyviz/analytics exec jest --runInBand --runTestsByPath src/services/measurement-v2.service.spec.ts`

## D3

- `pnpm --filter @veyviz/analytics exec jest --runInBand --runTestsByPath src/services/analytics-redis-retry.spec.ts`
- `pnpm --filter @veyviz/analytics exec jest --runInBand --runTestsByPath src/operator-first/exact-crossing-consumer.spec.ts`

## D4

- `pnpm --filter @veyviz/analytics exec jest --runInBand --runTestsByPath src/services/measurement-v2-evaluator.spec.ts`
- `pnpm --filter @veyviz/analytics exec jest --runInBand --runTestsByPath src/services/measurement-v2-sweep.spec.ts`

## I2

- `pnpm --filter @veyviz/analytics exec jest --runInBand --runTestsByPath src/services/analytics-queries.measurement-v2.spec.ts`
- `pnpm --filter @veyviz/alerts exec jest --runInBand --runTestsByPath src/app.service.incident-analytics.spec.ts`

## I3

- `pnpm --filter @veyviz/alerts exec jest --runInBand --runTestsByPath src/incident-grouping.spec.ts`
- `pnpm --filter @veyviz/alerts exec jest --runInBand --runTestsByPath src/services/alerts-incident-journal.service.spec.ts`

## I4

- `pnpm --filter @veyviz/alerts exec jest --runInBand --runTestsByPath src/notification.service.replay.spec.ts`
- `pnpm --filter @veyviz/alerts exec jest --runInBand --runTestsByPath src/app.service.create-redrive.spec.ts`
- `pnpm --filter @veyviz/mobile-experience exec jest --runInBand --runTestsByPath src/services/alert-fact-push.integration.spec.ts`

## I5

- `pnpm --filter @veyviz/operations-ledger exec jest --runInBand --runTestsByPath src/contracts/operations-ledger-command-contracts.spec.ts`
- `pnpm --filter @veyviz/alerts exec jest --runInBand --runTestsByPath src/services/alerts-triage.service.spec.ts`

## U2

- `pnpm --filter @veyviz/api-gateway exec jest --runInBand --runTestsByPath src/ws/dashboard-stats-subscriptions.spec.ts`

## U3

- `pnpm --filter @veyviz/web exec jest --runInBand --runTestsByPath components/dashboard/hub-dashboard.spec.ts`

## U4

- `pnpm --filter @veyviz/web exec jest --runInBand --runTestsByPath components/drawing/DrawingRuleSetEditor.validation.spec.ts`
- `pnpm --filter @veyviz/web exec jest --runInBand --runTestsByPath components/alerts/workspace/workspace-state.spec.ts`

## E1

- `pnpm --filter @veyviz/forensics exec jest --runInBand --runTestsByPath src/workers/forensics-dispatch.worker.spec.ts`
- `pnpm --filter @veyviz/recordings exec jest --runInBand --runTestsByPath src/services/recording-export.worker.spec.ts`

## E2

- `pnpm --filter @veyviz/reports exec jest --runInBand --runTestsByPath src/services/report-incident-projection.mongo.spec.ts`
- `pnpm --filter @veyviz/reports exec jest --runInBand --runTestsByPath src/services/report-snapshots.service.spec.ts`

## E3

- `pnpm --filter @veyviz/topology exec jest --runInBand --runTestsByPath src/services/drawing-revisions.service.spec.ts`
- `pnpm --filter @veyviz/analytics exec jest --runInBand --runTestsByPath src/services/measurement-v2-capabilities.spec.ts`

## D5

- `pnpm --filter @veyviz/analytics exec jest --runInBand --runTestsByPath src/services/measurement-v2-analytics-read.spec.ts`
- `pnpm --filter @veyviz/operations-ledger exec jest --runInBand --runTestsByPath src/domain/tenant-purge.service.spec.ts`

## J1

- `pnpm --filter @veyviz/topology exec jest --runInBand --runTestsByPath src/services/camera-calibrations.service.spec.ts`

## J2

- `pnpm --filter @veyviz/forensics exec jest --runInBand --runTestsByPath src/workers/forensics-dispatch.worker.spec.ts`

## J3

- `pnpm --filter @veyviz/lpr exec jest --runInBand --runTestsByPath src/domains/lpr-recognition-materializer.service.spec.ts`

## J4

- `pnpm --filter @veyviz/alerts exec jest --runInBand --runTestsByPath src/services/alerts-triage.service.spec.ts`

## J5

- `pnpm --filter @veyviz/reports exec jest --runInBand --runTestsByPath src/services/report-business-analysis.spec.ts`
- `pnpm --filter @veyviz/reports exec jest --runInBand --runTestsByPath src/services/report-forecast.spec.ts`

## M1

- `pnpm --filter @veyviz/mobile run test:render --runTestsByPath tests/render/v2/home-navigator.render.test.tsx`
- `pnpm --filter @veyviz/mobile exec node --test src/redesign-v2/navigation/notificationTapListener.contract.test.mjs`

Run selectors inside the established cloud build plan with the normal package build inputs and precompiled workspace contracts. For a feature that changes one guard or projection inside a broad spec, further restrict to the named test case where supported. Qualify only the feature now active on the recorded staging deployment. Existing use of `exec jest` does not exempt a package from preparing its required contract builds.

