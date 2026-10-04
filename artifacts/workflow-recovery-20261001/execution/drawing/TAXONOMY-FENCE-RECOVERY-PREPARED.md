# D19 durable taxonomy fence recovery — actual11 pass

Root actual execution passes11 in `workflow_d19_recovery_c423eed698b44caca272fbeb516aee6e.json`, using distinct owner databases and real reciprocal RPC. All three actual acknowledgement losses recover autonomously after persisted backoff and cold owner recreation. First9-pass receipt `workflow_d19_recovery_051e338bd6154545991e05d6608cee2a.json` failed legacy activation on required native criteriaHash; exact schema/existing AI03 fixture input corrected, no product validation/oracle change. Preparation and limits below describe the same executed fixture, not a complete D19 acceptance.

Runner: `taxonomy-fence-recovery-real-owner.cjs`. Root exclusively launches it after fresh affected owner builds. The corrected fixture has not been executed; no complete runtime success is claimed here.

Command from repository root:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/drawing/taxonomy-fence-recovery-real-owner.cjs
```

Requires the existing local Mongo replica set on loopback port 51469 and fresh compiled Topology, Alerts and Analytics capability modules. It creates two unique owner databases, checks both are empty/writable replica members, starts actual owner TCP listeners on free loopback ports, and retains every database. It never changes shared fixtures, deploys, sends notifications, or drops collections/databases. Credentials are generated only in process memory and never serialized.

Cases:

Execution prioritizes reserve-ACK loss and cold autonomous release first, then the other ACK faults, before the remaining adversarial cases below.

1. Real reservation wins before V2-only draft creation; mapped save refuses without partial writes. Pending/missing/wrong-tenant/wrong-key completion requests cannot release the reservation. After actual disable commits, mapped draft and stale-enabled V2 activation refuse.
2. V2-only draft mapping protects disable/scope/key/delete. Clearing that reference permits a later owner delete after the prior refusal, exercising retry without manual clearing.
3. Two actual Alerts replicas read the same row and reach reservation with the same operation identity; native terminal receipt and owner row converge.
4. Original reserve/finish TCP calls execute before their ACK is dropped. Commit ACK fault executes the actual Mongo transaction fully before throwing. Fresh-connection owner instances use the actual autonomous adaptive poller and persisted due time; no direct drain/receipt rewriting accelerates recovery. Terminal replay cannot re-lock.
5. Legacy mapped save/publication, criteria activation and rebind use actual enabled taxonomy despite a stale disabled caller snapshot. Scope mutation is refused while legacy references remain.
6. Independent cold native reads correlate all owner terminal receipts and Topology operation/key fences; no pending intent remains.

Source assumptions: `publication.cjs.prepare` returns actual `owner`, `models`, `taxonomy`; its owner has real `aiRuleCriteria`, `drawingRevisions`, `calibrationFrames`. Topology domain constructor slots 5/12/13/17 remain calibration/criteria/drawing/fence. Alerts domain constructor slot 1 remains AlertTypesService. The runner fails on fresh-compiled-owner checks rather than building itself. The baseline actual canonical publication contains usable geometry/bindings; legacy work uses the separately seeded sibling camera.

Expected duration is dominated by three persisted 30-second retry backoffs; each cold autonomous receipt waits at most 70 seconds and the whole run at most eight minutes. Failures preserve the exact stage, native outcome errors and prior successful checks. Immutable run receipt and latest pointer are separate new files; the original D19 race evidence is untouched.

Limits: synthetic authorization/bootstrap camera/header-only PNG; plaintext loopback TCP; capability-only Analytics; cold owner instance/new connection, not full process restart; no browser/native, IAM/TLS, worker/inference, delivery or full-family acceptance. In the repaired protocol a mapped draft itself prevents disable reservation; no impossible mapped-draft/disabled-type state is fabricated to claim stale publication proof.

## First execution and narrow fixture correction

Root retained immutable receipt `workflow_d19_recovery_051e338bd6154545991e05d6608cee2a.json` and its log. That execution passed nine substantive checks before actual legacy criteria activation returned HTTP 400 (`invalid AI rule criteria`). The request omitted mandatory `criteriaHash` from `AiRuleCriteriaIdentitySchema` in `libs/shared/src/domain/ai-rule-criteria.ts`.

The corrected request supplies `sha256:` followed by 64 zeroes, matching the existing actual legacy fixture in `execution/ai-sync/ai03-correlation-group-real-mongo.cjs`. Actual `AiRuleCriteriaService.activateRevision` validates this input and then recomputes the authoritative committed criteria hash. No owner source, validation, fault seam, or assertion changed. The failed receipt remains immutable; root must rerun the corrected runner before claiming completion.
