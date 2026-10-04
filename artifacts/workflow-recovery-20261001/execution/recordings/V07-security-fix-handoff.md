# V07 reviewed recordings security fix

65/65 focused checks, five suites. No build/runtime/fixture/ledger edit.

Five source files: trim-only identity normalization; optional identityVersion constrained to 1 without defaults; owner insert-only provenance; marked shared reads/list/report/export claims; scoped explicit list-camera intersection; legacy identity/idempotency conflict without rewrite. Historical unverified summaries stay partial, including empty results. Caller metadata stays nested and cannot mark owner provenance.

All unmarked recording/export rows are hidden. Existing bytes remain intact. Expiry-only export worker selection/cleanup and tenant purge remain available for unmarked rows.

Before copies and SHA mapping: V07-security-fix-before/source-freeze.json; final before/after hashes: V07-security-fix-handoff.json. Existing dirty content and original line endings preserved.

Focused command (cwd services/recordings):

`rtk proxy node ../../node_modules/jest/bin/jest.js --runInBand src/services/recordings.service.spec.ts src/services/recording-report-summary.spec.ts src/services/recording-export-jobs.service.spec.ts src/models/recording.model.spec.ts src/models/recording-export-job.model.spec.ts --json --outputFile=../../artifacts/workflow-recovery-20261001/execution/recordings/V07-security-fix-focused.json`

Results: V07-security-fix-focused.json and V07-security-fix-focused.log. First-red summary regression failed; two first-red suites did not compile, retained and qualified in handoff JSON. Root owns canonical Recordings build and retained actual collision proof.
