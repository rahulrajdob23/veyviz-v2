Prepared; not executed. Root owns the exclusive runtime lease and database recovery.

- Runner: `alerts-native-boundary-20261007-runner01.cjs`, SHA256 `3102cb96a8f0cc9e8bc93049981e4acb36d14e840d1cc11ba876ee0405123674`.
- Prepared request: `alerts-native-boundary-20261007-request01.json`, SHA256 `1cc113b64352e2e3487c6c34cd6f059fb4ad0304ef97235476d5d605c25d96a9`.
- Node syntax checks passed. No candidate imports, database connections, receiver startup, test runs, Docker operations, builds, or external sends were performed by this worker.

After reviewing the runner, root creates a NEW `alerts-native-boundary-20261007-request01-ROOT.json` from the prepared request, sets `rootReviewed: true`, and hashes its exact bytes. Root must restore only the existing approved original database owners first and reserve at least 1536 MiB. Runner checks the same gate before and after imports.

```powershell
$env:ALERTS_NATIVE_BOUNDARY_LEASE = 'exclusive'
node artifacts/workflow-recovery-20261001/execution/baseline/alerts-native-boundary-20261007-runner01.cjs artifacts/workflow-recovery-20261001/execution/baseline/alerts-native-boundary-20261007-request01-ROOT.json <ROOT-request-SHA256>
```

Scope: existing six real Mongo/loopback HTTP/SMTP cases, adapted to standard Node assertions. All 144 native first-party JavaScript modules are selected from the extracted d022 image, compiled without transformation under their existing module identities. All 13 direct third-party versions match the native SBOM; their full native bytes and base image remain unqualified. Executed candidate filenames and SHA256 values are recorded.

Only six random `alerts_native_boundary_[a-f0-9]{32}` databases may be created and dropped. Each physical receiver, socket, mailer transport, native outbox drain, and Mongo connection must close. All three protected original Mongo databases must exist and retain identical whole-store BSON hashes. Original distributions are rechecked unchanged. A NEW `alerts-native-boundary-20261007-actual01.json` records pass/failure and cleanup; no old receipt is overwritten. No staging, N09-delivery, whole-image, or family-completion claim follows from this component check.

Existing Mongo recovery: `execution/mongo/resume-local-mongo.ps1` uses the saved original run `324aa6a949834156a18150e7c5715940`, port 51469, replica set `workflowRecoveryLocal`, original `mongod.json` and `data` directory. Verify the saved PID identity before invoking it after Windows restart. `start-local-mongo.ps1` creates a new run and must not be used to restore this original store. PG/Redis exact prior container IDs and volumes are recorded in `baseline/local-db-restart-corrected-20261004.json`; this Alerts boundary uses neither.
