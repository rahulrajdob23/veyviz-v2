# Platform Core ServicePack Scaffold

This directory is the first Kubernetes-facing ServicePack slice for the
`platform-core` capability.

Included scaffold workloads:

- `web`
- `api-gateway-core`
- `topology-service`
- `keycloak`

The manifests are intentionally base-level placeholders. They define workload
shape, internal Services, common labels, non-secret ConfigMaps, and
CapabilityPack/ServicePack catalog entries so tenant renderers can resolve the
pack without deploying unrelated product packs.

Current scaffold wiring:

- foundation placement stays template-driven through `ServicePackScaffoldBinding`
  and namespace labels from `base/foundation`
- config refs, Secret Manager refs, service accounts, Workload Identity refs,
  and DB endpoint placeholders are captured in
  `PlatformCoreConfigSecretBindingProfile` without concrete cloud project,
  region, host, bucket, or secret values
- workload identity, secret delivery, and selective Istio intent reference
  placeholder resources from `base/security`
- `web`, `api-gateway-core`, and `topology-service` use Secret Manager CSI
  file-mount placeholders; `keycloak` uses External Secrets placeholder sync
  because its current startup contract expects Kubernetes `Secret` references
- Keycloak PostgreSQL, topology MongoDB, and topology Redis endpoint refs are
  non-secret placeholders. Credentials remain Secret Manager-owned, and Redis
  remains transient/non-authoritative per ADR-004.
- public HTTPS and private machine-control route intents reference the
  connectivity and ingress placeholder surfaces without hostnames or cloud
  bindings
- network policy intent allows only scaffold control-plane HTTP paths and leaves
  tenant/cell hardening to later overlays

Platform-core overlay entrypoints live under `deploy/k8s/overlays/platform-core`.
Those entrypoints compose this pack with:

- foundation namespace and metadata scaffolding
- Workload Identity, Secret Manager, and selective Istio placeholders
- connectivity mode, tier, and ingress-surface placeholders

They remain placeholder-safe and do not implement real cloud bootstrap.

Deferred to later layers:

- real gateways, hostnames, TLS, static IPs, and connectivity implementations
- real Secret Manager resource names, Workload Identity GSA bindings, CA
  material, and service-client credentials
- managed PostgreSQL, MongoDB, Redis, and storage endpoint values
- tenant-generated MenuProjection output and runtime-config-controller
  reconciliation behavior
