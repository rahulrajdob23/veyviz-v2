# Edge hostname rename — inventory and safety net (C6)

Recorded 2026-07-30 on branch `codex/cft-infra`. **No file was renamed by this
work.** This document is the inventory the rename commit works from, and
`tools/repo/check-hostname-rename.mjs` is the check that proves the rename
landed completely.

The Product Owner's decision is that the new GCP account serves the product on
`hub.veyviz.com` and ingest on `hubingest.veyviz.com`, replacing
`app.veyviz.com` and `ingest.veyviz.com`.

## How to use this

```sh
node tools/repo/check-hostname-rename.mjs      # exit 1 today, exit 0 when the rename is complete
node --test tools/repo/check-hostname-rename.test.mjs
```

The check scans every tracked file, skips the historical set listed in section
5, and fails with `file:line` for every remaining legacy reference. It is
deliberately not wired into `package.json` or any umbrella gate, because it
fails by design until the rename commit lands.

## 1. Measured spread

| Bucket                            | Files   | Lines |
| --------------------------------- | ------- | ----- |
| FUNCTIONAL — runtime / deployment | 33      | 78    |
| TEST — specs, gates, live proofs  | 105     | 345   |
| DOCS — live documents             | 30      | 215   |
| **Must be renamed**               | **168** | 638   |
| ARTIFACT / historical — exempt    | 163     | —     |
| **Total tracked files**           | **331** |       |

Method: `git ls-files`, then a line scan for
`/(?<![A-Za-z0-9.-])(app|ingest)\.veyviz\.com/`. The lookbehind matters twice:
it stops `hubingest.veyviz.com` from matching the legacy ingest name (so the
check stays meaningful after the rename), and it excludes two historical
capacity reports whose only "matches" are Cloud Monitoring metric names of the
form `asset.app.veyviz.com.next.static…`. A naive substring grep reports 333
files; those two extra files are both already in the exempt set.

The C6 plan's figure of "243 tracked files" is the naive count with `artifacts/`
excluded, and its "roughly 25 functional" is close: the true functional count is
33, and four of the additions are load-bearing gates the plan does not name
(section 4).

## 2. FUNCTIONAL — changes runtime or deployment behaviour (33 files, 78 lines)

Files marked **[wave-1 owned]** are held by another lane right now; the rename
must reach them through the wave-1 integration, not through a separate edit.

### Terraform

| File                                                | Lines    | State today                                                                                                                                      |
| --------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `deploy/terraform/envs/prod/variables.tf`           | 14, 496  | `:496 default = "ingest.veyviz.com"`; `:14` is the reserved-IP description. Hub-side defaults at `:374`/`:448` are **already** `hub.veyviz.com`. |
| `deploy/terraform/modules/global-edge/variables.tf` | 209, 214 | `:209 default = "ingest.veyviz.com"`; `:214` description. Hub-side defaults at `:50`/`:161` are **already** `hub.veyviz.com`.                    |
| `deploy/terraform/modules/global-edge/main.tf`      | 420      | Description string on the QA service-client mTLS policy. Cosmetic; no resource identity depends on it.                                           |

### Terraform / cell inputs

| File                                                                   | Lines  | State today                                                                                                                     |
| ---------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `deploy/config/tenants/veyviz-product.premium-shared-cost.tfvars.json` | 78, 80 | `edge_browser_admin_domains` and `edge_hub_domains` both `["app.veyviz.com"]`. Drives the managed certificate and the URL maps. |
| `deploy/config/tenants/veyviz-prod.yaml`                               | 15     | `edge.domains.ingest: ingest.veyviz.com`.                                                                                       |
| `deploy/config/tenants/veyviz-prod.shared.yaml`                        | 15     | Same.                                                                                                                           |
| `deploy/gcp/production-edge-contract.yaml`                             | 30     | `host: ingest.veyviz.com`.                                                                                                      |
| `deploy/k8s/profiles/tenants/veyviz-prod-premium-cell.yaml`            | 21     | Ingest domain list entry.                                                                                                       |
| `deploy/k8s/profiles/tenants/veyviz-prod-shared.yaml`                  | 21     | Same.                                                                                                                           |

### Helm

