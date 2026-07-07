# Phase 4 GKE Regression Risk Audit

Date: 2026-05-13

## Scope

Audit target: merge-forward of the latest product branch into the GKE migration
baseline.

- Current GKE branch: `codex/phase4-gke-regression-risk-audit`
- Current GKE commit audited: `0ab4a3298c78a335a54dbff1c46817932db4e2d0`
- Product branch compared: `origin/veyviz_hub_with_dashboard`
- Product commit compared: `26785dda9ad34213ec427929f45afb7a60d652b0`
- Merge base: `75fb887f5454a3243a74e292a6dabf90af892ae7`
- Comparison command family: `git diff HEAD...origin/veyviz_hub_with_dashboard`

This audit is review-only. It does not merge, deploy, push images, run cloud
commands, change product code, or modify Kubernetes runtime manifests.

## Outcome

FAIL for direct merge-forward without mitigation.

The product branch contains useful application changes, but it also carries VM
and Docker Compose runtime assumptions that conflict with the GKE baseline. The
GKE branch can merge product functionality only if the VM-only surfaces stay out
of base and production Kubernetes manifests, operator inputs, and GKE handover
docs.

## Product Delta Summary

- Product delta size: 1128 changed files, including generated graph analysis
  output.
- No product-branch delta was observed under `deploy/k8s/**` or
  `rendered/k8s/**`.
- High-risk changed areas include VM env examples, Docker Compose profiles,
  runtime config refresher code, VM startup scripts, media runtime generation,
  Redis publisher access, watchlist sync, and VM deployment runbooks.

## Risk Table

| ID | Risk | Affected files | Severity | Required mitigation | Validator that should catch it |
| --- | --- | --- | --- | --- | --- |
| P4-R1 | `runtime-config-refresher` is modified in the product branch and could be carried back into GKE as an active runtime path, reintroducing Docker socket, Docker API, local file rendering, and restart orchestration. | `services/runtime-config-refresher/src/main.mjs`; `services/runtime-config-refresher/src/renderers.mjs`; `services/runtime-config-refresher/src/renderers.test.mjs`; `docker-compose.vm.yml`; `vm-setup/start-stack.sh` | Critical | Keep `runtime-config-refresher` VM-only. Port only product manifest semantics into `runtime-config-controller` or shared runtime-config libraries. Do not add refresher images, Deployments, sidecars, Jobs, volumes, Docker socket mounts, or restart loops under `deploy/k8s/**` or `rendered/k8s/**`. | `node tools/k8s/validate-vm-helper-elimination.mjs`; `node tools/gke/validate-phase3-readiness.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan` |
| P4-R2 | Compose-only TLS sidecars and VM PKI init behavior could be treated as Kubernetes workloads during conflict resolution. | `.env.vm.example`; `docker-compose.vm.yml`; `docker/internal-http-pki/init.sh`; `docker/redis/start-tls.sh`; `vm-setup/render-runtime-env.sh`; `vm-setup/start-stack.sh` | Critical | Preserve the GKE model: Gateway/cert-manager/Secret Manager/approved secret delivery for TLS, and no Compose TLS proxy sidecars in base or production. Any certificate bootstrap must be an explicitly approved Kubernetes/platform primitive, not copied VM helper containers. | `node tools/k8s/validate-vm-helper-elimination.mjs`; `node tools/k8s/validate-all-kustomize.mjs` |
| P4-R3 | VM demo bootstrap containers and demo IAM/user bootstrap commands could leak into GKE production/base as permanent bootstrap jobs. | `docs/gcp-vm-new-project-tenant-deployment-runbook.md`; `docker-compose.vm.yml`; `services/topology/src/domains/topology/topology.controller.ts`; `services/topology/src/services/iam.service.ts`; `vm-setup/start-stack.sh` | High | Keep demo bootstrap disabled by default and VM/runbook-only. If GKE needs tenant bootstrap, create a separate reviewed migration job outside base production manifests with explicit operator approval and no default demo credentials. | `node tools/k8s/validate-vm-helper-elimination.mjs`; `node tools/k8s/validate-all-kustomize.mjs` |
| P4-R4 | Product Redis changes add direct external publisher workflows and additional Redis-backed runtime stores. In GKE this could expose Redis directly or make Redis look authoritative for analytics, watchlist, or live leases. | `docs/redis-external-publisher-access.md`; `docs/ai-service-redis-contract.md`; `docs/ai-service-lnpr-redis-contract.md`; `docs/ai-service-occupancy-redis-contract.md`; `.env.vm.example`; `docker-compose.vm.yml`; `services/topology/src/services/redis-publisher-access.service.ts`; `services/api-gateway/src/api/redis-publishers/**`; `apps/web/app/web-api/redis-publishers/**`; `services/watchlist/src/services/watchlist.store.ts`; `services/api-gateway/src/services/live-hd-lease-redis.store.ts`; `services/api-gateway/src/services/live-sd-transcode-lease-redis.store.ts` | Critical | GKE Redis must remain private, transient, bounded, and non-authoritative. External producers should use approved HTTPS/mTLS ingest unless a private-network exception is explicitly reviewed. No Redis `LoadBalancer`, `NodePort`, broad ingress, public host, credential-bearing URL, or durable restore claim may enter GKE. Watchlist durable state remains MongoDB/GCS-backed. | `node tools/gke/validate-phase3-readiness.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan`; `node tools/gke/validate-operator-inputs.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan`; add or extend a Kubernetes network-exposure validator for Redis Services |
| P4-R5 | Product media changes include raw RTSP/MQTT/Tailnet runbook paths, longer publish ticket TTLs, and optional direct UDP exposure. These can conflict with the GKE private media/MQTT posture if copied into manifests or operator inputs. | `.env.vm.example`; `docker-compose.vm.direct-udp.yml`; `docker-compose.vm.yml`; `vm-setup/render-mediamtx-config.py`; `docs/gcp-vm-new-project-tenant-deployment-runbook.md`; `services/api-gateway/src/services/rtsp-auth.service.ts`; `services/mqtt-bridge/src/index.ts`; `services/mqtt-bridge/src/topic-routing.ts`; `services/live-transcoder/main.py` | Critical | Keep raw RTSP and raw MQTT private by default. GKE public ingress remains HTTPS/WHEP/TURN or an approved public-mTLS machine ingress path. Do not expose RTSP/MQTT through public Services, Gateway routes, `hostPort`, or broad load balancers. Keep publish/read ticket TTLs bounded by the GKE media proof policy. | `node tools/k8s/validate-all-kustomize.mjs`; `node tools/gke/validate-phase3-readiness.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan`; add or extend a Kubernetes transport-topology validator for RTSP/MQTT/TURN exposure |
| P4-R6 | Product VM docs and env examples contain concrete project, host, IP, bucket, and Secret Manager naming examples. Copying those into GKE operator inputs or handover docs would violate the placeholder/operator-owned-input model. | `.env.vm.example`; `docs/deploy-vm.md`; `docs/gcp-vm-new-project-tenant-deployment-runbook.md`; `vm-setup/initialize-secret-manager.ps1`; `vm-setup/render-runtime-env.sh` | High | Do not merge real environment literals into GKE docs, examples, or operator input files. Keep GKE examples placeholder-only and require operator-owned values outside Git. Sanitize any product runbook content before referencing it from GKE handover docs. | `node tools/gke/validate-operator-inputs.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan`; `node tools/gke/validate-phase3-readiness.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan`; add a diff-time cloud-literal scanner for docs and examples |
| P4-R7 | Product/VM compatibility still references `GOOGLE_APPLICATION_CREDENTIALS` and storage clients that detect ADC via env. In GKE this can regress into service-account JSON key mounting instead of WIF. | `.env.vm.example`; `deploy-vm.md`; `docs/implementation-plan.md`; `services/alerts/src/services/storage.service.ts`; `services/recordings/src/services/storage.service.ts`; `services/reports/src/services/storage.service.ts`; `services/watchlist/src/services/storage.service.ts` | High | GKE workloads must use Workload Identity Federation or a documented non-GCP exception. Do not mount service-account JSON keys, set `GOOGLE_APPLICATION_CREDENTIALS` to a key file, or commit service-account JSON content. | `node tools/gke/validate-operator-inputs.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan`; `node tools/security/secret-hygiene-check.mjs`; add or extend a Kubernetes manifest scanner for `GOOGLE_APPLICATION_CREDENTIALS` and service-account JSON mounts |
| P4-R8 | Generated analysis and browser artifacts in the product delta are large and may contain copied paths, hostnames, or implementation details unrelated to the GKE baseline. | `apps/graphify-out/**`; `services/graphify-out/**`; `.playwright-mcp/**` | Medium | Exclude generated graph/browser artifacts from the GKE merge-forward unless a human explicitly reviews and sanitizes them. Keep generated evidence under `artifacts/` only when it is required and referenced by a task record. | `node tools/repo/check-large-files.mjs`; `node tools/security/secret-hygiene-check.mjs`; add a diff-time generated-artifact denylist for merge-forward reviews |

