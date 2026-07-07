# Deployment Final Proof

Date: 2026-07-04
Branch: `codex/fpc-deploy`
Source commit: `49113f148dfc0d2600bf4ba0088940040c795654`
Environment: `vevyiz-tenants` / namespace `vevyiz-tenants`
Status: `NO_GO_BLOCKED`

## Result

Cloud Build succeeded for the final source commit and pushed 22 first-party images by digest. Terraform apply and Helm upgrade/install were not run because deployment preconditions are not satisfied.

## Cloud Build

- Build ID: `90f82277-f219-499f-8327-ec5e2b6d24dc`
- Status: `SUCCESS`
- Tag: `fpc-49113f148dfc-20260704T093727Z`
- Log URL: https://console.cloud.google.com/cloud-build/builds;region=asia-south1/90f82277-f219-499f-8327-ec5e2b6d24dc?project=700179369210
- Digest count: `22`

| Image | Digest |
| --- | --- |
| `alerts-service` | `sha256:1495f2f9a9977ba001827fae1151b6eeb6fda7cee4e270b35a93fc76c2f94610` |
| `analytics-service` | `sha256:6df164b9f978cc5d0ef0a4c1d381369dd08e0abe83c932a6c6e90502efc179a6` |
| `api-gateway` | `sha256:6be01a40133b8f17cdaf847651dae95a08a64751fee22c38074b07e854c5cc6e` |
| `cloud-processor` | `sha256:6a23b57841eb2559119b34163f46e98a6c628ea4843b7295afa8fbae00021d8b` |
| `device-identity-service` | `sha256:fcec0ea4cee1802bb4b60640fd151b52fd62af6cd9e0c1a689afd0c96798ff74` |
| `forensics-service` | `sha256:22e4c4cf05e5b2c998d6ad18badd70adb141c9030fb59acf65dd7f3cbcfbfa00` |
| `integration-dispatcher` | `sha256:33f99faa267489b6d2dd0705cf6a8d1548d62eb01b71e1369137b9f96793baab` |
| `keycloak` | `sha256:bd7e7ef9471da7d4c72ade271c08ced35cd1b27a19a309fc366e0e22cdb71df3` |
| `lpr-service` | `sha256:32588ea774d14d245adbb4607c7183e57b338d0067b8f45cf2af14f1e306a9ee` |
| `legal-service` | `sha256:dea1a72a11c3627de10ed535957c7eb390f91244f745c4580778387f881a54b6` |
| `policy-audit-service` | `sha256:4060bc20e5ff780390dfb9896e41d6a240bdb5909a246ab13ae332be4daf0307` |
| `redis-publisher-bridge` | `sha256:cbc67190a1fa7728b262b5eae08a6ab0f671f6b6301b517d2a232bc47047ecec` |
| `live-transcoder` | `sha256:a39cfe90916dfe4200a7586eea791f334cf7462548394f2d7753b5bbf706b264` |
| `mqtt-bridge` | `sha256:d66ab64873fd3d16e569853133761d7bc197eedc662e64e78e2cb2472eb08de0` |
| `operations-ledger-service` | `sha256:a7966744ac1b770ecd00f3644eccdf4f3bfbfec9e8aea146baef828508045128` |
| `recordings-service` | `sha256:2844e590e95f6779bbd982385ab65616aaea46fa10d37484918b4fb3cd6a9fc9` |
| `reports-service` | `sha256:98ca0b754b057d0976a79d9f3562e19825c2dd3f4e41e6a8a00413f539991c00` |
| `runtime-config-controller` | `sha256:04b1c0cc970e24363788530e3a18560127e1e7933c8074241e6857a51a5cdfd2` |
| `signaling` | `sha256:b8b866149a7b3d795c46f98b07d8b21ec0d722021da20ab92d4397a35921f8d7` |
| `topology-service` | `sha256:75d40b021b9e413b54160685ebf866c05926f09225c9a28a3dec0ee2110948d2` |
| `watchlist-service` | `sha256:d07c5e3eb08ae1421597e60a4ad681cc768c45e6c7188fb776dbab2f0607158c` |
| `web` | `sha256:4bcc2a8f9ea50b6636a85582764e92ac886c89f8bb660c07de7882df20a84a83` |

## Terraform

- Init: passed.
- Validate: passed.
- Plan: `terraform plan -detailed-exitcode` returned `2`.
- Summary: `Plan: 4 to add, 0 to change, 4 to destroy.`
- Apply: not run.

Blocked replacements:
- `module.tenant_cell.google_secret_manager_secret_version.runtime["vevyiz-tenants-premium-cell-alerts-smtp-password"]`
- `module.tenant_cell.google_secret_manager_secret_version.runtime["vevyiz-tenants-premium-cell-alerts-twilio-auth-token"]`
- `module.tenant_cell.google_secret_manager_secret_version.runtime["vevyiz-tenants-premium-cell-reports-smtp-pass"]`
- `module.tenant_cell.google_secret_manager_secret_version.runtime["vevyiz-tenants-premium-cell-reports-smtp-user"]`

## Helm

- Current release: `vevyiz-tenants` revision `149`, status `deployed`.
- Helm lint with digest overlay: passed.
- Helm template with digest overlay: passed, `17391` rendered lines.
- Helm digest-mode validator: failed because support/external images are still tag-based or not mirrored by digest.
- Helm upgrade/install: not run.

Non-digest images still present:
- `docker.io/library/haproxy:2.9-alpine`
- `clamav/clamav:stable`
- `gcr.io/cloud-sql-connectors/cloud-sql-proxy:2.18.3`
- `bluenviron/mediamtx:1.15.5`
- `coturn/coturn:4.5.2`
- `mongo:7`
- `vernemq/vernemq:1.13.0`
- `registry.k8s.io/kubectl:v1.30.0`

## Blockers

- `terraform-plan-secret-version-replacement`: Approve provider credential rotation or adopt/import/preserve existing secret versions so Terraform plan is clean.
- `external-support-images-not-digest-pinned`: Mirror or pin every support image by approved Artifact Registry digest and rerun Helm digest validation.
- `no-helm-upgrade-or-runtime-convergence`: After Terraform and digest blockers clear, run Helm upgrade/install with digest-pinned values and capture rollout/convergence proof.
- `no-rollback-rehearsal`: Run approved Helm/Terraform rollback proof after a controlled deployment window.
- `supply-chain-hardening-incomplete`: Enable/record vulnerability scanning, SBOM, and signing evidence for release images.

## Guardrails

No local Docker build/push, Terraform apply, Helm upgrade/install, kubectl apply/edit/patch/delete, manual Secret Manager edit, direct DB mutation, or forbidden project use occurred.