| File                                                                                | Lines                        | State today                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploy/helm/veyviz-hub/values.yaml` **[wave-1 owned]**                             | 204, 940                     | `edge.domains.ingest: ingest.veyviz.com`; `forensics-processor-callback-base-url: https://ingest.veyviz.com`. The hub side (`:202`, `:774-776`) is **already** `hub.veyviz.com`.                                     |
| `deploy/helm/veyviz-hub/veyviz-product-premium-shared-cost.yaml` **[wave-1 owned]** | 17, 104, 674-676, 700, 703   | `edge.domains.hub`, `domain`, `browser-origin-list`, `public-https-browser-origins-overlay`, `hub-domain-overlay`, forensics callback base, and `forensics-approved-source-hosts: app.veyviz.com,ingest.veyviz.com`. |
| `deploy/helm/veyviz-hub/templates/runtime-bundle.yaml` **[wave-1 owned]**           | 780, 856-857, 888, 1056-1057 | Literal `INGEST_API_BASE` (x3), `CONNECTOR_API_BASE`, `CONNECTOR_BOOTSTRAP_BASE`, `INGEST_BOOTSTRAP_BASE`.                                                                                                           |
| `deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml` **[wave-1 owned]** | 807, 884-885, 916, 1086-1087 | The same six values in the cost-cell bundle. Both bundles must move together or the parity audit fails.                                                                                                              |
| `deploy/helm/veyviz-hub/values-qa-preonboarding.yaml`                               | 8, 28, 270-272               | QA cell: `edge.domains.hub`, `domain`, and the three browser-origin overlays.                                                                                                                                        |
| `deploy/helm/veyviz-qa-runtime-patch/templates/api-gateway-deployment.yaml`         | 71, 139, 141, 143            | Keycloak issuer `https://app.veyviz.com/keycloak/realms/qa-tenant-a`, `INGEST_API_BASE`, `INGEST_BOOTSTRAP_BASE`, and the bootstrap-cert URL.                                                                        |

### Kustomize configmaps

| File                                                                               | Lines   | State today                                                          |
| ---------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------- |
| `deploy/k8s/base/platform-core/api-gateway-core/configmap.yaml` **[wave-1 owned]** | 121-123 | `INGEST_API_BASE`, `CONNECTOR_API_BASE`, `CONNECTOR_BOOTSTRAP_BASE`. |
| `deploy/k8s/base/platform-core/device-identity/configmap.yaml`                     | 33-34   | `INGEST_API_BASE`, `INGEST_BOOTSTRAP_BASE`.                          |
| `deploy/k8s/base/alerts/api-gateway-alerts/configmap.yaml`                         | 71      | `INGEST_API_BASE`.                                                   |

### Services

| File                                                                                               | Lines   | State today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services/device-identity/src/device-identity-policy.service.ts` **[wave-1 owned]**                | 46, 56  | `fallback` values for `CONNECTOR_BOOTSTRAP_BASE` and `CONNECTOR_API_BASE`. Used when the env var is absent, so a stale value is silently authoritative.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `services/device-identity/src/domain/service-client-lifecycle-owner.service.ts` **[wave-1 owned]** | 23, 135 | `fallback` arguments to `resolveIngestBase(candidate, pathPrefix, fallback)` for the `ingest-api` and `ingest-bootstrap` bases, used when `INGEST_API_BASE` / `INGEST_BOOTSTRAP_BASE` / `APP_HOST` are all absent. The result is handed **out** to the caller as `bootstrapEndpoint`, `rotateEndpoint`, `alertsIngestEndpoint` and the rest of the bootstrap-token response — nothing here validates an inbound request. So a stale value silently tells a service client to bootstrap and rotate its certificates against a hostname the new account does not serve. **This is not an allowlist:** the real allowlists in this file (`integrationAllowedWebhookBaseUrls`, `watchlistAllowedWebhookBaseUrls`, `topologyAllowedWebhookBaseUrls`, `forensicsAllowedProcessorBaseUrls` at `:65-86`) are parsed from env and contain no hostname literal. Same mechanism as the `device-identity-policy.service.ts` row above. |

### Clients

| File                                                 | Lines               | State today                                                                                                                                                |
| ---------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/mobile-next/eas.json`                          | 13-14, 30-31        | `EXPO_PUBLIC_API_BASE_URL` and `EXPO_PUBLIC_MOBILE_OIDC_ALLOWED_ISSUER_REALM_BASE_URLS` in two build profiles. Baked into the customer APK.                |
| `apps/mobile/eas.json`                               | 13-14, 30-31, 47-48 | The same two variables across three profiles.                                                                                                              |
| `apps/mobile/app.json`                               | 34, 51              | iOS `associatedDomains: ["applinks:app.veyviz.com"]` and the Android intent-filter `host`. App-link identity; changing it invalidates existing deep links. |
| `apps/mobile/src/native/push/nativePushLifecycle.ts` | 100                 | `url.hostname === 'app.veyviz.com'` guard on notification deep links. Behavioural: a mismatched host drops the link.                                       |
| `apps/web/lib/server/upstream-policy.ts`             | 83                  | Upstream host allowlist. `hub.veyviz.com` is **already** present at `:82`, so this is a removal, not a substitution.                                       |

