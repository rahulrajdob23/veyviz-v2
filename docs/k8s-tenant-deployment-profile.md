# Kubernetes TenantDeploymentProfile

## Purpose

This document defines the phase 1 TenantDeploymentProfile contract for the
Kubernetes migration. It turns tenant feature entitlement into deployment truth:
enabled capabilities, ServicePack deployment, MenuProjection, environment
profile, connectivity mode, and isolation tier all come from the same contract.

This document does not design the runtime-config-refresher replacement and does
not redesign storage.

## Terminology

- `TenantDeploymentProfile`: canonical tenant deployment contract.
- `CapabilityPack`: product capability contract.
- `ServicePack`: deployable runtime pack.
- `MenuProjection`: generated UI and route visibility projection.

## Final Proposed Schema

```ts
type EnvironmentProfileName = 'dev' | 'stage' | 'prod';
type IsolationTier = 'shared' | 'premium-cell' | 'dedicated-cluster';
type ConnectivityMode = 'tailscale' | 'customer-vpn' | 'dual' | 'public-mtls';

type CapabilityPackState = 'enabled' | 'disabled';
type ServicePackState = 'deployed' | 'shared-reference' | 'omitted';
type ServicePackPlacement = 'shared' | 'tenant-dedicated';

type TenantDeploymentProfile = {
  apiVersion: 'veyviz.io/v1alpha1';
  kind: 'TenantDeploymentProfile';
  metadata: {
    name: string;
    labels?: Record<string, string>;
  };
  spec: {
    tenant: {
      id: string;
      displayName?: string;
      keycloakRealm: string;
      hosts: string[];
    };
    environmentProfile: {
      name: EnvironmentProfileName;
      platform: 'gke-standard-regional';
      region: string;
      clusterRef: string;
    };
    isolation: {
      tier: IsolationTier;
      cellRef: string;
      namespace: string;
      dedicatedClusterApproved?: boolean;
    };
    connectivity: {
      mode: ConnectivityMode;
      ingressClass: 'gke' | 'istio-selective';
      staticExternalIpRef?: string;
    };
    security: {
      workloadIdentity: true;
      secretManager: true;
      humanAuthRealmRef: string;
      machineAuthIssuerRef?: string;
      machineAuthCaSecretRef?: string;
    };
    capabilityPacks: Array<{
      id: string;
      version: string;
      state: CapabilityPackState;
      servicePackRefs: string[];
    }>;
    servicePacks: Array<{
      id: string;
      version: string;
      state: ServicePackState;
      placement: ServicePackPlacement;
      capabilityPackRefs: string[];
    }>;
    menuProjection: {
      source: 'capabilityPacks';
      independentConfigAllowed: false;
    };
    validation: {
      denyUnknownCapabilityPacks: true;
      denyUnknownServicePacks: true;
      denyIndependentMenuProjection: true;
      denyServicePackWithoutCapabilityPack: true;
      denyMenuProjectionWithoutCapabilityPack: true;
    };
  };
};
```

## Capability To Service Matrix

| CapabilityPack    | MenuProjection / routes              | ServicePack services                                                                               |
| ----------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `platform-core`   | app shell, auth, health              | `web`, `api-gateway-core`, `topology-service`, `keycloak`                                          |
| `dashboard`       | `dashboard`, `/`                     | `web`, `api-gateway-core`, `topology-service`, `alerts-service`, `analytics-service`               |
| `integrations`    | integration admin APIs               | `integration-dispatcher`                                                                           |
| `alerts`          | `alerts`, `/alerts`                  | `api-gateway-alerts`, `alerts-service`                                                             |
| `live-video`      | `live`, `/live`                      | `signaling`, `mqtt-bridge`, VerneMQ, MediaMTX, TURN, `live-transcoder`, optional `cloud-processor` |
| `recordings`      | `recordings`, `/recordings`          | `recordings-service`, MediaMTX                                                                     |
| `site-topology`   | `siteTopology`, `/inventory`         | `topology-service`, `mqtt-bridge`, VerneMQ, MediaMTX                                               |
| `analytics`       | `analytics`, inventory analytics tab | `analytics-service`, Redis integration                                                             |
| `lnpr`            | `lnpr`, LNPR settings                | `analytics-service`, `alerts-service`, Redis LNPR stream integration                               |
| `watchlist`       | `watchlist`, watchlist policy        | `watchlist-service`, `alerts-service`                                                              |
| `forensics`       | `forensics`, `/forensics`            | `forensics-service`, processor adapter, `watchlist-service`, `recordings-service`                  |
| `reports`         | reports/settings surfaces            | `reports-service`, ClamAV                                                                          |
| `admin-iam`       | `iam`, `settings`                    | `topology-service`, `api-gateway-core`, Keycloak                                                   |
| `external-ingest` | `/ingest-api`, `/ingest-bootstrap`   | ingress, `api-gateway-core`, `api-gateway-alerts`, service-client CA bindings                      |

