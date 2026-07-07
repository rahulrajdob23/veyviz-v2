# Kubernetes GitOps And Environment Profiles

## Purpose

This document defines the GitOps structure for the Kubernetes migration of
Veyviz Hub across `dev`, `stage`, and `prod`.

It focuses only on deployment structure, common and environment-specific
overlays, tenant-specific overlays, and the way `CapabilityPack` and
`ServicePack` resources are rendered from `TenantDeploymentProfile`.

This is a docs-only proposal. It does not create Kubernetes manifests, Helm
charts, ArgoCD applications, controller code, or runtime services.

## Source Decisions

This proposal follows the locked rules in the Kubernetes migration supervisor
pack and the ADR direction for:

- `TenantDeploymentProfile` as the source of truth for tenant deployment.
- `CapabilityPack` as the product capability contract.
- `ServicePack` as the deployable runtime pack.
- `MenuProjection` as generated compatibility output, not entitlement truth.
- `runtime-config-refresher` replacement through Kubernetes-native controller
  objects.
- Phase 1 storage staying split across PostgreSQL, MongoDB, GCS, and transient
  Redis.
- Redis staying cache, coordination, or bounded transient stream only.
- Environment switching through `dev`, `stage`, and `prod` profiles.

## Deployment Structure

Use one GitOps hierarchy with three promotion boundaries:

| Environment | Purpose | Cluster posture | Sync posture |
| --- | --- | --- | --- |
| `dev` | Fast integration, renderer validation, controller shadow testing | GKE Standard regional or cost-reduced regional profile | Auto-sync allowed for non-prod apps |
| `stage` | Production rehearsal, migration cutover drills, backup/restore checks | GKE Standard regional, prod-like policy and state integration | Auto-sync allowed after CI gates, destructive changes manual |
| `prod` | Customer-facing runtime | GKE Standard regional, locked secrets, strict policy, no mocks | Manual promotion with ArgoCD diff and approval |

Every environment has:

- one environment profile file
- one platform overlay
- zero or more cell overlays
- one tenant profile per deployed tenant
- generated tenant deployment overlays
- ArgoCD `AppProject` boundaries
- ArgoCD root application or application set

Recommended environment flow:

```text
catalogs + common base
  -> env overlay
  -> cell overlay
  -> TenantDeploymentProfile
  -> rendered ServicePacks, MenuProjection, tenant values, ArgoCD apps
  -> ArgoCD sync
```

## Profile Hierarchy

Use this hierarchy for all environments:

1. Common base
2. Environment profile
3. Cell profile
4. TenantDeploymentProfile
5. Rendered tenant overlay
6. ArgoCD application

Common base owns reusable workload shape. Environment profiles own cluster and
environment policy. Tenant profiles own tenant entitlement, isolation,
connectivity, and capability selection.

The same tenant ID may appear in multiple environments, but each environment
must have a separate `TenantDeploymentProfile`. Do not share one profile across
`dev`, `stage`, and `prod`.

## Common Overlays

Common overlays should contain Kubernetes resources and values that are valid
for every environment unless an environment overlay explicitly patches them.

Common base may include:

- namespace labels and naming conventions
- common labels and annotations
- service account templates
- Workload Identity annotations without project-specific GSA values
- network policy defaults
- pod security standards
- deployment, statefulset, service, and service monitor templates
- common probes and health paths
- common config keys that are not secret and not environment-bound
- base RBAC with least privilege by workload class
- base ingress or gateway templates without hostnames
- runtime-config-controller base objects
- generated runtime `ConfigMap` shapes
- default resource request and limit classes
- image repository names without mutable promotion tags
- Secret Manager reference templates, not secret values

Common base must not include:

- inline secrets
- prod hostnames
- prod static IP references
- project-specific Workload Identity service account names
- tenant-specific capability decisions
- tenant-specific menu JSON
- environment-specific database, Redis, MongoDB, GCS, or Keycloak endpoints
- mocks enabled by default

