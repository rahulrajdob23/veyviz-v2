# Production GKE Terraform Helm Test Matrix

This matrix applies only to the `veyviz-product` production path: Cloud Build
images, Terraform-managed cloud infrastructure, and a digest-pinned Helm
release in the `veyviz-product` GKE cluster and namespace. Compose/VM results
are local or legacy validation evidence and cannot satisfy a production gate.

## Scope

This is the day-one proof matrix for deploying Veyviz Hub with Terraform and
Helm. It covers two tenant simulations:

- `premium-cell`: tenant-dedicated namespace, Redis, PostgreSQL, buckets, and
  service-pack runtime.
- `shared`: shared namespace/runtime services with tenant-scoped data and
  negative cross-tenant checks.

Production uses these public product hostnames:

- `hub.veyviz.com`
- `hubingest.veyviz.com`

## Static Gates

| Gate                     | Command                                                                                                             | Pass condition                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Tenant config            | `pnpm run deploy:config:validate`                                                                                   | shared and premium-cell configs are internally consistent                                            |
| Cloud Build image config | `pnpm run deploy:cloudbuild:validate`                                                                               | all 22 internal images are built through Cloud Build top-level `images` with provenance verification |
| Helm runtime render      | `pnpm run deploy:helm:render && pnpm run deploy:helm:validate`                                                      | chart renders Deployments/StatefulSets/Jobs/Services, not only configmaps                            |
| Runtime placeholders     | `pnpm run deploy:helm:validate:runtime`                                                                             | rendered runtime manifests contain no `<env>`, `<project-id>`, `<version>`, or similar placeholders  |
| Production image policy  | `pnpm run deploy:helm:validate:prod`                                                                                | every rendered workload image uses `@sha256`                                                         |
| Kustomize parity source  | `node tools/k8s/validate-all-kustomize.mjs`                                                                         | source overlays remain renderable                                                                    |
| Day-one parity           | `node tools/k8s/validate-production-day-one-parity.mjs`                                                             | no deferred external-ingest workloads and day-one packs remain visible                               |
| Runtime config RBAC      | `node tools/k8s/validate-runtime-config-controller-rbac.mjs`                                                        | topology can request/status runtime config reconciliation                                            |
| Image inventory          | `node tools/k8s/validate-image-inventory.mjs`                                                                       | internal/external/deferred image inventory is explicit                                               |
| Secret/WIF plan          | `node tools/gke/generate-wif-secret-manager-commands.mjs examples/gke/operator-inputs.placeholder.yaml --mode plan` | required service groups, KSAs, and secret shells are known                                           |

## Deployment Gates

| Gate                   | Proof                                                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Terraform plan         | `terraform plan` shows create/update only for the intended project, region, cluster, data plane, Artifact Registry, WIF, and tenant resources |
| Terraform apply        | apply log plus outputs for cluster, network, Artifact Registry, Redis, Cloud SQL, buckets, service accounts, and secret names                 |
| Helm install           | `helm upgrade --install` succeeds for premium-cell and shared simulation releases                                                             |
| Kubernetes convergence | all pods ready, no crash loops, migrations complete as Jobs, no `forensics-migrate` Deployment                                                |
| Public edge            | `hub` and `idp-admin` route through browser/admin HTTPS edge, `ingest` routes through mTLS machine edge                                       |
| Private raw protocols  | RTSP, MQTT, Redis, Mongo, PostgreSQL, and internal service ports are not public                                                               |

## Product Proof Matrix

After Terraform apply, Helm install, Kubernetes convergence, and edge/DNS
readiness, use the reusable runner instead of launching ad hoc commands:

```powershell
$env:E2E_WEB_NO_SERVER = "1"
$env:E2E_WEB_BASE_URL = "https://hub.veyviz.com"
$env:E2E_DEFAULT_TENANT = "<premium-cell-tenant-a>"
$env:E2E_IGNORE_HTTPS_ERRORS = "1"
$env:E2E_PROD_ADMIN_USERNAME = "<tenant-a-admin-user>"
$env:E2E_PROD_ADMIN_PASSWORD = "<tenant-a-admin-password>"
$env:E2E_PROD_VIEWER_USERNAME = "<tenant-a-viewer-user>"
$env:E2E_PROD_VIEWER_PASSWORD = "<tenant-a-viewer-password>"

node tools/deploy/product-proof-runner.mjs --list
node tools/deploy/product-proof-runner.mjs --dry-run
node tools/deploy/product-proof-runner.mjs --run
```

Optional tenant-B simulation uses the same live host with different tenant and
credential inputs. If any tenant-B value is missing, the runner records that
part as skipped with the missing variable names rather than pretending the
cross-tenant proof ran:

```powershell
$env:E2E_TENANT_B = "<shared-or-second-premium-cell-tenant>"
$env:E2E_TENANT_B_ADMIN_USERNAME = "<tenant-b-admin-user>"
$env:E2E_TENANT_B_ADMIN_PASSWORD = "<tenant-b-admin-password>"
$env:E2E_TENANT_B_VIEWER_USERNAME = "<tenant-b-viewer-user>"
$env:E2E_TENANT_B_VIEWER_PASSWORD = "<tenant-b-viewer-password>"
node tools/deploy/product-proof-runner.mjs --run
```

