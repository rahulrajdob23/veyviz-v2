# Kubernetes Repo Layout Proposal

## Purpose

This document recommends a repo structure for Helm, Kustomize, ArgoCD, tenant
profiles, and capability-pack rendering during the Kubernetes migration.

It is docs-only. It does not create the proposed directories or manifests.

## Recommendation

Keep Kubernetes GitOps source in this repo for phase 1 under `deploy/k8s`.

Reason:

- application code, service-pack contracts, and migration docs are still moving
  together
- tenant deployment profiles need to stay close to the shared domain model while
  the contract settles
- reviewers can inspect app changes, catalog changes, rendered overlays, and
  ArgoCD diffs in one PR

After the migration stabilizes, split rendered environment output into a
separate locked GitOps repo only if release governance requires it.

## Layout Summary

Recommended top-level layout:

```text
deploy/
  k8s/
    README.md
    catalogs/
    profiles/
    helm/
    kustomize/
    tenants/
    rendered/
    argocd/
    policies/
    schemas/
    tests/
    tools/
```

Ownership split:

| Area | Owned by | Purpose |
| --- | --- | --- |
| `catalogs/` | platform and product architecture | CapabilityPack and ServicePack source catalogs |
| `profiles/` | platform and SRE | environment and cell profiles |
| `helm/` | service owners | reusable workload charts |
| `kustomize/` | platform and service owners | base composition and shared overlays |
| `tenants/` | platform, product ops, tenant owner | source `TenantDeploymentProfile` files |
| `rendered/` | renderer output reviewed in PR | final GitOps overlays consumed by ArgoCD |
| `argocd/` | platform and SRE | ArgoCD projects, root apps, application sets |
| `policies/` | platform and security | validation rules |
| `schemas/` | platform and shared domain owners | JSON schemas for profiles and catalogs |
| `tests/` | platform and QA | static rendering and policy tests |
| `tools/` | platform | renderer and validation entry points |

## Proposed Tree

```text
deploy/k8s/
  README.md

  catalogs/
    capability-packs/
      v1/
        platform-core.yaml
        dashboard.yaml
        alerts.yaml
        live-video.yaml
        recordings.yaml
        site-topology.yaml
        analytics.yaml
        lnpr.yaml
        watchlist.yaml
        forensics.yaml
        reports.yaml
        admin-iam.yaml
        external-ingest.yaml
    service-packs/
      v1/
        platform-core.yaml
        dashboard.yaml
        alerts.yaml
        live-video.yaml
        recordings.yaml
        site-topology.yaml
        analytics.yaml
        lnpr.yaml
        watchlist.yaml
        forensics.yaml
        reports.yaml
        admin-iam.yaml
        external-ingest.yaml

  profiles/
    env/
      dev.yaml
      stage.yaml
      prod.yaml
    cells/
      dev/
        shared.yaml
      stage/
        shared.yaml
        premium-cell-template.yaml
      prod/
        shared.yaml
        premium-cell-template.yaml

  tenants/
    dev/
      demo/
        tenant-deployment-profile.yaml
    stage/
      demo/
        tenant-deployment-profile.yaml
      acme/
        tenant-deployment-profile.yaml
    prod/
      demo/
        tenant-deployment-profile.yaml
      acme/
        tenant-deployment-profile.yaml

  helm/
    platform/
      Chart.yaml
      values.yaml
      values.schema.json
      templates/
    service-packs/
      platform-core/
      dashboard/
      alerts/
      live-video/
      recordings/
      site-topology/
      analytics/
      lnpr/
      watchlist/
      forensics/
      reports/
      admin-iam/
      external-ingest/
    runtime-config-controller/

  kustomize/
    base/
      namespaces/
      platform/
      observability/
      network-policy/
      runtime-config-controller/
      service-packs/
    overlays/
      env/
        dev/
        stage/
        prod/
      cells/
        dev/
        stage/
        prod/

  rendered/
    dev/
      platform/
      cells/
      tenants/
        demo/
    stage/
      platform/
      cells/
      tenants/
        demo/
        acme/
    prod/
      platform/
      cells/
      tenants/
        demo/
        acme/

  argocd/
    projects/
      dev.yaml
      stage.yaml
      prod.yaml
    root-apps/
      dev.yaml
      stage.yaml
      prod.yaml
    applicationsets/
      platform.yaml
      shared-cells.yaml
      tenants.yaml

  policies/
    conftest/
    kyverno/
    exceptions/

  schemas/
    tenant-deployment-profile.schema.json
    environment-profile.schema.json
    cell-profile.schema.json
    capability-pack.schema.json
    service-pack.schema.json
    menu-projection.schema.json

  tests/
    fixtures/
    snapshots/
    kustomize-build.test.mjs
    helm-template.test.mjs
    tenant-renderer.test.mjs
    policy.test.mjs

  tools/
    render-tenant-profile.mjs
    validate-profiles.mjs
    render-all.mjs
```

