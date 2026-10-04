# Actual PostgreSQL / controlled worker workflow

Prepared; execution paused on root's explicit host memory-pressure instruction. No pass is claimed.

Run alone from the repository root after the coordinator releases the test slot:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/owners/forensics-real-pg-journey.cjs
```

Prerequisites: installed Node dependencies; current Forensics/IAM/Topology/Watchlist/Recordings and Device Identity service dist; Python standard library; existing isolated PostgreSQL container `workflow-forensics-pg-20261002` at `127.0.0.1:51470`; root-managed local Mongo replica set at port 51469; retained synthetic JPEG and clip in execution artifacts. No external credentials are used. Builds, if needed, must be serialized separately.

The harness starts seven actual Nest TCP owners/facades in one Node process and one small Python controlled worker. It creates two UUID PostgreSQL databases and one UUID Mongo fixture database and retains them. It uses actual Forensics schema migrations, store, dispatch outbox, domain/controller, dispatch worker, and Device Identity's actual subscription handler/store. IAM camera authority and Topology/Watchlist/Recordings handlers use real Mongo fixtures.

The Python wrapper imports the repository's existing `tools/forensics-mock-processor/forensics_mock_processor.py`. It verifies full clip/image download hashes before producing explicitly synthetic hits through real TLS/mTLS callback transport. It exercises partial → more partial → final, empty final, and worker error. A test CA is generated in memory; the existing Python TLS API temporarily requires certificate/key files, which its graceful shutdown deletes. Operator credentials are excluded from the worker's inherited environment.

Expected checks: search/outbox transaction rollback, persistence before dispatch, first-attempt failure and durable retry through restarted owner instances, callback dedupe/monotonic state, authenticated callback identity, tenant refusal, permission-revoked reads, and exact fixture bytes. Storage signing and the mTLS-to-internal-JWT edge binding are labelled fixture adapters. This does not prove Gateway edge bootstrap or recognition accuracy.

F03 cancel routes and user-visible failed-job retry routes are absent from the current owner API. F04 double-submit identity policy requires a separate ruling. Exact source also shows expired `processing` dispatch leases are excluded from `claimDueDispatches`; its query only selects `pending`/`retry`, so a crash during claim can strand an attempt. Preserve that finding for an executable reproduction when the test slot is released; do not silently claim crash recovery from a retry-row restart.