The default plan is read-only for production. Device/live-media convergence and
service-client bootstrap flows are intentionally skipped unless mutation proof
is explicitly requested:

```powershell
$env:E2E_PROD_MUTATION_TESTS = "1"
node tools/deploy/product-proof-runner.mjs --run --allow-mutation-tests
```

| Product area                | Premium-cell proof                                                                                                      | Shared two-tenant proof                                        | Existing tests to use                                                |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------- |
| Dashboard                   | KPIs render for mall, zones, cameras; report send action works                                                          | tenant A data never appears in tenant B                        | `prod-matrix.spec.ts`, topology `dashboard.service.spec.ts`          |
| Cameras online              | device registration, heartbeat, online/offline transition, registry view                                                | tenant-scoped camera inventory                                 | topology camera/device specs, `prod-device-live-matrix.spec.ts`      |
| Alerts fly-in               | live alert creates right-side fly-in, actions visible, alert count updates                                              | alert stream isolated by tenant                                | alerts service specs, websocket/load alert checks                    |
| Alerts tab                  | filter by severity/type/camera/time, open alert, image and recording clip load                                          | alert detail cannot cross tenant                               | alerts specs, recordings specs, `prod-matrix.spec.ts`                |
| Analytics                   | mall, zone, and camera graphs reconcile with seeded telemetry                                                           | tenant A analytics not visible to tenant B                     | analytics specs, loadtest analytics/occupancy                        |
| Live                        | all cameras listed; eye button opens scoped player; SD/MQTT JPEG fallback; HD/WHEP path; demand leases release on close | scoped cameras only; cross-tenant stream token denied          | `live.spec.ts`, `prod-device-live-matrix.spec.ts`, media proof tools |
| Recordings                  | list, filter, clip playback, signed URL download, evidence image                                                        | recording object/key prefix isolated                           | recordings specs, local runbook E2E                                  |
| Forensics                   | callback, search, approved recording deep link, migration job proof                                                     | tenant-scoped searches and callbacks                           | `forensics.spec.ts`, `prod-forensics.spec.ts`, forensics service e2e |
| Watchlist                   | CRUD, face image upload scan, match sync, Redis flush recovery from Mongo/GCS                                           | tenant A people/matches never appear in tenant B               | `watchlist.spec.ts`, watchlist store/storage specs                   |
| LNPR                        | recognition event, vehicle evidence, settings, denied role path                                                         | tenant-scoped plate events                                     | `lnpr.spec.ts`, `live-lnpr.spec.ts`, `prod-lpr.spec.ts`              |
| Operations ledger           | rule fires from real event, evidence stored, dashboard row opens                                                        | ledger object auth denies other tenant                         | analytics/API operations-ledger specs                                |
| Access and control          | admin/viewer/service-client/device roles; revoke session/cert; forbidden paths audited                                  | cross-tenant and lower-role denials audited                    | auth/IAM specs, `access-control-enterprise-readiness-test-plan.md`   |
| Settings                    | save settings, reload, prove persistence                                                                                | tenant-specific settings only                                  | settings route via prod matrix plus focused UI test to add           |
| Site topology               | mall, zones, cameras, calibration/drawing tools, runtime config reconcile                                               | topology IDs tenant-scoped                                     | topology service specs, calibration specs                            |
| Reports                     | generate report, email/send path or recorded send stub, PDF/object scan                                                 | report object prefix isolated                                  | report service specs, report template E2E                            |
| Integrations                | signed webhook accepted, bad signature denied, retry/DLQ/audit                                                          | tenant-specific destination/secrets                            | integration-dispatcher tests plus live webhook proof                 |
| Bootstrap/service client    | enrollment package, bootstrap token, mTLS cert, rotate/revoke cert                                                      | service-client cannot enroll into other tenant                 | service-client onboarding and API gateway mTLS specs                 |
| External AI ingest          | valid mTLS callbacks accepted; missing/invalid cert rejected; spoofed cert headers overwritten                          | cert maps to one tenant only                                   | API gateway machine-ingest and service-client tests                  |
| Redis                       | auth Redis holds current session state only; main Redis handles cache/streams; flush does not lose durable product data | shared Redis keys are tenant-prefixed and denied across tenant | Redis publisher specs, memory/occupancy checks                       |
| Tailscale/private connector | connector can reach private media/control endpoints; internet cannot reach raw protocols                                | connector identity tenant-scoped                               | connectivity runbook plus live network proof                         |

## Evidence Package

Each production test run must save:

- Terraform plan/apply logs.
- Helm rendered manifest and release status.
- Image digest, SBOM, provenance, scan, and signing evidence.
- Playwright HTML report and screenshots/videos for UI flows.
- API/mTLS curl logs for ingest/bootstrap positive and negative cases.
- Kubernetes pod/event snapshots.
- Cloud Logging/Monitoring alert snapshots.
- Backup/restore and rollback rehearsal logs.

## Current Known Gap

As of this repo state, Helm renders runtime workloads and the shared/premium
runtime placeholder gates pass. Strict production digest mode still requires
Cloud Build-pushed image digests and immutable `@sha256` pins before a live GKE
product proof can be claimed. No live GKE product proof should be claimed until
those digest values are supplied, the digest gate passes, and the Helm release
converges.
