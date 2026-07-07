# GKE Readiness Gate

This gate is the required go/no-go checklist before any Veyviz workload is
deployed to a GKE context. It is a deployment-readiness control only. It does
not claim production readiness, tenant cutover readiness, or customer traffic
readiness.

Initial status is `FAIL` for every gate until the named owner attaches the
evidence file and records a `PASS`. A single `FAIL`, missing evidence file, or
unknown owner blocks the GKE deployment.

Source references:

- `docs/k8s-image-build-inventory.md`
- `docs/k8s-greenfield-gke-bootstrap-runbook.md`
- `docs/k8s-media-proof-runbook.md`
- `docs/k8s-security-platform.md`
- `docs/k8s-connectivity-and-ingress.md`
- `docs/k8s-migration-runbook.md`
- `docs/adr/ADR-005-connectivity-and-ingress-model.md`
- `docs/adr/ADR-007-security-platform-wif-secrets-istio-velero.md`
- `docs/adr/ADR-008-migration-and-rollback-strategy.md`
- `tools/k8s/*`

## Checklist

Use `artifacts/gke-readiness/<YYYY-MM-DD>/` for gate evidence unless a reviewed
task record names another artifact folder.

| Gate | Owner | Evidence file | PASS/FAIL | Blocking status |
| --- | --- | --- | --- | --- |
| 1. All kustomize renders pass | Platform/SRE | `artifacts/gke-readiness/<YYYY-MM-DD>/kustomize-render.log` | FAIL | Blocking until every `deploy/k8s/**` and `rendered/k8s/**` kustomization renders without error. |
| 2. Service-pack consistency checks pass | Platform/SRE | `artifacts/gke-readiness/<YYYY-MM-DD>/service-pack-consistency.log` | FAIL | Blocking until catalog, tenant profile, and rendered decision checks agree. |
| 3. Image inventory complete | Release owner | `artifacts/gke-readiness/<YYYY-MM-DD>/image-inventory.log` | FAIL | Blocking until every workload image has an approved real image, explicit external image, or smoke-only exception. |
| 4. Placeholder safety scan passes | Security owner | `artifacts/gke-readiness/<YYYY-MM-DD>/placeholder-safety-scan.log` | FAIL | Blocking until rendered manifests and evidence contain no real secret values, service-account keys, unapproved cloud IDs, or live hostnames. |
| 5. Local smoke passes | Platform/SRE | `artifacts/gke-readiness/<YYYY-MM-DD>/local-smoke.log` | FAIL | Blocking until local bootstrap smoke renders and, when required, applies only to an approved local context. |
| 6. Media proof harness passes | Media owner | `artifacts/gke-readiness/<YYYY-MM-DD>/media-proof-summary.md` | FAIL | Blocking until the media proof harness has a bounded pass or explicitly blocks the deployment. |
| 7. WIF/Secret Manager inputs known | Security owner | `artifacts/gke-readiness/<YYYY-MM-DD>/wif-secret-manager-inputs.md` | FAIL | Blocking until KSA/GSA mapping, IAM scope, secret names, and delivery method are known without secret values. |
| 8. DB endpoints known | Data owner | `artifacts/gke-readiness/<YYYY-MM-DD>/db-endpoint-inputs.md` | FAIL | Blocking until Cloud SQL, Mongo, Redis, and required object-store endpoint references and owners are known. |
| 9. DNS/cert inputs known | Network owner | `artifacts/gke-readiness/<YYYY-MM-DD>/dns-cert-inputs.md` | FAIL | Blocking until DNS zone, hostnames, certificate issuer/solver, static IP policy, and mTLS/TURN decisions are known. |
| 10. Rollback/deletion path defined | Cutover lead | `artifacts/gke-readiness/<YYYY-MM-DD>/rollback-deletion-plan.md` | FAIL | Blocking until rollback owner, deletion commands, resource cleanup scope, and no-traffic guarantees are written down. |

## Gate Criteria

### 1. All Kustomize Renders Pass

Run:

```powershell
node tools/k8s/validate-all-kustomize.mjs *> artifacts/gke-readiness/<YYYY-MM-DD>/kustomize-render.log
```

Pass:

- validator exits `0`
- evidence lists every rendered kustomization checked
- no manifest render uses an unapproved production context or live values file

Fail:

- any kustomization render fails
- `kubectl` or kustomize tooling is missing
- rendered output requires secret values or operator-only live inputs to render

### 2. Service-Pack Consistency Checks Pass

Run:

