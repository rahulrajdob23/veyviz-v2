# MR01 authority tail — runnable retained preparation

Status: original authority admission EXIT0/PASS2; process closed. Current retained certificate has topology_sync/calibration_readiness only and cannot authorize measurements. Main is syntax-passed preparation, NOT executed; no new client, clone, frame or cold yet.

Own only new drawing/MR01-authority-* artifacts. Wait for root/Watchlist exact Alerts compiled readiness; no product/build/ledger/context edits.

Reusable prefix: MR01-authority-readonly-admission.json/.cjs/.log, current-user DPAPI dummy roundtrip and native DeviceIdentity PG registry/certificate/purpose read. No repeat.

Source/DTO review: actual POST /api/topology/measurement-frames/v2; OidcGuard certificate branch creates req.user, MtlsCertificateStatusService looks up native certificate/capability, InternalOrServiceClientMediaIngestGuard resolves actual IAM camera scope. No fixture req.user assignment. V2 frame schema uses registryId/projectionSeq/ruleTargets/binding IDs, no cameraId/cursor invention. Alert rule/geometry identities are payload.aiRule fields. Expected independent O1 rule IDs are queue-rule/crowd-rule, gte thresholds10/15.

MR01-authority-native-tail.cjs first reads native projection/camera ownership and verifies every original row has the retained tenant BEFORE clone writes. Then ONE exact clone of original neither DB; ONE native-issued ai_rule_measurements_ingest client in a new owned identity PG DB; native IAM role/binding and native policy audit; genuine TLS peer-to-trusted-header reconstruction with incoming auth headers stripped; actual Gateway guards/controller and Analytics/Alerts/Topology owners. Native projection seq+1 permits documented publisher handover. Four per-event detection counts0/1/1/2; episode opening counts governed separately. Actual workflow outbox persisted, dispatch/providers disabled. One independent cold to be created/run only after success.

Next command, after compiled readiness (host escalation FIRST, heap192):

```powershell
$env:NODE_OPTIONS='--max-old-space-size=192'
node artifacts/workflow-recovery-20261001/execution/drawing/MR01-authority-native-tail.cjs *> artifacts/workflow-recovery-20261001/execution/drawing/MR01-authority-native-tail.log
$mr01Exit=$LASTEXITCODE
Get-Content artifacts/workflow-recovery-20261001/execution/drawing/MR01-authority-native-tail.log -Tail 2
exit $mr01Exit
```

Stop at first actual runtime fault; preserve completed prefix/new identity rather than restarting the phase. Syntax/source review is not runtime completion. No deployed ingress, physical inference, MQTT or real notification claim.