### Deployment and release tooling that gates on the literal

| File                                                         | Lines    | State today                                                                                                                                                                              |
| ------------------------------------------------------------ | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tools/deploy/validate-veyviz-product-greenfield-config.mjs` | 207, 211 | `requireExactSet(tfvars.edge_browser_admin_domains, ['app.veyviz.com'])` and the same for `edge_hub_domains`. **Fails the moment the tfvars change unless it moves in the same commit.** |
| `tools/deploy/render-greenfield-target-profile.mjs`          | 146-147  | Substitution table `['app.veyviz.com', 'app.${baseDomain}']`, `['ingest.veyviz.com', 'ingest.${baseDomain}']`. Both sides are wrong after the rename — rewrite, do not string-replace.   |
| `tools/deploy/invoke-veyviz-product-greenfield-deploy.ps1`   | 100-101  | Fallback `$appDomain` / `$ingestDomain` used when no target profile is supplied.                                                                                                         |
| `tools/mobile-next/check-android-rc-config.mjs`              | 102      | Asserts the Android intent-filter host equals the legacy hostname. Must move with `apps/mobile/app.json` or the RC gate fails.                                                           |
| `tools/mobile-next/jest-build-environment.cjs`               | 3        | Sets `EXPO_PUBLIC_API_BASE_URL` for the mobile jest environment.                                                                                                                         |
| `tools/security/check-tenant-isolation-source.mjs`           | 431, 436 | Expected literal `INGEST_API_BASE: https://ingest.veyviz.com/ingest-api` matched against the configmaps.                                                                                 |
| `tools/security/audit-tenant-isolation-boundary.mjs`         | 597      | The same expected literal.                                                                                                                                                               |
| `vm-setup/create-buckets.ps1`                                | 7        | Default `$CORS_ORIGINS`.                                                                                                                                                                 |

## 3. Live docs that must follow (30 files, 215 lines)

`AGENTS.md` and `AGENTS.human.md` carry the live-verification environment
(`E2E_WEB_BASE_URL`, `RUNTIME_BASE_URL`, `RUNTIME_GATEWAY_HEALTH_URL`,
`RUNTIME_LOGIN_URL`) at `:107-112` and `:127-132`. If they are not updated the
post-deploy gates point at a hostname the new account does not serve.

```
.agents/skills/veyviz-product-greenfield-provision/SKILL.md                      1
.agents/skills/veyviz-product-greenfield-provision/references/operator-contract.md  2
AGENTS.human.md                                                                  4
AGENTS.md                                                                        4
context/PROJECT.md                                                               2
docs/ai-service-hub-integration-manual.md                                        1
docs/ai-service-lnpr-redis-contract.md                                           1
docs/ai-service-zero-to-live-checklist.md                                        1
docs/architecture/gcp-environment-rollout-tenant-onboarding.md                  11
docs/connector-enterprise-bootstrap-checklist.md                                12
docs/connector-pi-deployment-user-guide.md                                      13
docs/external-service-forensics-handoff.md                                      26
docs/external-service-lpr-handoff.md                                            18
docs/external-service-quick-start.md                                            14
docs/forensics-processor-integration-guide.md                                    4
docs/gke-ai-service-integration-bible.md                                        20
docs/k8s-connectivity-and-ingress.md                                             1
docs/keycloak-admin-host-runbook.md                                             17
docs/load-testing.md                                                             5
docs/loki-promtail-zero-to-hero-runbook.md                                       1
docs/operations/hosted-tenant-provisioning-handbook.md                           2
docs/product-operations-manual.md                                                3
docs/product-readiness/veyviz-product-greenfield-deployment-runbook.md           2
docs/production-gke-terraform-helm-test-matrix.md                                3
docs/terraform-helm-product-deployment.md                                        2
docs/vendor/veyviz-ai-service-recovery-handoff.md                                6
docs/vendor/veyviz-service-client-vendor-integration-bible-v1.md                32
docs/vendor/veyviz-vendor-corrected-return-template-v1.md                        3
docs/vendor/veyviz-vendor-service-client-return-checklist-v1.md                  3
docs/web-simplification/guardrails/workload-inventory.md                         1
```