## Environment-Specific Overlays

Environment overlays provide cluster and runtime differences that are not tenant
entitlements.

Each environment overlay should define:

- environment name: `dev`, `stage`, or `prod`
- GCP project
- GKE cluster reference
- region and zones
- external DNS zone
- default domain suffix
- ingress class defaults
- TLS issuer or certificate manager policy
- static external IP references where approved
- Secret Manager prefix and project
- Workload Identity GSA mapping
- managed MongoDB endpoint reference
- Cloud SQL instance references
- managed Redis endpoint reference
- GCS bucket references
- backup and retention profile
- default replica counts and autoscaling ranges
- default resource class
- logging and metrics sink
- runtime-config-controller mode default
- allowed connectivity modes
- allowed isolation tiers
- policy gates for that environment

Environment overlays must enforce these constraints:

- `prod` cannot use local env files, mocks, fake secrets, or inline secret
  values.
- `prod` promotion must use immutable image tags or digests.
- `stage` must be able to rehearse prod backup/restore and migration rollback.
- `dev` can reduce scale, but cannot bypass the tenant contract model.
- All environments use `TenantDeploymentProfile.spec.environmentProfile.name`.
- All environments use `gke-standard-regional` as the platform target.

## Environment Profile Details

### Dev

`dev` is for renderer development, service-pack composition, and early
controller validation.

Recommended defaults:

- smallest practical regional GKE Standard profile
- reduced replica counts
- lower resource requests
- shorter log retention
- disposable or seeded tenant data
- `runtime-config-controller` in `shadow` until target tests pass
- test hostnames under a dev domain suffix
- limited static IP usage
- Secret Manager references still required for real secrets

`dev` must still fail validation if a disabled capability renders menu entries,
API access, jobs, machine credentials, or tenant ServicePack resources.

### Stage

`stage` is the production rehearsal environment.

Recommended defaults:

- prod-like GKE Standard regional topology
- prod-like ingress, TLS, Workload Identity, Secret Manager, backup, and
  observability policy
- representative shared and premium-cell tenants
- migration drills for Redis flush, Mongo restore, Cloud SQL restore, GCS object
  restore, and runtime-config-controller rollback
- `runtime-config-controller` shadow-to-enforce rehearsal
- ArgoCD sync waves matching prod

`stage` is the first environment where a tenant profile should be considered
release-candidate quality.

### Prod

`prod` is customer-facing.

Recommended defaults:

- GKE Standard regional cluster
- locked ArgoCD project permissions
- manual promotion after CI, policy, and ArgoCD diff
- immutable images
- Secret Manager only for secrets
- Workload Identity or WIF for cloud access where possible
- managed state references only
- backup policies enabled before tenant cutover
- selective Istio only where required by ingress, mTLS, or policy
- static external IP only where tenant profile and connectivity model require it

`prod` must reject profiles where:

- disabled capabilities still render runtime resources
- `menuProjection` is independently configured
- service packs deploy without enabled capability owners
- Redis is declared as durable authority
- dedicated-cluster placement lacks explicit approval
- real secrets appear inline

## Tenant-Specific Overlays

Tenant-specific overlays are generated from `TenantDeploymentProfile`.

Tenant profiles own:

- tenant ID and display name
- Keycloak realm reference
- hostnames
- environment profile reference
- isolation tier
- cell reference
- namespace
- connectivity mode
- ingress class
- static IP reference, if approved
- Workload Identity requirement
- Secret Manager requirement
- human auth realm reference
- machine auth issuer and CA references
- enabled and disabled `CapabilityPack` entries
- requested `ServicePack` entries
- MenuProjection generation rules
- validation flags

Tenant overlays may patch:

- namespace name and labels
- hostname and route objects
- tenant-specific config references
- tenant-specific service account bindings
- tenant-specific network policies
- tenant-specific quotas
- tenant-specific service-pack values
- tenant-specific machine-auth bindings
- tenant-specific runtime-config-controller request/status object names if needed