## Shared Tier Rules

Can stay shared:

- `web`
- API gateways
- topology/IAM
- alerts, analytics, watchlist, forensics, recordings, and reports services
- Keycloak runtime with tenant realm isolation
- managed Mongo, managed Redis, Cloud SQL, and GCS
- MediaMTX, VerneMQ, TURN, signaling, observability, and ingress controllers

Must be tenant-dedicated logically:

- `TenantDeploymentProfile`
- Keycloak realm and client config
- IAM bindings
- tenant host routing
- tenant secret references
- tenant data prefixes and scopes
- tenant quotas
- tenant validation evidence

Disabled means:

- A shared ServicePack may still run for other tenants.
- This tenant gets no MenuProjection item.
- This tenant gets no route or API access.
- This tenant gets no IAM seed for that CapabilityPack.
- This tenant gets no jobs, stream subscriptions, callbacks, or machine
  credentials for that CapabilityPack.

## Premium-Cell Rules

Can stay shared:

- GKE regional cluster
- ingress controller
- cert-manager or external-dns equivalent
- Workload Identity
- Secret Manager
- Velero
- observability
- managed state services, if tenant-scoped by contract

Must be tenant-dedicated:

- namespace
- service accounts
- network policies
- tenant ingress and hosts
- tenant secret references
- enabled ServicePack workloads unless the catalog marks them shared
  dependencies
- machine-auth bindings for enabled machine CapabilityPacks
- media-plane ServicePacks when requested as tenant-dedicated

Disabled means:

- ServicePack is `omitted`.
- No tenant namespace resources render.
- No MenuProjection item renders.
- Direct routes and APIs fail capability checks.
- No background workers, streams, callbacks, machine certs, or tenant config are
  provisioned.

## Validation Rules

Fail validation when:

- `menuProjection.source` is not `capabilityPacks`.
- `menuProjection.independentConfigAllowed` is not `false`.
- MenuProjection output contains a menu whose owning `CapabilityPack.state` is
  not `enabled`.
- `servicePacks[].state` is `deployed` while all referenced
  `capabilityPackRefs` are disabled or absent.
- `servicePacks[].state` is `shared-reference` while all referenced
  `capabilityPackRefs` are disabled or absent.
- `capabilityPacks[].state` is `disabled` and `servicePackRefs` contains
  deployed tenant resources.
- `isolation.tier: shared` uses `servicePacks[].placement: tenant-dedicated`
  without explicit catalog allowance.
- `isolation.tier: premium-cell` enables a CapabilityPack but leaves required
  ServicePack absent.
- `isolation.tier: dedicated-cluster` lacks `dedicatedClusterApproved: true`.
- `environmentProfile.platform` is not `gke-standard-regional`.
- `environmentProfile.name: prod` uses mocks, local env files, or inline
  secrets.
- `connectivity.mode` is missing or unsupported.
- Machine routes are guarded only by human auth.
- Secret material appears in `TenantDeploymentProfile` instead of Secret
  Manager refs.
- Redis is declared as durable source of truth for critical business workflow
  state.

## Repo-Relative File Layout

- `docs/adr/ADR-001-tenant-deployment-profile.md`
- `docs/adr/ADR-002-capability-pack-deployment-model.md`
- `docs/k8s-tenant-deployment-profile.md`
- `libs/shared/src/domain/tenant-deployment-profile.ts`
- `libs/shared/src/domain/capability-pack-catalog.ts`
- `libs/shared/src/domain/service-pack-catalog.ts`
- `libs/shared/src/domain/menu-projection.ts`
- `deploy/k8s/profiles/env/dev.yaml`
- `deploy/k8s/profiles/env/stage.yaml`
- `deploy/k8s/profiles/env/prod.yaml`
- `deploy/k8s/profiles/tenants/demo-shared.yaml`
- `deploy/k8s/profiles/tenants/acme-premium-cell.yaml`
- `deploy/k8s/cells/shared/values.yaml`
- `deploy/k8s/cells/premium-cell/values.yaml`
- `tools/k8s/validate-tenant-deployment-profile.mjs`

## Example Shared Tenant Profile