## Required Mitigation List

1. Merge product functionality into GKE selectively; do not perform a blanket
   product-branch overlay onto the GKE tree.
2. Preserve `runtime-config-controller` as the only Kubernetes runtime-config
   implementation. Treat `runtime-config-refresher` as VM-only compatibility.
3. Keep all forbidden VM helper names out of `deploy/k8s/**`,
   `rendered/k8s/**`, and production overlays.
4. Keep Redis private, bounded, and transient. Any direct external publisher
   path must be explicitly rejected for shared GKE or approved as a private
   network exception with ACL, TTL/MAXLEN, audit, and durable-store proof.
5. Keep raw RTSP and raw MQTT private by default. Do not translate VM direct
   UDP, Tailnet, or public-host examples into GKE public Services or Gateway
   routes.
6. Sanitize VM deployment docs before using them as GKE references. GKE
   operator inputs must remain placeholders or external operator-owned evidence.
7. Enforce WIF/Secret Manager delivery for GKE and block service-account JSON
   key usage in manifests, env examples, and operator inputs.
8. Drop generated analysis/browser artifacts from the merge-forward unless they
   are intentionally reviewed evidence.
9. Add or extend validators for gaps not fully covered today:
   Kubernetes Redis/RTSP/MQTT public exposure, `GOOGLE_APPLICATION_CREDENTIALS`
   mounts, cloud-literal docs/examples, and generated artifact denylisting.

## Validation Performed

Worktree preflight passed before audit:

```text
git rev-parse --show-toplevel
git branch --show-current
git status
```

Expected path, branch, and clean status were confirmed.

Required post-edit validation:

```text
git diff --check
```

Result: PASS.

Secret/cloud literal scan for this report:

```text
git diff -- docs/phase4-gke-regression-risk-audit.md | rg -i "<high-risk secret/cloud literal patterns>"
```

Result: PASS, no high-risk secret/cloud literals matched in this report diff.

Additional non-mutating GKE baseline check:

```text
node tools/k8s/validate-vm-helper-elimination.mjs
```

Result: PASS. The current GKE manifests still exclude the forbidden VM helper
names from base and production scope.

The report intentionally avoids copying concrete product project IDs, hostnames,
IP addresses, bucket names, or secret values from the product branch.