Tenant overlays must not patch:

- capability catalog definitions
- service catalog definitions
- environment profile name
- environment cloud project
- secret values
- service-pack ownership rules
- generated menu output by hand
- disabled capability access checks

## Isolation Rules

### Shared Tier

Shared-tier tenants use shared runtime services where allowed by the
`ServicePack` catalog.

Rendering behavior:

- `ServicePack.state` is usually `shared-reference`.
- Shared workloads run once per shared cell or environment.
- Tenant-specific resources are limited to config, IAM, realm, routes, policy,
  quotas, and validation evidence.
- Disabled capabilities do not get menu items, API access, background jobs,
  stream subscriptions, callbacks, tenant IAM seeds, or machine credentials.

Shared services may remain deployed for other tenants. They must still deny this
tenant if the owning capability is disabled.

### Premium-Cell Tier

Premium-cell tenants get tenant-dedicated runtime resources for enabled packs
unless a catalog marks a dependency as shared.

Rendering behavior:

- `ServicePack.state` is usually `deployed`.
- Workloads render into the tenant cell namespace.
- Service accounts, network policy, ingress, tenant config, and machine-auth
  resources are tenant-scoped.
- Disabled capability packs render no tenant runtime resources.

Premium-cell overlays are the default model for customers that need stronger
placement control without a dedicated cluster.

### Dedicated-Cluster Tier

Dedicated-cluster tenants follow the premium-cell model, but the cluster
reference is tenant-dedicated.

Rendering behavior:

- `isolation.tier` must be `dedicated-cluster`.
- `dedicatedClusterApproved` must be `true`.
- environment profile must point at the approved dedicated cluster.
- ArgoCD project and sync credentials are scoped to that cluster.

Dedicated-cluster is exceptional and should not become the default answer for
feature isolation.

## Capability Pack Rendering

The renderer should be deterministic and reject invalid tenant profiles before
ArgoCD sees them.

Inputs:

- environment profile
- cell profile
- `TenantDeploymentProfile`
- `CapabilityPack` catalog
- `ServicePack` catalog
- Helm values schemas
- policy rules

Outputs:

- tenant `MenuProjection`
- service-pack placement decisions
- Helm values for selected service packs
- Kustomize patches for tenant/environment/cell placement
- ArgoCD application or application set entries
- validation report

Rendering sequence:

1. Load the environment profile named by
   `TenantDeploymentProfile.spec.environmentProfile.name`.
2. Validate that platform is `gke-standard-regional`.
3. Load the cell profile referenced by `spec.isolation.cellRef`.
4. Load the capability and service-pack catalogs.
5. Validate every `capabilityPacks[].id` and `servicePacks[].id`.
6. Remove disabled capability packs from the enabled set.
7. Resolve required `ServicePack` IDs from enabled capability packs.
8. Validate that every deployed or shared-reference service pack has at least
   one enabled owning capability.
9. Validate placement against isolation tier and catalog rules.
10. Render `MenuProjection` only from enabled capability packs.
11. Render routes, permissions, IAM seeds, jobs, stream subscriptions, machine
    auth, and callbacks only for enabled capability packs.
12. Render shared references for shared-tier tenants only where the catalog
    allows shared placement.
13. Render tenant-dedicated workloads for premium-cell and dedicated-cluster
    tenants where the catalog requires tenant placement.
14. Apply environment values and tenant values.
15. Run policy checks.
16. Write rendered overlays and ArgoCD application inputs.

## Capability Pack To Service Pack Rules

Use these phase-1 rules:

- `CapabilityPack.state: enabled` can render menus, routes, permissions,
  service-pack references, jobs, stream subscriptions, validation checks, and
  auth bindings.
- `CapabilityPack.state: disabled` renders none of those outputs.
- `ServicePack.state: deployed` renders tenant-scoped runtime resources.
- `ServicePack.state: shared-reference` renders references to existing shared
  runtime resources plus tenant policy/config needed to use them.
