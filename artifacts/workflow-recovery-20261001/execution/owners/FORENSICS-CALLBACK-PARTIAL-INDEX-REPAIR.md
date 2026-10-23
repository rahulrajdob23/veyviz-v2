# Callback partial-index repair

The actual PostgreSQL owner workflow reached the controlled processor with verified TLS and exact clip/JPEG hashes, then rejected valid empty/error callbacks with PostgreSQL `42P10`. Both sanitized owner-boundary failures identify `ForensicsStore.insertCallbackEventTx`. The pre-repair receipt is retained in `forensics-callback-42P10-baseline.json`.

The migration creates the callback dedupe unique index on `(search_id, dedupe_key)` only where `dedupe_key IS NOT NULL`. The INSERT conflict target omitted that predicate, so PostgreSQL could not infer the index. The upsert now uses the exact predicate. This changes no callback payload, tenant guard, dedupe key, or state projection. The existing focused store check now asserts that arbiter target.

Source diff is one SQL line plus three existing-spec assertion lines. Both files preserve HEAD LF convention, and the narrow diff check passes. Source is frozen for coordinator execution; focused tests, build, and the actual PostgreSQL broad journey are pending this receipt. No workflow pass is claimed here.

Serial commands:

1. From `services/forensics`: `rtk proxy node ../../node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/services/forensics.store.spec.ts src/services/forensics.processor-journey.spec.ts`
2. From repository root: `rtk proxy node node_modules/typescript/bin/tsc -p services/forensics/tsconfig.build.json`
3. From repository root: `rtk proxy node artifacts/workflow-recovery-20261001/execution/owners/forensics-real-pg-journey.cjs`

The broad harness uses actual owner controllers, PostgreSQL, durable dispatch and callback persistence; processor results are controlled synthetic fixtures and do not establish inference accuracy. Its media signer and callback edge are explicit test seams. No deployment or external notification occurred.