The four `docs/vendor/` entries and the two `docs/architecture/` and
`docs/product-readiness/` entries sit inside otherwise-historical directories
and are pulled back in by `REQUIRED_FILES` in the check, because they are
handed to vendors and operators rather than being records of what once ran.

## 4. TEST — specs, phase gates, and live-proof scripts (105 files, 345 lines)

These do not change runtime behaviour, but every one of them either asserts a
legacy hostname or targets it, so the rename commit must carry them or the
suites go red.

`services/api-gateway/src/auth/oidc.guard.spec.ts` alone holds 27 references —
the largest single surface, all Keycloak issuer URLs derived from the
application hostname.

```
apps/mobile-next/src/features/alerts/privateAlertMediaCache.test.mjs             2
apps/mobile-next/src/features/recordings/recordingPresentation.test.mjs          4
apps/mobile-next/src/features/settings/settingsPolicy.test.mjs                   2
apps/mobile-next/src/quality/releaseCoverage.unit.test.ts                        3
apps/mobile/src/native/NativeApp.contract.test.mjs                               2
apps/mobile/src/native/push/nativePushCoordinator.contract.test.mjs              4
apps/mobile/src/services/mobileAlertEvidenceRuntime.contract.test.mjs            8
apps/mobile/src/services/mobileApiClient.contract.test.mjs                      15
apps/mobile/src/services/mobilePkceAuthRuntime.contract.test.mjs                 3
apps/mobile/src/services/mobilePrivateThumbnailCache.contract.test.mjs           1
apps/mobile/src/services/mobileRecordingExportDownloadRuntime.contract.test.mjs 21
apps/mobile/src/services/mobileRecordingPlaybackRuntime.contract.test.mjs        3
apps/mobile/src/services/mobileWhepSessionRuntime.contract.test.mjs             17
apps/mobile/src/services/veyvizPorts.contract.test.mjs                           9
apps/mobile/tools/live-multi-tenant-smoke.mjs                                    1
apps/web/app/web-api/[...path]/route.spec.ts                                     2
apps/web/lib/service-clients.spec.ts                                             2
apps/web/tests/e2e/helpers/prod-auth-bootstrap.cjs                               2
apps/web/tests/e2e/helpers/prod-auth-bootstrap.test.cjs                          5
apps/web/tests/e2e/live-lnpr.spec.ts                                             1
apps/web/tests/e2e/live-shared-viewer-tenant-selection.spec.ts                   1
apps/web/tests/e2e/prod-ai-rule-measurements-ingest.spec.ts                      1
apps/web/tests/e2e/prod-device-live-matrix.spec.ts                               2
apps/web/tests/e2e/prod-forensics.spec.ts                                        1
apps/web/tests/e2e/prod-lnpr-ingest.spec.ts                                      1
apps/web/tests/e2e/prod-lpr.spec.ts                                              1
apps/web/tests/e2e/prod-matrix.spec.ts                                           1
apps/web/tests/e2e/product-readiness/gateway-alert-types-rpc-soak.spec.ts        1
apps/web/tests/e2e/product-readiness/live-mock-two-tenant-product-readiness.spec.ts 1
apps/web/tests/e2e/product-readiness/lpr-public-smoke.spec.ts                    1
apps/web/tests/e2e/product-readiness/operations-ledger-public-smoke.spec.ts      1
services/api-gateway/src/api/device/device.service.spec.ts                       2
services/api-gateway/src/api/mobile/mobile-auth.exchange.spec.ts                 3
services/api-gateway/src/api/mobile/mobile-auth.service.spec.ts                  8
services/api-gateway/src/auth/oidc.guard.spec.ts                                27
services/api-gateway/src/health/gateway-health.controller.spec.ts                1
services/device-identity/src/domain/service-client-lifecycle-owner.service.spec.ts 8
services/forensics/src/domains/forensics/forensics-request.facade.spec.ts        5
services/forensics/src/health/forensics-health.controller.spec.ts                1
services/signaling/src/keycloak-tenant-verifier.spec.ts                          7
tools/architecture/check-phase-11h-j-operations-ledger-live-runtime-proof.mjs    1
tools/architecture/check-phase-11h-k-operations-ledger-public-smoke.mjs          1
tools/architecture/check-phase-12g-r-live-legal-service-traffic-proof.mjs        1
tools/architecture/check-phase-12i-ai-service-client-mtls-validation.mjs         4
tools/architecture/check-phase-12i-public-mtls-ingest-edge-preflight.mjs         7
tools/architecture/check-phase-12i-public-mtls-ingest-edge-preflight.test.mjs    2
tools/architecture/check-phase-12o-admin-superadmin-rbac-readiness.mjs           4
tools/architecture/check-phase-12r-legal-data-recovery-rehearsal.mjs             1
tools/architecture/check-phase-12r-legal-rollback-rehearsal.mjs                  1
tools/architecture/check-phase-8jk-z-app-veyviz-auth-bootstrap.mjs               8
tools/architecture/check-phase-8jk-z-app-veyviz-auth-bootstrap.test.mjs          6
tools/architecture/check-phase-8jk-z-r-dns-tls-e2e-execution.mjs                 4
tools/architecture/check-phase-8jk-z-r-dns-tls-e2e-execution.test.mjs            4
tools/architecture/check-phase-8l-r2-chrome-load-soak-rerun.mjs                  2
tools/architecture/check-phase-8l-r2-chrome-load-soak-rerun.test.mjs             1
tools/architecture/check-phase-8s-final-production-onboarding-gate.mjs           5
tools/architecture/check-phase-8s-final-production-onboarding-gate.test.mjs      2
tools/architecture/check-phase-9g-authenticated-gateway-rpc-soak.mjs             1
tools/architecture/check-phase-9g-r-authenticated-gateway-rpc-soak-rerun.mjs     1
tools/architecture/check-phase-9g-r2-authenticated-gateway-rpc-soak.mjs          1
tools/architecture/check-phase-9h-public-api-ingress-routing.mjs                 1
tools/architecture/check-phase-9i-public-oidc-api-audience-alignment.mjs         2
tools/architecture/phase-12i-synthetic-external-ai-ingest-harness.test.mjs       4
tools/architecture/phase12o-product-admin-login-diagnostic.cjs                   1
tools/deploy/helm-runtime-chart.test.mjs                                         1
tools/deploy/validate-product-deployment-config.test.mjs                         1
tools/deploy/validate-veyviz-product-greenfield-config.test.mjs                  2
tools/external-service/alert_media_upload_live_proof.mjs                         1
tools/external-service/alert_media_visibility_live_proof.mjs                     1
tools/external-service/lpr_recognition_ingest.py                                 2
tools/external-service/service_client_bootstrap.py                               3
tools/external-service/service_client_lpr_recording_live_proof.mjs               2
tools/k8s/run-local-cluster-bootstrap-smoke.ps1                                  1
tools/load-tests/loadtest.auth.env.example                                       2
tools/load-tests/loadtest.occupancy.env.example                                  3
tools/load-tests/post12z-acceptance-catalog.json                                 1
tools/load-tests/scenarios/app-veyviz-auth.js                                    1
tools/mobile-next/mobile-build-environment.test.mjs                              2
tools/mobile/check-customer-release-target.test.mjs                              1
tools/mobile/mobile-native-device-proof.mjs                                      1
tools/quality/all-camera-redis-post-publish-readback.mjs                         1
tools/quality/forensics-processor-mock-canary.mjs                                5
tools/quality/forensics-processor-mock-canary.test.mjs                           1
tools/quality/live-war-room-access-preflight.mjs                                 1
tools/quality/mqtt-machine-ingress-device-bootstrap-live-proof.mjs               1
tools/quality/mqtt-machine-ingress-device-bootstrap-live-proof.test.mjs          1
tools/quality/operations-ledger-live-mutation-proof.mjs                          1
tools/quality/operations-ledger-live-readback-proof.mjs                          1
tools/quality/product-data-plane-dependency-proof.mjs                            1
tools/quality/product-data-plane-dependency-proof.test.mjs                       1
tools/quality/product-visual-live-proof.mjs                                      1
tools/quality/product-visual-live-proof.test.mjs                                 2
tools/quality/service-client-recording-visibility-proof.mjs                      1
tools/quality/vendor-evidence-pack-validate.mjs                                  2
tools/quality/vendor-evidence-pack-validate.test.mjs                             5
tools/quality/vendor-evidence-pack.mjs                                           1
tools/quality/vendor-integration-live-safe-check.mjs                             2
tools/quality/vendor-integration-live-safe-check.test.mjs                        8
tools/quality/vendor-integration-readiness-suite.test.mjs                        3
tools/quality/vendor-provider-live-canary.mjs                                    2
tools/quality/vendor-return-checklist.mjs                                        3
tools/quality/vendor-return-checklist.test.mjs                                  21
tools/quality/vendor-return-correction-report.mjs                                7
tools/quality/watchlist-subscriber-live-proof.mjs                                1
tools/quality/watchlist-subscriber-live-proof.test.mjs                           1
```

