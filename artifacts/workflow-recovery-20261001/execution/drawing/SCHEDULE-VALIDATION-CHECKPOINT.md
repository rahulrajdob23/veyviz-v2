# Canonical schedule validation checkpoint

Root ran the regression before this repair. `schedule-shared-before.log` fails because an invalid `always_active` timezone is accepted by `DrawingRuleScheduleSchema`. Initial `schedule-topology-before.log` also fails the expected early schema refusal, but the mock omitted the latest-calibration query and consequently threw a TypeError. That initial owner failure does not establish a write or persistence result.

The narrow owner fixture now returns the absent latest calibration and captures the actual `findOneAndUpdate` draft-CAS operation if validation incorrectly accepts the timezone. A no-match result stops the fixture at that attempt; no Mongo persistence is claimed. The first assertion demands no draft-CAS call, so a prepatch failure exposes the concrete operation rather than the incidental missing mock. Existing compiled shared artifacts are still prepatch until root builds them, allowing that improved baseline to be run before the build.

The product change is only `DrawingRuleScheduleSchema.timezone` validation using the same `Intl.DateTimeFormat` constructor/format used by the actual Analytics configuration consumer. Because the existing Topology publication path reparses the complete persisted draft before calling capability checks or draft-CAS writes, this shared guard prevents an unexecutable schedule from committing a publication and durable projection. No legacy schema, schedule shape, window semantics, consumer retry, or owner service implementation changes.

The contract regression covers always-active/window modes with invalid timezone names, whitespace, and mistyped names. It retains UTC, Asia/Kolkata, America/New_York and overnight windows. Tests and shared build have not been launched by this lane, per root's serial gate.

Root serial commands from repository root, before any shared build:

```powershell
Push-Location services/topology
rtk proxy node ../../node_modules/jest/bin/jest.js src/services/camera-calibrations.service.spec.ts --runInBand --testNamePattern="refuses canonical schedule" *> ../../artifacts/workflow-recovery-20261001/execution/drawing/schedule-topology-cas-before.log
Pop-Location
```

Then build the actual shared package and rerun the contract/owner suites:

```powershell
rtk proxy node node_modules/typescript/bin/tsc -p libs/shared/tsconfig.build.json *> artifacts/workflow-recovery-20261001/execution/drawing/schedule-shared-build.log
rtk proxy node --test libs/shared/src/measurement-v2.contract.test.mjs libs/shared/src/camera-calibration-publication.contract.test.mjs *> artifacts/workflow-recovery-20261001/execution/drawing/schedule-shared-after.log
Push-Location services/topology
rtk proxy node ../../node_modules/jest/bin/jest.js src/services/camera-calibrations.service.spec.ts --runInBand *> ../../artifacts/workflow-recovery-20261001/execution/drawing/schedule-topology-after.log
Pop-Location
```

Root must inspect each exit status/log before continuing. The owner suite proves early refusal through the actual owner method with instrumented dependencies; it does not prove a deployed repair or real database persistence. Earlier transaction evidence remains separate.
