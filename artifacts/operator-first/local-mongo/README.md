# Isolated local Mongo proof

Result: MongoDB Community 8.0.29, 52 unit tests plus one real Mongo test passed on source `6a965e8278591f53155a5ae280f3c8db3b07146d`, rebased onto `b6aa4580`. The separate process crash/restart harness also passed. No service installation, staging database access, provider certification, load/capacity claim or retention policy is involved.

The official release manifest was fetched from [MongoDB downloads](https://downloads.mongodb.org/current.json), selecting the base Windows x86_64 8.0.29 archive. The downloaded [official ZIP](https://fastdl.mongodb.org/windows/mongodb-windows-x86_64-8.0.29.zip) was 805689023 bytes and its computed SHA-256 matched the official manifest: `4b1fc74acbd7fbdc3bb9a70dc7f133cf401488196a9d6e6a3ee8471c58eea44b`. See `official-release-selection.json`, `package-verification.json`, `mongod-version.txt` and `engine-proof.json`. This follows MongoDB's [package checksum verification](https://www.mongodb.com/docs/v8.0/tutorial/verify-mongodb-packages/) and [portable Windows ZIP procedure](https://www.mongodb.com/docs/v8.0/tutorial/install-mongodb-on-windows-zip/).

The package was extracted only under this artifact directory. `start-local-mongo.ps1` rechecks the archive hash, chooses an available loopback port, creates a unique data directory here and starts a hidden `mongod` process. Test fixture settings use one member, 0.25 GB WiredTiger cache and a 128 MB oplog; these are local test resource choices. No retention duration or customer limits are derived from them. The binary, archive and database files are deliberately untracked.

From the worktree root, with the verified ZIP and extracted package here and existing locked analytics dependencies installed:

```powershell
& artifacts/operator-first/local-mongo/start-local-mongo.ps1
node artifacts/operator-first/local-mongo/manage-local-mongo.cjs
$run = Get-Content -Raw artifacts/operator-first/local-mongo/active-run.json | ConvertFrom-Json
$env:OPERATOR_FIRST_TEST_MONGO_URI = $run.uri
```

From `services/analytics`, run the focused suite:

```powershell
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/operator-first/exact-crossing-ledger.spec.ts src/operator-first/exact-crossing-ledger.mongo.spec.ts
```

Then from the worktree root:

```powershell
node artifacts/operator-first/local-mongo/restart-recovery-proof.cjs
& artifacts/operator-first/local-mongo/stop-local-mongo.ps1
```

The restart harness loads the exact current TypeScript owner source using the installed TypeScript compiler; the focused ts-jest suite typechecks it. It accepts the first 500 source-fixture deliveries with majority+journal acknowledgement, closes the client, verifies the recorded PID/executable/start-time, forcibly terminates only that helper, and relaunches the same config/port/data path. A fresh connection/core sees all 500 and the same receipt. Full delivery and whole replay both yield 950 events, 600 entries and 350 exits. Cross-tenant reads and writes are denied. It drops only its random test database. This proves single-member process recovery, **not replica failover**.

`final-jest-result.json` and `final-test-run.json` record the final 53/53 result. `restart-recovery-result.json` records the restart pass; `restart-process.json` records the exact old/new helper identities. The first harness attempt correctly refused to stop the process because PowerShell decoded the timestamp as a DateTime; the check was repaired to compare UTC ticks. That pre-restart harness failure and its isolated database cleanup are preserved separately. No product-core failure occurred during these Mongo tests.

`helper-cleanup.json` confirms final helper PID 16344 exited and loopback port 51888 closed. Test data directories remain local artifacts containing only synthetic fixture/server metadata. Runtime activation remains gated on provider authority, data ownership/retention/holds/purge, adapters, consumer recovery, and paired reader/reset cutover.