## 5. ARTIFACT / historical — must NOT be rewritten (163 files)

Rewriting a stored proof or a dated report would make it claim something that
never happened. The check skips these; the exemption lists live in
`tools/repo/check-hostname-rename.mjs` and must be kept in step with this
section.

Directory rules:

| Rule                        | Files | Why                                                     |
| --------------------------- | ----- | ------------------------------------------------------- |
| `artifacts/**` (any depth)  | 91    | Stored evidence, including `apps/web/artifacts/**` (2). |
| `logs/**`                   | 1     | Closeout log.                                           |
| `docs/architecture/**`      | 26    | Phase and post-12z execution reports.                   |
| `docs/product-readiness/**` | 21    | Dated proofs and go/no-go records.                      |
| `docs/vendor/**`            | 3     | Dated vendor reviews (June 2026).                       |
| `docs/superpowers/**`       | 4     | Plans, including the C6 plan itself.                    |
| `docs/testing/**`           | 1     | Dated UX bug register.                                  |
| `docs/mobile-v1/**`         | 1     | Takeover pack.                                          |
| `docs/deploy/**`            | 1     | Terraform/Helm closure proof.                           |
| `tools/architecture/check-phase-*.mjs` | 18 | Closed-phase proof checkers. Added 2026-08-13. Each asserts the contents of a frozen record under `artifacts/**`, which is exempt one row up precisely because rewriting what actually ran would falsify it — so the checker has to name the pre-rename host to keep agreeing with its own evidence. Verified rather than assumed: the `domain` field in `artifacts/architecture/phase-12o-admin-superadmin-rbac-readiness.json` is the legacy application host. Narrow on purpose — only `check-phase-*`, only under `tools/architecture/`. Everything else in `tools/` still has to rename, and `tools/repo/check-hostname-rename.test.mjs` pins both directions. |