## Helm Role

Use Helm for reusable workload packaging and service-pack value schemas.

Helm charts should own:

- deployment/statefulset templates
- services
- config templates
- service monitors
- probes
- resource defaults
- chart-level values schema
- per-service feature flags that are not tenant entitlement decisions

Helm charts should not own:

- environment promotion
- tenant entitlement truth
- independent menu configuration
- inline secrets
- cluster-specific project IDs
- tenant-specific hostnames as defaults
- capability-pack validation rules

Recommended chart split:

- `helm/platform` for shared platform primitives that are not tenant packs.
- `helm/service-packs/*` for product runtime packs.
- `helm/runtime-config-controller` for the controller replacing the Compose
  refresher.

Avoid one giant chart for the entire product. It will make premium-cell
composition harder and will hide capability-pack drift.

## Kustomize Role

Use Kustomize for composition, environment overlays, cell overlays, and rendered
tenant overlays.

Kustomize should own:

- namespace composition
- environment patching
- cell placement patching
- tenant output composition
- ArgoCD-facing final paths
- sync-wave annotations
- generated `ConfigMap` references
- network policy composition
- ingress and route composition

Kustomize should not own:

- service template logic better expressed in Helm
- tenant entitlement source of truth
- secret value generation
- arbitrary scripting at ArgoCD sync time

Recommended pattern:

```text
Helm chart + environment values + tenant values
  -> rendered manifests
  -> Kustomize overlay patches placement and routing
  -> ArgoCD syncs rendered overlay
```

## ArgoCD Role

Use ArgoCD as the reconciler for committed desired state.

ArgoCD should own:

- environment root applications
- app projects and namespace allowlists
- cluster destinations
- sync waves
- drift detection
- sync status
- promotion visibility

ArgoCD should not own:

- tenant profile rendering logic
- capability-pack validation logic
- secret generation
- broad cluster-admin permissions for tenant apps
- production mutation without review

Recommended ArgoCD hierarchy:

```text
root-apps/<env>.yaml
  -> platform app
  -> shared cell apps
  -> tenant apps
```

Use one `AppProject` per environment at minimum. For production premium-cell or
dedicated-cluster tenants, add narrower projects when needed.

## Rendered Output Policy

Commit rendered output in phase 1.

Reason:

- reviewers can see exactly what ArgoCD will sync
- ArgoCD can stay simple and deterministic
- rendered tenant drift can be audited
- rollback is a Git revert or promotion rollback
- renderer bugs are caught before cluster reconciliation

Rules:

- `tenants/` contains hand-edited `TenantDeploymentProfile` files.
- `catalogs/` contains hand-edited capability and service-pack catalogs.
- `profiles/` contains hand-edited environment and cell profiles.
- `rendered/` is generated by `deploy/k8s/tools/render-all.mjs`.
- CI fails if generated output is stale.
- Humans should not hand-edit files under `rendered/`.