- `ServicePack.state: omitted` renders no runtime resources.
- `MenuProjection` never enables a capability by itself.
- Machine-auth capability surfaces and human-auth capability surfaces must be
  modeled separately when they cross trust boundaries.

## Initial Capability Pack Groups

The first catalog should keep product groups coarse enough to avoid premature
chart fragmentation:

| CapabilityPack | Typical ServicePacks |
| --- | --- |
| `platform-core` | `web`, `api-gateway-core`, `topology-service`, Keycloak, integration dispatcher |
| `dashboard` | `web`, `api-gateway-core`, `alerts-service`, `analytics-service` |
| `alerts` | `api-gateway-alerts`, `alerts-service` |
| `live-video` | signaling, `mqtt-bridge`, VerneMQ, MediaMTX, TURN, `live-transcoder`, optional `cloud-processor` |
| `recordings` | `recordings-service`, MediaMTX integration |
| `site-topology` | `topology-service`, `mqtt-bridge`, VerneMQ, MediaMTX references |
| `analytics` | `analytics-service`, bounded Redis ingest integration |
| `lnpr` | `analytics-service`, `alerts-service`, bounded LNPR ingest integration |
| `watchlist` | `watchlist-service`, `alerts-service`, MongoDB/GCS-backed authority |
| `forensics` | `forensics-service`, processor adapter, recordings/watchlist references |
| `reports` | `reports-service`, ClamAV |
| `admin-iam` | `topology-service`, `api-gateway-core`, Keycloak admin bindings |
| `external-ingest` | public machine ingress, service-client CA bindings, ingest APIs |

## ArgoCD Structure

Use ArgoCD as the cluster reconciler, not as the tenant profile renderer.

Recommended model:

- CI renders tenant overlays from profiles and catalogs.
- Rendered overlays are committed to Git for audit and review.
- ArgoCD syncs only committed manifests, Helm charts, or Kustomize overlays.
- ArgoCD does not run ad hoc tenant-generation scripts in-cluster.

ArgoCD hierarchy:

1. Environment root app
2. Platform infrastructure apps
3. Shared cell apps
4. Premium-cell tenant apps
5. Tenant config and capability apps

Sync wave guidance:

| Wave | Content |
| --- | --- |
| `0` | namespaces, CRDs if any, ArgoCD projects, policy prerequisites |
| `1` | Workload Identity service accounts, RBAC, Secret Manager references |
| `2` | managed-state connection config, ConfigMaps, network policies |
| `3` | platform services and shared service packs |
| `4` | tenant-dedicated service packs |
| `5` | ingress, gateways, routes, certificates |
| `6` | runtime-config-controller request/status objects and generated config mounts |
| `7` | validation hooks and smoke jobs |

## Validation Gates

Every PR that changes Kubernetes GitOps source should run:

- profile schema validation
- capability catalog validation
- service-pack catalog validation
- tenant rendering validation
- `helm template` for changed charts
- `kustomize build` for changed overlays
- Kubernetes schema validation
- policy checks for inline secrets and forbidden prod mocks
- check that disabled capabilities produce no menu, route, API, job, stream,
  machine credential, or tenant resource
- check that every deployed service pack is owned by an enabled capability pack
- check that Redis usage remains transient or bounded
- ArgoCD diff for stage and prod promotion PRs

## Open Decisions Before Implementation

- Exact connectivity and ingress model should be finalized with the pending
  connectivity ADR before implementing prod ingress overlays.
- Exact cluster names, DNS zones, and Secret Manager prefixes are environment
  inventory decisions, not hardcoded in this doc.
- VerneMQ projected `ConfigMap` reload behavior must be proven before enforcing
  the runtime-config-controller ACL target.
- The phase-1 controller topology data source must be approved as either direct
  Mongo read or topology snapshot API.
- Final ArgoCD installation ownership and RBAC boundaries need platform owner
  approval before cluster bootstrap.