Named exemptions:

| File                                                                             | Why                                                                                                   |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `context/CURRENT_TASK.md`, `context/DECISIONS.md`                                | Rolling log and append-only decision records.                                                         |
| `docs/web-simplification/hostname-rename-inventory.md`                           | This document; it quotes the legacy hostnames on purpose.                                             |
| `deploy-vm.md`, `docs/deploy-vm.md`, `docs/app-veyviz-com-deployment-profile.md` | Legacy VM era. The last one states "Legacy/local validation only (not production)" in its own header. |
| `docs/external-ai-validation-log-2026-04-14.md`                                  | Dated log.                                                                                            |
| `docs/kubernetes-migration-rollout-report-2026-04-14.md`                         | Dated report.                                                                                         |
| `docs/platform-migration-change-report-2026-04.md`                               | Dated report.                                                                                         |
| `docs/team-development-handoff-2026-05-21.md`                                    | Dated handoff.                                                                                        |
| `docs/implementation-plan.md`                                                    | Superseded plan.                                                                                      |
| `docs/operations/vevyiz-tenants-vendor-production-readiness-plan.md`             | Targets `vevyiz-tenants`, not an approved production target.                                          |
| `deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml`                 | Values for the decommissioned `vevyiz-tenants` cell (AGENTS.md).                                      |
| `device.service.ts`, `mediamtx.yml`                                              | Orphan copies at the repository root — see finding 6.                                                 |

