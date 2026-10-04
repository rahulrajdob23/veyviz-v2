# Forensics cancellation, retry and committed interval checkpoint

Source is frozen for parent-serialized validation. No deployment or external notifications.

## Accepted owner behavior

- Human cancel/retry authenticate their own purpose JWT, refuse conflicting envelope principal, and resolve current execution permission against the committed camera.
- Cancel chooses active tasks while holding the search row lock; retains completed tasks/results; writes actor/time/reason plus legacy dispatch suppression in the same transaction. Final-first and repeat cancel leave original task state unchanged. Public status stays within the existing enum.
- Legacy callback cancellation, deduplication, receipt, projection and audits share the locked transaction. AI enqueue/claim/result/application use job-to-search ordering, with an authoritative cancellation fence; postcommit cleanup is optional for correctness.
- Terminal guards in dispatch submitted/failed mutators preserve completed/cancelled/failed/timed-out tasks when the state commit races a prior dispatch ACK/failure commit. They do not promise physical worker abort.
- Retry only selects terminal failed/timed-out/cancelled tasks. Actual start authority rehydrates current recording/face/configuration; new search/task/request identities and predecessor link are committed with dispatches and an actor-bound durable receipt under the predecessor lock. Concurrent requests and lost-response replay reuse one new search. Registered recordings are required; retained URL-only jobs cannot be rehydrated.
- Recording interval comes exclusively from authenticated Recordings `tStart/tEnd` milliseconds. Public shape is optional `{from:ISO,to:ISO,basis:'recordings_owner'}`. Caller input/legacy prehydrated interval is ignored. Legacy missing interval stays unverified. Declared finite callback timestamps and AI matches use the committed `[from,to)` boundary; AI application rechecks under its search lock.

Retry receipt table has cascading references to both attempts, preserving existing tenant-purge behavior without retaining orphan receipts. No source backfill.

## Proof status

Parent cancellation checkpoint: seven suites /76 checks and build passed. Actual PG/TLS cancellation receipt passed at 2026-10-02T06:15:04Z after correcting two fixture mistakes (omitted notice TTL and public `items` assertion); original failing receipts/logs are retained. That actual proof covers pending/repeated/cold/permission, processing stale writers, in-flight callbacks, AI enqueue/claim/result transaction fencing and completed-sibling/final-first behavior.

Parent initial retry/interval nine-suite pass occurred before the final two race guards. Final focused checks, build, additional actual ACK race and retry/interval journey are pending at this freeze. Synthetic processor results prove workflow protocol, never inference accuracy. AI assignment grant in the cancellation artifact is labelled as a store-level fixture.

## Exact serialized commands

From `services/forensics`:

```powershell
rtk proxy node ../../node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/services/forensics.store.spec.ts src/services/forensics.service.spec.ts src/orchestrator/forensics-outbox.store.spec.ts src/domains/forensics/forensics-request.facade.spec.ts src/domains/forensics/forensics-owner.facade.spec.ts src/services/forensics.processor-journey.spec.ts src/workers/forensics-dispatch.worker.spec.ts src/services/ai-inbox.store.spec.ts src/services/forensics-ai-inbox.owner.spec.ts
```

From repository root:

```powershell
rtk proxy node node_modules/typescript/bin/tsc -p services/forensics/tsconfig.build.json
rtk proxy node artifacts/workflow-recovery-20261001/execution/owners/forensics-cancel-real-pg.cjs
rtk proxy node artifacts/workflow-recovery-20261001/execution/owners/forensics-retry-interval-real-pg.cjs
```

Retained UUID PG/Mongo fixtures. Helpers add explicit scheduling barriers only, preserving actual SQL/authentication/callback effects. Original broad successful receipt is untouched.

Source SHA256:

- domain service: `24f89ba1db48d94c9962cc192fbc86cda34a370e86be94833a8c6a6ffe88ae24`
- dispatch worker: `c16efed2e0f7632d8c934a5fe04e8f4891785e75b00bc4c9571352b5d2d40bb5`
- AI owner: `62a628d0ca60a5084604c831860dd33f3f60bce9de4aec44618f7e48f0741bc1`
