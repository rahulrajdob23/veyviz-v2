# Mixed task callback preservation

The post-SQL actual PostgreSQL journey accepted all controlled worker callbacks over verified TLS and retained exact media hashes, but its final public projection reported `partialFailure: false`. The expectation is valid: the existing facade defines partial failure as at least one errored task and at least one other task; the existing state machine derives `partial` from mixed completed/failed tasks.

Read-only owner table inspection confirmed the loss: `person-a` and `person-empty` were completed, while `person-error` had reverted to queued/submitted with no error. That task's queued and error callbacks were both durably stored and marked processed. The full pre-repair journey is retained in `forensics-mixed-task-baseline.json`; bounded task/history facts are in `forensics-mixed-task-state-baseline.json`. UUID database: `workflow_forensics_3650374b45de4eadaa56a7491cac1381`.

Cause: shared `ForensicsStore.updateSearch` read the complete search without locking, then `saveSearchTx` rewrote every sibling task and result. Concurrent callbacks could save an older sibling snapshot after the sibling's error projection committed. The shared path now uses its existing tenant-qualified `getSearchForUpdateTx` row lock before reading and invoking the mutator. This also serializes existing start/read audit no-op writes and dispatch submitted/failed/timeout mutations. The AI Inbox application path already uses the same row-lock helper; new-search inserts retain their existing transaction. No projection formula or callback oracle changed.

A focused regression gates the lock response and asserts that neither the search read nor mutator executes until the lock is acquired. The common-path source repair is one line, with existing locking/tenant semantics reused. Narrow diff check passes; serial tests/build and the unchanged actual broad runner are pending coordinator execution. No complete family pass is claimed.

Commands, serialized by coordinator:

1. From `services/forensics`: `rtk proxy node ../../node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/services/forensics.store.spec.ts src/services/forensics.processor-journey.spec.ts src/workers/forensics-dispatch.worker.spec.ts`
2. From root: `rtk proxy node node_modules/typescript/bin/tsc -p services/forensics/tsconfig.build.json`
3. From root: `rtk proxy node artifacts/workflow-recovery-20261001/execution/owners/forensics-real-pg-journey.cjs`

The processor emits controlled synthetic hits, so this proves workflow protocol rather than inference accuracy. Storage signing and the mTLS-to-JWT callback edge remain labelled local fixture seams. No deployment or external notification occurred.
