# D19 taxonomy/publication race — executed, consistency defect reproduced

Latest immutable receipt: `workflow_d19_fd078768582c4ec1882c8af196eb896c.json` (2026-10-02T10:16:36Z). Five controls pass; final disabled-type consistency oracle fails. Actual publication commits active mapped rules after the actual Alerts owner disables their type. Ordinary fresh disable after draft save correctly returns409. Owner/replica-safe cause repair decision is pending; no full-family acceptance.

The first prepared sequence incorrectly expected no reference after saving a mapped draft. Actual protective reference validation refused that assumption. Root corrected the overlapping workflow: start disable while the actual draft is measure-only and the guard sees zero references; hold only its original Alerts mutation. Save the mapped draft while the type is enabled, verify the ordinary fresh disable409 and unchanged rows, then hold two actual publication sends after enabled resolution. Release the previously started disable, verify its real owner commit, then release the publications. The original failure is retained. This timing seam changes operation order only, never owner validation or responses.

Root launches after freezing/rebuilding affected owners:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/drawing/taxonomy-publication-race-real-owner.cjs
```

Reuses unchanged `../ai-sync/{runtime,publication}.cjs`; unique retained `workflow_d19_*` Mongo database on the owned loopback51469 replica set. No source edits, dependency installation, Docker/PostgreSQL/Redis, deployment or messages.

Actual chain: Gateway taxonomy controller/service → Alerts taxonomy TCP controller/domain/AlertTypesService/Mongo; Gateway DrawingRevisionsService reference TCP sender → actual Topology controller/domain/DrawingRevisionsService; Gateway CameraCalibrationsService → Topology TCP controller/domain/CameraCalibrationsService → existing Mongo full-set transaction and actual outboxes. No fake validator or owner response.

Sequence: use the corrected overlapping sequence above, retaining actual canonical two-rule measure-only baseline and actual scoped taxonomy creation, identical reviewed token/request ID, real owner writes and cold published rows/event/projection deltas.

Concurrent identical requests must deduplicate to one immutable publication receipt/calibration event/projection, or safely refuse unchanged. The taxonomy oracle requires safe400/409/422 refusal with unchanged rows after disable wins the deliberately ordered boundary. A committed mapped revision after completed disable is retained as a failed race finding. No unspecified cross-owner winner/consistency contract is invented; root obtains Astra-medium judgment after the actual result before any source repair.

Preflight refuses missing/stale directly compiled owners, wrong replica set/nonprimary/nonempty unique database. Mongo selection8seconds/socket20seconds, queries10seconds, normal operations20seconds, both-paused15seconds, each raced publication45seconds, released outcomes50seconds, overall150seconds, cleanup30seconds total. Root outer bound210seconds suggested; retain stdout/stderr. Unique immutable `workflow_d19_<uuid>.json` plus latest `taxonomy-publication-race-real-owner.json` retain chronology, enabled snapshots, exact outcomes, actual cold evidence and source/compiled/harness hashes. Database retained; nothing dropped.

Limits: synthetic principal/IAM inputs and direct Gateway method calls, synthetic camera/site/header-only PNG. Real HTTP auth/UI, external-worker apply, actual taxonomy-derived incidents/notifications and full D19 acceptance unproved. Actual Analytics capability TCP is reused; Gateway Operations Ledger forwarding points to that fixture's unsupported handler and may explicitly refuse, without fabricated Ledger success. Cold read recreates store connection/Alerts taxonomy owner, not every process. Existing immutable canonical baseline carries no mapped type, permitting the real zero-reference disable guard to run before new publication.

Source contract read: `DYNAMIC-ACCEPTANCE-MATRIX.md` D19; `ASTRA-D2-CONSUMER-RULING.md` requires validation before mutation and against transaction reads; Gateway taxonomy disable guard and publication mapping lookup; actual Alerts mutation owner and Topology transaction. No runtime result is claimed from this preparation or the source trace.