```yaml
apiVersion: veyviz.io/v1alpha1
kind: TenantDeploymentProfile
metadata:
  name: demo-shared
  labels:
    isolationTier: shared
spec:
  tenant:
    id: demo
    displayName: Demo
    keycloakRealm: demo
    hosts:
      - demo.stage.example
  environmentProfile:
    name: stage
    platform: gke-standard-regional
    region: asia-south1
    clusterRef: gke-stage-asia-south1
  isolation:
    tier: shared
    cellRef: shared-stage
    namespace: veyviz-shared-stage
  connectivity:
    mode: tailscale
    ingressClass: gke
  security:
    workloadIdentity: true
    secretManager: true
    humanAuthRealmRef: keycloak/demo
  capabilityPacks:
    - id: platform-core
      version: v1
      state: enabled
      servicePackRefs: [platform-core]
    - id: dashboard
      version: v1
      state: enabled
      servicePackRefs: [dashboard]
    - id: alerts
      version: v1
      state: enabled
      servicePackRefs: [alerts]
    - id: analytics
      version: v1
      state: enabled
      servicePackRefs: [analytics]
    - id: forensics
      version: v1
      state: disabled
      servicePackRefs: []
  servicePacks:
    - id: platform-core
      version: v1
      state: shared-reference
      placement: shared
      capabilityPackRefs: [platform-core]
    - id: dashboard
      version: v1
      state: shared-reference
      placement: shared
      capabilityPackRefs: [dashboard]
    - id: alerts
      version: v1
      state: shared-reference
      placement: shared
      capabilityPackRefs: [alerts]
    - id: analytics
      version: v1
      state: shared-reference
      placement: shared
      capabilityPackRefs: [analytics]
  menuProjection:
    source: capabilityPacks
    independentConfigAllowed: false
  validation:
    denyUnknownCapabilityPacks: true
    denyUnknownServicePacks: true
    denyIndependentMenuProjection: true
    denyServicePackWithoutCapabilityPack: true
    denyMenuProjectionWithoutCapabilityPack: true
```

## Example Premium-Cell Tenant Profile

```yaml
apiVersion: veyviz.io/v1alpha1
kind: TenantDeploymentProfile
metadata:
  name: acme-premium-cell
  labels:
    isolationTier: premium-cell
spec:
  tenant:
    id: acme
    displayName: Acme Retail
    keycloakRealm: acme
    hosts:
      - acme.example
  environmentProfile:
    name: prod
    platform: gke-standard-regional
    region: asia-south1
    clusterRef: gke-prod-asia-south1
  isolation:
    tier: premium-cell
    cellRef: cell-acme-prod
    namespace: veyviz-cell-acme-prod
  connectivity:
    mode: dual
    ingressClass: istio-selective
    staticExternalIpRef: acme-control-plane-ip
  security:
    workloadIdentity: true
    secretManager: true
    humanAuthRealmRef: keycloak/acme
    machineAuthIssuerRef: service-client/acme
    machineAuthCaSecretRef: secret-manager/acme-service-client-ca
  capabilityPacks:
    - id: platform-core
      version: v1
      state: enabled
      servicePackRefs: [platform-core]
    - id: live-video
      version: v1
      state: enabled
      servicePackRefs: [live-video]
    - id: recordings
      version: v1
      state: enabled
      servicePackRefs: [recordings]
    - id: lnpr
      version: v1
      state: enabled
      servicePackRefs: [lnpr]
    - id: external-ingest
      version: v1
      state: enabled
      servicePackRefs: [external-ingest]
    - id: reports
      version: v1
      state: disabled
      servicePackRefs: []
  servicePacks:
    - id: platform-core
      version: v1
      state: deployed
      placement: tenant-dedicated
      capabilityPackRefs: [platform-core]
    - id: live-video
      version: v1
      state: deployed
      placement: tenant-dedicated
      capabilityPackRefs: [live-video]
    - id: recordings
      version: v1
      state: deployed
      placement: tenant-dedicated
      capabilityPackRefs: [recordings]
    - id: lnpr
      version: v1
      state: deployed
      placement: tenant-dedicated
      capabilityPackRefs: [lnpr]
    - id: external-ingest
      version: v1
      state: deployed
      placement: tenant-dedicated
      capabilityPackRefs: [external-ingest]
  menuProjection:
    source: capabilityPacks
    independentConfigAllowed: false
  validation:
    denyUnknownCapabilityPacks: true
    denyUnknownServicePacks: true
    denyIndependentMenuProjection: true
    denyServicePackWithoutCapabilityPack: true
    denyMenuProjectionWithoutCapabilityPack: true
```
