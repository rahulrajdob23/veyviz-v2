# GKE Execute-Readiness Evidence Pack

This Lane 9 pack is documentation and validation only.

No image push, SBOM upload, provenance upload, signing action, digest capture, GKE bootstrap, Workload Identity binding, Secret Manager write, Cloud SQL action, MongoDB action, Redis action, GCS bucket action, DNS change, Terraform action, Kubernetes apply, platform-core deployment, media proof execution, backup restore, rollback rehearsal, pilot deployment, production change, or cutover is performed by this lane.

Validate the pack with:

```powershell
node tools/gke/validate-execute-readiness-evidence.mjs --mode plan
```

`--mode execute` is refused.

## Purpose

Lane 8 proved Phase 3 is still blocked for real execution. This pack turns that result into an operator-facing checklist so no execute lane starts without known inputs, approvals, evidence paths, and rollback/safety checks.

This pack does not approve execution. It defines what must be ready before a later execute lane can be requested.

## Evidence Matrix

| Blocked lane | Required operator inputs | Required approvals | Plan-mode command generator | Later execute command category | Evidence artifact path | Rollback/safety check | PASS/FAIL gate before proceeding |
| --- | --- | --- | --- | --- | --- | --- | --- |
| real image push | Approved operator input YAML; Artifact Registry host and repository; registry authentication method; commit SHA; final image target list | Release owner; registry owner; security owner; workload owners for deferred images | node tools/gke/generate-image-publish-commands.mjs <operator-inputs.yaml> --mode plan | Image publish execute category: build, tag, push, and upload release artifacts from an approved operator shell | artifacts/gke-execute-readiness/<YYYY-MM-DD>/image-push.md | Rollback: keep base manifests scaffolded; remove failed tags only by reviewed digest cleanup policy; safety: no overlay pin without digest evidence | PASS only with push logs, image refs, and review sign-off; FAIL/BLOCKED when any image lacks approved push evidence |
| real SBOM/provenance/signing | Approved SBOM tool; provenance format; signing identity; scanner policy; exception workflow | Security owner; release owner; compliance owner; signing-key custodian | node tools/gke/generate-image-publish-commands.mjs <operator-inputs.yaml> --mode plan | Release evidence execute category: SBOM generation, vulnerability scan, provenance attestation, signing, and verification | artifacts/gke-execute-readiness/<YYYY-MM-DD>/sbom-provenance-signing.md | Safety: reject unsigned or unscanned images; rollback: revoke or rotate compromised signing material and block digest promotion | PASS only with SBOM, provenance, scan, signing, and verification evidence; FAIL/BLOCKED if any artifact is missing |
| immutable digest capture | Pushed internal image refs; approved mirrored external image refs; digest capture tool; overlay pinning target list | Release owner; platform owner; security owner; service owners | node tools/gke/generate-image-publish-commands.mjs <operator-inputs.yaml> --mode plan | Digest capture execute category: capture immutable image digests and prepare reviewed overlay pinning change | artifacts/gke-execute-readiness/<YYYY-MM-DD>/digest-capture.md | Rollback: do not patch overlays until digest review passes; safety: revert digest pinning if scan or provenance evidence is revoked | PASS only with immutable digests tied to approved artifacts; FAIL/BLOCKED if any digest is mutable, absent, or unreviewed |
| external image mirror/approval/digest evidence | External image source list; mirror registry; scan policy; license review inputs; owner exceptions if not mirrored | Media owner; identity owner; release owner; security owner; license/compliance owner | node tools/gke/generate-image-publish-commands.mjs <operator-inputs.yaml> --mode plan | External image execute category: mirror, scan, sign or approve exception, and capture digest evidence | artifacts/gke-execute-readiness/<YYYY-MM-DD>/external-image-mirror.md | Safety: test-only images cannot become production workloads; rollback: remove rejected mirror refs and keep upstream base refs unchanged | PASS only when every production external image has approval, scan, mirror or exception, and digest evidence; FAIL/BLOCKED otherwise |
| real GKE bootstrap | Approved project; region; cluster name; VPC/subnet; secondary ranges; control-plane CIDR; node pool sizing; authorized networks | Platform owner; network owner; security owner; cost owner; operations owner | node tools/gke/generate-gke-bootstrap-commands.mjs <operator-inputs.yaml> --mode plan | GKE bootstrap execute category: enable reviewed prerequisites, create cluster and node pools, then verify context | artifacts/gke-execute-readiness/<YYYY-MM-DD>/gke-bootstrap.md | Rollback: documented cluster and node pool deletion plan with no tenant traffic; safety: explicit target context and no production DNS change | PASS only with reviewed bootstrap command transcript and context verification; FAIL/BLOCKED if any network, cost, or security approval is missing |
| real WIF/Secret Manager execution | KSA/GSA map; IAM scopes; Secret Manager names; secret delivery method; secret version owners; backup-exclusion labels | Security owner; platform owner; workload owners; secret owners | node tools/gke/generate-wif-secret-manager-commands.mjs <operator-inputs.yaml> --mode plan | Identity and secret execute category: bind WIF, create secret names, grant scoped access, and verify delivery without values in Git | artifacts/gke-execute-readiness/<YYYY-MM-DD>/wif-secret-manager.md | Safety: service-account JSON keys forbidden; rollback: remove IAM bindings or roll back secret versions by owner approval | PASS only with least-privilege IAM and secret-delivery evidence; FAIL/BLOCKED if any workload lacks scoped identity or secret owner |
| real data-plane provisioning | Cloud SQL, MongoDB, Redis, GCS, backup, PITR, restore-test, and private connectivity inputs outside Git | Data owner; platform owner; security owner; backup/DR owner; domain owners | node tools/gke/generate-data-plane-commands.mjs <operator-inputs.yaml> --mode plan | Data-plane execute category: provision reviewed stores, configure private endpoints, enable backups, and record restore prerequisites | artifacts/gke-execute-readiness/<YYYY-MM-DD>/data-plane-provisioning.md | Safety: Redis remains transient/cache/stream only; rollback: delete unused greenfield stores only after data-owner approval | PASS only with private endpoint, backup/PITR, and owner evidence for each durable store; FAIL/BLOCKED if any store or restore owner is missing |
| platform-core live deployment | Approved image digests; cluster context; namespace; WIF/Secret Manager evidence; data-plane evidence; ingress inputs; smoke accounts | Platform owner; security owner; identity owner; release owner; operations owner | node tools/gke/validate-phase3-readiness.mjs <operator-inputs.yaml> --mode plan | Platform-core deployment execute category: render, diff, apply approved manifests, and run bounded smoke checks | artifacts/gke-execute-readiness/<YYYY-MM-DD>/platform-core-live-deployment.md | Rollback: namespace or pack-scoped rollback plan; safety: no tenant traffic until smoke and identity checks pass | PASS only with platform-core smoke, auth, health, and rollback evidence; FAIL/BLOCKED if any prerequisite or no-traffic guarantee is missing |
| live media proof execution | Disposable namespace; synthetic source; approved private media ingress; TURN plan; MQTT plan; runtime config; evidence capture owner | Media owner; network owner; security owner; operations owner | node tools/gke/validate-phase3-readiness.mjs <operator-inputs.yaml> --mode plan | Media proof execute category: deploy bounded proof overlay, verify signaling/TURN/MediaMTX/transcoder, and capture decoded-frame evidence | artifacts/gke-execute-readiness/<YYYY-MM-DD>/live-media-proof.md | Safety: no raw RTSP or raw MQTT on public HTTPS; rollback: remove proof namespace and temporary routes after test | PASS only with bounded media proof summary and teardown evidence; FAIL/BLOCKED if any private/media boundary is unproven |
| backup/restore verification | Cloud SQL backup/PITR settings; MongoDB backup plan; GCS lifecycle/versioning; Secret Manager versioning; Kubernetes object backup; Redis recreation drill | Backup/DR owner; data owner; platform owner; security owner; domain owners | node tools/gke/validate-phase3-readiness.mjs <operator-inputs.yaml> --mode plan | Backup/restore execute category: run isolated restore drills and record RPO/RTO and readback evidence | artifacts/gke-execute-readiness/<YYYY-MM-DD>/backup-restore.md | Safety: restore into isolated targets; Redis restore is recreate/flush only; rollback: abandon failed restore targets without touching source data | PASS only with isolated restore and readback evidence for durable stores; FAIL/BLOCKED if any restore path or owner is missing |
| rollback rehearsal | Target scope; rollback approver; communication channel; cleanup list; no-traffic guarantee; data reconciliation owner | Cutover lead; operations owner; platform owner; data owner; security owner | node tools/gke/validate-phase3-readiness.mjs <operator-inputs.yaml> --mode plan | Rollback rehearsal execute category: run controlled rehearsal for namespace, pack, image, ingress, and data-plane rollback steps | artifacts/gke-execute-readiness/<YYYY-MM-DD>/rollback-rehearsal.md | Rollback: rehearsal must prove the rollback itself; safety: no destructive cleanup without explicit action-time approval | PASS only with rehearsal transcript, timing, owner sign-off, and residual risk log; FAIL/BLOCKED if rollback is untested or unsafe |
| pilot deployment | Pilot tenant/cell; approved images; GKE and data-plane evidence; identity evidence; DNS/ingress plan; support coverage; go/no-go owner | Product owner; customer/pilot owner; operations owner; security owner; release owner; cutover lead | node tools/gke/validate-phase3-readiness.mjs <operator-inputs.yaml> --mode plan | Pilot execute category: deploy bounded pilot scope after all prerequisite execute lanes pass and monitor SLO/security gates | artifacts/gke-execute-readiness/<YYYY-MM-DD>/pilot-deployment.md | Safety: pilot has rollback and support window; rollback: return traffic to prior stable path and reconcile data owners | PASS only after every prerequisite execute lane has PASS evidence and pilot owner approves scope; FAIL/BLOCKED if any prior gate is incomplete |

