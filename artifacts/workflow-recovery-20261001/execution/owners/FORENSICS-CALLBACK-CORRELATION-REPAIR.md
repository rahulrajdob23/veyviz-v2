# Declared callback correlation repair

After the broad actual PostgreSQL/TLS worker journey passed, the separate actual PostgreSQL negative harness showed six wrong facts accepted and persisted: person, camera, site, recording snapshot, face subject and invalid capture timestamp. Each added a callback and result plus two audit entries despite preserving the original job source. Baseline retained in `forensics-callback-correlation-baseline.json`; UUID database `workflow_forensics_correlation_f6f1a9709a5143dba52693862b5b1d92`.

The legacy HTTP callback domain authenticated the configured machine client and resolved the stored search/task, then enriched and persisted callback facts without checking their declared correlation. A small private guard now runs after known-task resolution and before enrichment, dedupe or any callback/result/audit writes. It checks supplied tenant, result subject/task, source type/recording/camera/site/zone, face/evidence subject/task, and finite declared capture timestamps against the committed job. Supplied scope without stored authority is refused. Optional absent legacy fields remain accepted.

The versioned AI Inbox validation also checks authoritative intervals, revisions and evidence bindings, but its full contract cannot be imported into the legacy callback without inventing authority. This repair does not infer a recording interval from callback time or validate URL expiry/openability. Capture time is not a completeness watermark. Live media permissions and full F05 acceptance remain separate requirements.

Focused source coverage adds sixteen negative whole-callback refusal checks with unchanged source/task/history and zero write invocations, plus a valid correlation/sibling preservation case followed by duplicate, late callback and independent read. Existing empty/error and timeout recovery tests remain relevant. Source and focused spec are frozen for coordinator execution; no checks were launched by this lane.

Serial commands:

1. From `services/forensics`: `rtk proxy node ../../node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/services/forensics.service.spec.ts src/services/forensics.processor-journey.spec.ts`
2. From root: `rtk proxy node node_modules/typescript/bin/tsc -p services/forensics/tsconfig.build.json`
3. From root: `rtk proxy node artifacts/workflow-recovery-20261001/execution/owners/forensics-callback-correlation-real-pg.cjs`
4. From root: `rtk proxy node artifacts/workflow-recovery-20261001/execution/owners/forensics-real-pg-journey.cjs`

Controlled synthetic facts prove protocol only, not recognition accuracy. Correlation harness suppresses optional audit/realtime network transports but retains actual PostgreSQL audits; the broad runner uses real owner dependency routing and verified media/worker/callback TLS, with explicitly labelled media signer and callback-edge adapters. No deployment or external notification occurred.
