# Retained-disk database process recovery preparation

Status: **NOT_RUN**. No application/compiler/test/dependency command, Docker operation, Cloud submission, provider write, or staging mutation was executed by this preparation. Bash grammar validation is separate from application qualification. The previously qualified source evidence keeps its original scope; these new tests require a fresh root-owned Cloud operation.

## Exact new sources

- `tools/quality/recordings-recovery-mongo.sh`
- `tools/quality/recordings-recovery-postgres.sh`
- `services/recordings/src/recovery/recordings-database-recovery.mongo.spec.ts`
- `services/forensics/src/persistence/forensics-database-recovery.postgres.spec.ts`

Existing fixture scripts, product services, shared source-check/request helpers, dependencies, and runtime configuration are unchanged. The two suites must be explicitly excluded from ordinary source-group discovery and invoked only in the three dedicated phases below. Missing phase, URI, ownership marker, or Cloud flag fails; there is no skipped branch.

## Root-owned Cloud sequence

Run serially after both ordinary tmpfs fixtures stop. The Docker control steps use the already pinned Docker builder `gcr.io/cloud-builders/docker@sha256:6c9b879570fe1c63a78af0b575ca5ac52f6c2c7e25f76f91ae1f2d6cb2a872ee`. Existing Node/TypeScript/Jest tooling executes the owner suites; no extra runner or copied Docker client is needed.

1. Both control scripts: `start`.
2. Both suites: `RECORDINGS_RECOVERY_PHASE=prepare` (2 cases per owner).
3. Both controls: `graceful` (actual stop/start, same container and named volume).
4. Both suites: `RECORDINGS_RECOVERY_PHASE=verify-graceful` (1 case per owner).
5. Both controls: `crash` (arm a real uncommitted owner-journal transaction, observe it, then SIGKILL the entire owned DB container).
6. Both controls: `recreate` (remove the dead container, recreate from the same exact volume and pinned image, verify recovery and rollback).
7. Both suites: `RECORDINGS_RECOVERY_PHASE=verify-crash` (1 case per owner).
8. Both controls: `capture` (original and recovered DB logs, container/volume inspections and recovery signatures).
9. Root's strict gate: all six dedicated Jest reports must pass, with exact 2/1/1 cases per owner, no failed/pending/skipped/todo cases or empty execution; both semantic phase receipts and all control statuses must pass. Total: 8 executed cases.
10. Existing custody: seal every private original, retain with create-only object generation, read back that exact generation and compare bytes.
11. Both controls: `cleanup`. This requires public `private-seal.status=0` and `pre-retention.status=0`. It emits no new private files, only bounded public cleanup status/JSON; container and volume absence must both be observed.
12. Existing strict private cleanup, final public retention and require-all gate.

Suggested hard failure ceilings per owner: start 240s, graceful 120s, crash 120s, recreate 180s, capture 90s, cleanup 90s; each two-suite phase 240s and final gate 60s. These are failure budgets, not completion or recovery SLAs. A timeout remains a failure; it cannot promote missing or partial evidence.

## Environment and commands

Every control and suite requires a lowercase UUID `BUILD_ID`, `RECORDINGS_CLOUD_FIXTURE=1`, `RECORDINGS_RECOVERY_FIXTURE=1`, the existing private owner file whose exact bytes equal BUILD_ID, and the root's shared private volume. Start writes only these owned private environment files:

- `/run/veyviz-private/capture-predicate-owner/recordings-recovery-mongo.env`: `RECORDINGS_RECOVERY_MONGO_URI`, fixed alias `recordings-recovery-mongo:27017`, DB `recordings_recovery_<BUILD_ID without hyphens>`, replica set `recordings_recovery_rs`.
- `/run/veyviz-private/capture-predicate-owner/recordings-recovery-postgres.env`: `FORENSICS_RECOVERY_POSTGRES_URL`, fixed alias `recordings-recovery-postgres:5432`, DB `veyviz_recovery_<BUILD_ID without hyphens>` and private job-generated password.
- `recordings-recovery-postgres-container.env`: private credentials reused by the same owned DB after recreation.

Source env files only after start status 0, owner/path/no-symlink checks, and `set +x`. Never print their contents. For each phase, invoke:

```sh
pnpm --filter @veyviz/recordings exec jest --runInBand --runTestsByPath src/recovery/recordings-database-recovery.mongo.spec.ts --json --outputFile=/run/veyviz-private/capture-predicate-owner/recordings-recovery-mongo-${RECORDINGS_RECOVERY_PHASE}.jest.json
pnpm --filter @veyviz/forensics exec jest --runInBand --runTestsByPath src/persistence/forensics-database-recovery.postgres.spec.ts --json --outputFile=/run/veyviz-private/capture-predicate-owner/recordings-recovery-postgres-${RECORDINGS_RECOVERY_PHASE}.jest.json
```

Redirect each command's raw stdout/stderr to the corresponding `.jest.log` in private custody. The suite writes the same prefix's `.json` semantic receipt. The exact 51 private filenames and 20 public outputs are enumerated in `recovery-preparation-source.json`; root adds `recordings-recovery-gates.status` and any root wrapper files explicitly.

## Fixture admission and mutation guards

Mongo uses the same pinned image `docker.io/library/mongo@sha256:62a4bb399b36c7eb8477d855ca59d0424957dbffb446644fbec16862fce04243`; PostgreSQL uses `docker.io/library/postgres@sha256:5983db9a9c6ad225a48a46cfe2e03e6680b1826662befd0465eb05b34cb1c64e`. Data mounts are retained Docker volumes, not tmpfs. Container and volume names are exactly `recordings-recovery-<mongo|postgres>-<BUILD_ID>` and that name plus `-data`.

Before every eligible lifecycle mutation, controls check build/kind labels, exact image, exact writable volume mount and a read-only filesystem owner marker bound to build/kind/volume. Live stop/crash additionally requires the DB owner marker and committed sentinel. Offline recreation requires the exact dead container ID, exit 137 without OOM, its earlier private crash admission, and the same volume marker; the DB marker must reappear after recovery. A missing/wrong marker, image, label, binding or admission refuses the next mutation. New private outputs are exclusive and protected against links/overwrites. Root alone controls final execution.

Graceful restart requires exit 0 and unchanged container/volume identity with a new DB engine identity. Abrupt recreation requires a new container and engine identity, unchanged named volume and committed sentinel. Mongo checks its topology process ID; PostgreSQL checks a changed postmaster start time and unchanged database system identifier. Captured recovered logs must show DB recovery/startup facts.

The crash boundary changes a real pending upload grant object key/status in an open Mongo transaction, and a real Forensics task's native object key in an open PostgreSQL transaction. Mongo confirms the exact active logical session before kill; PostgreSQL confirms its marked backend is inside `pg_sleep` with an open transaction after the update succeeded. These are not disconnected client pools or expired timers. After recovery, the original committed owner data and committed transaction sentinel must remain, with no partial update.

## Owner oracles and limits

Recordings checks the retained unknown upload descriptor and original reference, no repeated initialization/completion/abort/delete, an unknown export writer refusing another claim or HEAD-based disposal, both original/replacement cleanup references and the same operation ID, and thumbnail reconciliation without another source read/PUT/native completion. Forensics checks unknown native operation identity, retained tenant fences, unapproved terminal receipt metadata, the exact persistent disposition journal after graph deletion, and no duplicate native deletion.

Storage, authority and renderer seams are explicit instrumentation stubs; no provider or real footage write occurs. Their call ledgers and synthetic recovery references stay private and are sealed before cleanup. This proves only full database process/container recovery on retained local disk. It does not prove host/disk-loss recovery, backup restoration, replica failover, actual provider durability, real NVR transport, phone behavior, deployed UX, or a recovery-time SLA.

## Observed NOT_CREATED cleanup case

If recovery start did not succeed, capture/cleanup do not infer absence from a failed `docker inspect`. They require a regular, non-symlink numeric start status different from 0, then successful bounded Docker container and volume inventories. Those inventories must show the exact expected DB container, read-only probe and named volume all absent. A daemon/timeout/inventory error refuses the no-op; any expected resource still present goes through the existing strict ownership/marker guards, with no force cleanup.

In that verified-absence case, capture writes the existing private capture log and cleanup writes the existing public cleanup JSON with `outcome: NOT_CREATED`, `verifiedAbsent: true`, `noop: true`, and both removal flags false. Cleanup still requires regular non-symlink `private-seal.status=0` and `pre-retention.status=0`. No new filenames are introduced. Start and every unrun recovery/test status remain their original nonzero/default values; cleanup success does not qualify recovery or promote NOT_RUN to PASS.