```powershell
node tools/k8s/validate-service-pack-catalog.mjs *> artifacts/gke-readiness/<YYYY-MM-DD>/service-pack-catalog.log
node tools/k8s/validate-tenant-deployment-profile.mjs *> artifacts/gke-readiness/<YYYY-MM-DD>/tenant-profile.log
node tools/k8s/render-tenant-deployment-output.mjs *> artifacts/gke-readiness/<YYYY-MM-DD>/tenant-render.log
```

Pass:

- ServicePack and CapabilityPack catalogs agree with `deploy/k8s/base`
- disabled CapabilityPacks do not render tenant routes, APIs, jobs, callbacks,
  machine credentials, or tenant-dedicated resources
- rendered `service-pack-decisions.json` files reference only known packs

Fail:

- any enabled ServicePack lacks a matching CapabilityPack
- any rendered decision activates a disabled capability
- menu/route/service availability is driven by separate config instead of the
  tenant deployment contract

### 3. Image Inventory Complete

Run:

```powershell
node tools/k8s/validate-image-inventory.mjs *> artifacts/gke-readiness/<YYYY-MM-DD>/image-inventory.log
```

Pass:

- `docs/k8s-image-build-inventory.md` has a row for every workload image
- every image is one of:
  - approved immutable application image
  - approved external image with owner and version
  - local smoke-only image that is excluded from real GKE workload use
- all `:phase-1-scaffold` entries are either replaced or tracked as deployment
  blockers

Fail:

- any workload image is missing from the inventory
- any real GKE workload still relies on a scaffold tag
- any build source or Dockerfile gap lacks an owner and blocker note

### 4. Placeholder Safety Scan Passes

Run scans against changed manifests, rendered manifests, docs, and evidence:

```powershell
git diff --check *> artifacts/gke-readiness/<YYYY-MM-DD>/diff-check.log
git diff -- docs deploy/k8s rendered/k8s tools/k8s *> artifacts/gke-readiness/<YYYY-MM-DD>/readiness-diff.patch
Select-String -Path artifacts/gke-readiness/<YYYY-MM-DD>/readiness-diff.patch -Pattern "BEGIN PRIVATE KEY|service_account|client_secret|password=|mongodb://|postgres://|redis://|projects/[a-z0-9-]+|[a-z0-9-]+\.svc\.id\.goog" -CaseSensitive *> artifacts/gke-readiness/<YYYY-MM-DD>/placeholder-safety-scan.log
```

Pass:

- scan output has no real secret values, private keys, service-account JSON,
  credential-bearing URIs, unapproved project identifiers, or live hostnames
- placeholders remain shaped as `<GCP_PROJECT_ID>`, `<GKE_CLUSTER_NAME>`,
  `<APP_HOSTNAME>`, `<SECRET_NAME>`, and similar operator inputs
- evidence files contain names and references only, never secret values

Fail:

- any secret value or key material appears
- any committed file contains an unapproved real cloud project, host, bucket, or
  endpoint value
- any scan output is skipped or not reviewed by the security owner

### 5. Local Smoke Passes

Run:

```powershell
node tools/k8s/validate-local-cluster-bootstrap-smoke.mjs *> artifacts/gke-readiness/<YYYY-MM-DD>/local-smoke-static.log
powershell -File tools/k8s/run-local-cluster-bootstrap-smoke.ps1 *> artifacts/gke-readiness/<YYYY-MM-DD>/local-smoke.log
```

Pass:

- foundation namespaces render
- platform-core and runtime-config local smoke workloads render with smoke-only
  images
- cloud-only bindings, WIF annotations, Secret Manager CSI wiring, and
  scaffold-only custom kinds are excluded from local smoke output
- if apply mode is used, context is explicitly local

Fail:

- local smoke render or script exits non-zero
- script attempts a GKE, production, or unknown context
- smoke output includes cloud-only identity or secret delivery bindings

### 6. Media Proof Harness Passes

Run static harnesses:

```powershell
node tools/k8s/validate-media-proof-synthetic-rtsp.mjs *> artifacts/gke-readiness/<YYYY-MM-DD>/media-proof-synthetic-rtsp.log
node tools/k8s/media-proof/check-mediamtx-readiness.mjs *> artifacts/gke-readiness/<YYYY-MM-DD>/media-proof-mediamtx.log
node tools/k8s/media-proof/check-turn-signaling.mjs *> artifacts/gke-readiness/<YYYY-MM-DD>/media-proof-turn-signaling.log
node tools/k8s/media-proof/check-live-transcoder.mjs *> artifacts/gke-readiness/<YYYY-MM-DD>/media-proof-live-transcoder.log
```

If an approved disposable namespace is available, also follow
`docs/k8s-media-proof-runbook.md` and write:

```text
artifacts/media-proof/<YYYY-MM-DD>/summary.md
```

Copy or link that summary from:

```text
artifacts/gke-readiness/<YYYY-MM-DD>/media-proof-summary.md
```

Pass:

- synthetic RTSP publisher remains internal-only and uses generated media
- MediaMTX, signaling, TURN posture, live-transcoder, runtime-config manifest,
  restart/reconnect, and private-first checks either pass or explicitly block
- summary states the exact bounded claim and gaps

Fail:

- raw RTSP or MQTT becomes public by default
- TURN is routed through public HTTPS Gateway
- WHEP/browser playback is claimed without decoded frame evidence
- runtime-config enforcement is claimed when the status is scaffold-only

### 7. WIF/Secret Manager Inputs Known

Evidence file must list, without values:

- workload Kubernetes service accounts
- mapped Google service account names or explicit no-GSA-needed exceptions
- per-workload IAM roles and resource scope
- Secret Manager secret resource names
- delivery method: CSI mount, External Secrets-style sync, or direct SDK read
- generated Kubernetes Secret backup exclusion labels, when sync is used
- owner for secret version rollout and rollback

Pass:

- every Google Cloud API caller has a WIF plan
- no application pod uses service-account JSON keys
- no workload identity has project-wide editor/admin or project-wide Secret
  Manager accessor
- Secret Manager values stay out of Git, ConfigMaps, logs, and evidence

Fail:

- any workload needs Google Cloud API access but lacks a KSA/GSA/IAM plan
- any service-account key file is planned or mounted
- any secret value appears in evidence

### 8. DB Endpoints Known

Evidence file must list, without credentials:

- Keycloak PostgreSQL endpoint reference and backup/PITR owner
- forensics PostgreSQL endpoint reference and backup/PITR owner
- Mongo endpoint reference and backup or dump owner
- Redis endpoint reference, TTL/retention policy owner, and flush/recreate
  drill owner
- object-store bucket or prefix references for alert, watchlist, recording,
  report, and forensics objects when those packs are in scope
- network path for each store: private IP, private service connect, connector,
  or approved equivalent

Pass:

- all required endpoint references and owners are known
- no credential-bearing URI is written to evidence
- Redis is documented as transient and non-authoritative
- backup/restore proof owner is named for each durable store

Fail:

- any required database or object authority is unknown
- any store is publicly exposed by default
- Redis is treated as a business-data restore source

### 9. DNS/Cert Inputs Known

Evidence file must list:

- DNS managed zone owner
- app, IdP, connector bootstrap, and optional machine-ingress hostnames
- public HTTPS Gateway ownership and static IP policy
- certificate issuer and DNS01/HTTP01 solver plan
- mTLS machine hostname and client certificate owner when `public-mtls` is used
- private DNS names for machine/media ingress when private connectivity is used
- TURN edge address plan separate from public HTTPS

Pass:

- browser, machine, media, and TURN surfaces are separated
- Redis, MongoDB, PostgreSQL, raw MQTT, raw RTSP publish, internal metrics, and
  internal actuators are not exposed through public HTTPS
- certificate lifecycle and revocation owner are known
- rollback owner for DNS/cert changes is named

Fail:

- public HTTPS Gateway is used for raw RTSP, raw MQTT, Redis, or database access
- TURN address is treated as the same decision as HTTPS static IP
- production DNS or certificate changes are planned without a named rollback
  approver

### 10. Rollback/Deletion Path Defined

Evidence file must include:

- deployment scope and exact context that would be targeted
- rollback approver and communication channel
- no-tenant-traffic guarantee for bootstrap or smoke-only deployments
- namespace delete commands for smoke overlays
- cluster delete command shape using placeholders only
- resource cleanup list for DNS records, static IPs, IAM bindings, GSAs, Secret
  Manager names, buckets, database targets, Redis targets, and GitOps apps
- VM/Compose standby position when tenant cutover is in scope
- data reconciliation owner for any active writer

Pass:

- rollback is tenant-scoped and ServicePack-scoped where possible
- deletion is explicit and requires operator approval
- VM/Compose rollback path is not decommissioned by this gate
- durable PostgreSQL, MongoDB, and object-store authorities are the data repair
  sources; Redis is not

Fail:

- rollback owner is missing
- deletion path is destructive without approval boundaries
- rollback depends on Redis snapshots for business data
- GKE is allowed to become an active writer before rollback and data
  reconciliation are defined

## Final Go/No-Go Rule

GKE deployment is allowed only when all checklist rows are `PASS`, every
evidence file exists, and the owners have reviewed the artifact folder. This
approval means only that the requested GKE deployment can proceed. It does not
mean production readiness, tenant migration readiness, cutover approval, DNS
change approval, or customer traffic approval.