## Validation Contract

The validator checks that every blocked lane from `tools/gke/validate-phase3-readiness.mjs` appears in the matrix and has:

- required operator inputs
- required approvals
- a plan-mode command generator or validator command
- a later execute command category
- an evidence artifact path under `artifacts/gke-execute-readiness/<YYYY-MM-DD>/`
- a rollback or safety check
- a PASS/FAIL or BLOCKED gate before proceeding

## Guardrails

- This pack is not approval to execute.
- Real project IDs, registry hosts, credentials, service-account keys/emails, private keys, DNS names, bucket names, database URLs, Redis URLs, Mongo URLs, Secret Manager paths/values, and secret values must remain outside Git.
- Production and tenant cutover claims remain blocked until execute lanes produce reviewed evidence.
- Redis remains transient/cache/stream only; restore evidence must come from durable stores and approved backup systems.

## Required Validation

Run:

```powershell
node tools/gke/validate-phase3-readiness.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan
node tools/gke/validate-execute-readiness-evidence.mjs --mode plan
node --test tools/gke/validate-execute-readiness-evidence.test.mjs
git diff --check
```

Then scan changed files for real project IDs, registry hosts, credentials, service-account keys/emails, private keys, DNS names, bucket names, database URLs, Redis URLs, Mongo URLs, Secret Manager paths/values, and secret values.