## 6. Findings the rename commit needs to know

1. **`hub.veyviz.com` is not a new name and is already the default in the chart
   and in Terraform.** `deploy/helm/veyviz-hub/values.yaml:202` sets
   `edge.domains.hub: hub.veyviz.com`, and `:774-776` already carry
   `https://hub.veyviz.com,https://idp-admin.veyviz.com` for the browser-origin
   list and overlays. `deploy/terraform/envs/prod/variables.tf:374,448` and
   `deploy/terraform/modules/global-edge/variables.tf:50,161` default to
   `["hub.veyviz.com", "idp-admin.veyviz.com"]`. Only the per-cell values files
   and the tfvars override those defaults to `app.veyviz.com`. On the
   application side the rename is largely **deleting overrides**, not
   substituting strings — and `idp-admin.veyviz.com` travels in the same
   default lists, so the rename has to state whether that hostname survives
   into the new account. `docs/connector-subdomain-migration-checklist.md`
   documents an even older `bootstrap.hub.veyviz.com` /
   `connector.hub.veyviz.com` split; check it does not get resurrected by
   accident.
2. **`hubingest.veyviz.com` is genuinely new** — zero references outside the C6
   plan. The ingest side is a real substitution everywhere.
3. **Two hard gates fail the instant the rename lands unless they move in the
   same commit.** `tools/deploy/validate-veyviz-product-greenfield-config.mjs:207,211`
   asserts the tfvars domain sets are exactly `['app.veyviz.com']`;
   `tools/security/check-tenant-isolation-source.mjs:431,436` and
   `tools/security/audit-tenant-isolation-boundary.mjs:597` assert the exact
   configmap literal `INGEST_API_BASE: https://ingest.veyviz.com/ingest-api`.
   Neither is named in the C6 plan.
4. **Two claims in the C6 plan are wrong.** `context/RUNBOOK.md` contains no
   hostname at all — only `AGENTS.md` and `AGENTS.human.md` record
   `E2E_WEB_BASE_URL` / `RUNTIME_BASE_URL`. And
   `tools/quality/runtime-slo-security-check.mjs` contains no hostname either:
   it defaults to `https://hub.localtest.me` and reads `RUNTIME_BASE_URL`,
   `RUNTIME_GATEWAY_HEALTH_URL`, `RUNTIME_LOGIN_URL` from the environment
   (`:7`, `:22`, `:31`). `apps/web/tests/e2e/auth-entry.spec.ts` likewise has
   none; `prod-matrix.spec.ts` has one.
5. **`tools/deploy/render-greenfield-target-profile.mjs:146-147` is a
   substitution table, not a value.** It maps the legacy hostnames onto
   `app.${baseDomain}` / `ingest.${baseDomain}` when rendering a target profile
   for a new project. After the rename both the match side and the produced
   prefix are wrong. Rewrite it; do not string-replace it.
6. **Three orphan files at the repository root carry legacy hostnames and are
   stale copies from the initial commit.** `device.service.ts` (618 lines,
   different content from the live 503-line
   `services/api-gateway/src/api/device/device.service.ts`), `mediamtx.yml`
   (superseded by `deploy/k8s/base/live-video/mediamtx/workload.yaml`), and
   `deploy-vm.md`. Delete them rather than renaming them. They are exempted so
   they do not block the check; that exemption should disappear with the files.
7. **Certificate and issuer names follow the application hostname.** The QA
   patch chart hardcodes `https://app.veyviz.com/keycloak/realms/qa-tenant-a`
   (`deploy/helm/veyviz-qa-runtime-patch/templates/api-gateway-deployment.yaml:71`),
   and `services/api-gateway/src/auth/oidc.guard.spec.ts` holds 27 issuer
   references. Verify the rendered chart's issuer URLs and the managed
   certificate subject names before the new account is provisioned.
8. **The mobile app-link host is a paired change.** `apps/mobile/app.json:34,51`
   and `tools/mobile-next/check-android-rc-config.mjs:102` must move together
   or the Android RC-config gate fails; existing installed deep links to the old
   host stop resolving either way.