If rendered output becomes too noisy later, move to a trusted ArgoCD config
management plugin only after the renderer and schemas are stable.

## Tenant Rendering Inputs And Outputs

Input path example:

```text
deploy/k8s/tenants/prod/acme/tenant-deployment-profile.yaml
```

Renderer reads:

- `deploy/k8s/profiles/env/prod.yaml`
- `deploy/k8s/profiles/cells/prod/<cell>.yaml`
- `deploy/k8s/catalogs/capability-packs/v1/*.yaml`
- `deploy/k8s/catalogs/service-packs/v1/*.yaml`
- tenant profile
- Helm values schema
- policy rules

Renderer writes:

```text
deploy/k8s/rendered/prod/tenants/acme/
  kustomization.yaml
  namespace.yaml
  tenant-values.yaml
  menu-projection.generated.yaml
  service-packs.generated.yaml
  argocd-application.generated.yaml
  validation-report.generated.yaml
```

Generated files should include annotations that record:

- tenant ID
- environment
- cell
- renderer version
- source profile hash
- capability catalog hash
- service catalog hash
- render timestamp

Do not include secret values in generated files.

## Environment Profile Files

Environment profile files should be small and declarative.

Example shape:

```yaml
apiVersion: veyviz.io/v1alpha1
kind: EnvironmentProfile
metadata:
  name: prod
spec:
  environment: prod
  platform: gke-standard-regional
  gcp:
    projectId: veyviz-phase-3
    region: asia-south1
    clusterRef: gke-prod-asia-south1
  ingress:
    defaultClass: gke
    domainSuffix: veyviz.com
  secrets:
    provider: secret-manager
    projectId: veyviz-phase-3
    prefix: veyviz-prod
  identity:
    workloadIdentity: true
  state:
    mongoRef: secret-manager/veyviz-prod-mongo-uri
    redisRef: secret-manager/veyviz-prod-redis-uri
    keycloakPostgresRef: cloudsql/veyviz-prod-keycloak
    forensicsPostgresRef: cloudsql/veyviz-prod-forensics
  policy:
    allowMocks: false
    requireImmutableImages: true
    requireArgoApproval: true
```

This shape is a proposal. Implementation should align it with the final shared
schema once `TenantDeploymentProfile` types are added.

## Cell Profile Files

Cell profile files describe shared or premium-cell placement.

Example shape:

```yaml
apiVersion: veyviz.io/v1alpha1
kind: CellProfile
metadata:
  name: acme-prod-cell
spec:
  environment: prod
  isolationTier: premium-cell
  namespacePrefix: veyviz-cell
  allowedServicePackPlacements:
    - tenant-dedicated
    - shared
  ingressClass: istio-selective
  runtimeConfigController:
    defaultMode: enforce
  quotas:
    cpu: "16"
    memory: 64Gi
```

Shared cells should use tighter allowlists for tenant-dedicated resources.
Premium cells should default enabled service packs to tenant-dedicated placement
unless the service-pack catalog marks a dependency as shared.

## Catalog Files

Capability catalog entries should describe product behavior.

Minimum fields:

- `id`
- `version`
- `menuIds`
- `routes`
- `permissions`
- `authSurface`
- `servicePackRefs`
- `connectivityModes`
- `validationChecks`

Service catalog entries should describe deployable runtime behavior.

Minimum fields:

- `id`
- `version`
- `services`
- `allowedPlacements`
- `sharedDependencies`
- `tenantDedicatedResources`
- `validationChecks`

Catalogs are source of truth. Tenant overlays only select catalog entries. They
do not redefine catalog behavior.

## ArgoCD Files

Use three root apps:

```text
deploy/k8s/argocd/root-apps/dev.yaml
deploy/k8s/argocd/root-apps/stage.yaml
deploy/k8s/argocd/root-apps/prod.yaml
```

Root apps point to:

```text
deploy/k8s/rendered/<env>/platform
deploy/k8s/rendered/<env>/cells
deploy/k8s/rendered/<env>/tenants
```

Use application sets to generate tenant applications from rendered tenant
directories, not from unvalidated source profiles.

Production ArgoCD project rules:

- allowed destinations are explicit
- allowed namespaces are explicit
- cluster-scoped resources are deny-by-default
- prune requires approval for critical apps
- self-heal can be enabled only after rollout behavior is proven
- sync windows can block unplanned production changes

## Promotion Flow

Recommended promotion sequence:

1. Change catalog, profile, chart, or tenant source.
2. Run renderer locally and in CI.
3. Review source change plus rendered diff.
4. Merge to dev branch or mainline dev path.
5. ArgoCD syncs dev.
6. Promote the same image digests and profile deltas to stage.
7. Run stage smoke, backup/restore, and rollback drills.
8. Promote to prod through a PR containing prod rendered diff.
9. Use ArgoCD prod diff before sync.
10. Sync prod with documented rollback commit.

Do not promote by manually editing rendered production output.

## Validation Tests

Add static tests before implementation work starts:

- catalog schema validation
- environment profile schema validation
- cell profile schema validation
- tenant profile schema validation
- renderer fixture snapshots
- disabled capability negative tests
- service pack without capability negative tests
- menu projection drift negative tests
- `helm template` tests
- `kustomize build` tests
- no inline secret policy
- no prod mock policy
- no Redis durable authority policy

## Example Tenant Paths

| Tenant | Source profile | Rendered output | ArgoCD app source |
| --- | --- | --- | --- |
| dev demo | `deploy/k8s/tenants/dev/demo/tenant-deployment-profile.yaml` | `deploy/k8s/rendered/dev/tenants/demo` | `deploy/k8s/rendered/dev/tenants/demo` |
| stage demo | `deploy/k8s/tenants/stage/demo/tenant-deployment-profile.yaml` | `deploy/k8s/rendered/stage/tenants/demo` | `deploy/k8s/rendered/stage/tenants/demo` |
| prod demo | `deploy/k8s/tenants/prod/demo/tenant-deployment-profile.yaml` | `deploy/k8s/rendered/prod/tenants/demo` | `deploy/k8s/rendered/prod/tenants/demo` |
| prod acme | `deploy/k8s/tenants/prod/acme/tenant-deployment-profile.yaml` | `deploy/k8s/rendered/prod/tenants/acme` | `deploy/k8s/rendered/prod/tenants/acme` |

## Phase 1 Guardrails

- Do not carry forward Docker socket or Docker restart orchestration.
- Do not make menu config an independent entitlement source.
- Do not render disabled capabilities into tenant access.
- Do not store secrets in repo files.
- Do not treat Redis as durable state.
- Do not require a full MongoDB to PostgreSQL rewrite.
- Do not require JetStream for phase 1.
- Do not make dedicated clusters the default tenant isolation answer.
- Do not use a single product chart that prevents premium-cell selective
  deployment.

## Implementation Order

Recommended order after docs approval:

1. Add schemas for environment, cell, tenant, capability, and service-pack
   profiles.
2. Add catalogs with no workload manifests yet.
3. Add renderer with fixtures and negative tests.
4. Add common Helm chart skeletons for service packs.
5. Add Kustomize base and environment overlay skeletons.
6. Add ArgoCD project and root-app skeletons.
7. Add dev tenant profile and rendered output.
8. Add stage tenant profile and rendered output.
9. Add prod tenant profile only after stage validation gates are passing.

## Open Questions

- Whether the long-term GitOps target remains this repo or a split deployment
  repo.
- Whether ArgoCD self-heal is enabled for production tenant apps on day one.
- Whether the renderer should emit plain manifests or Kustomize overlays for
  every tenant output.
- Exact policy tool choice for local and CI validation.
- Exact cluster and DNS inventory for `dev`, `stage`, and `prod`.
