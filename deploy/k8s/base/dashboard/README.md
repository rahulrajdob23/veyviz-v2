# Dashboard ServicePack Scaffold

This directory is the Kubernetes-facing ServicePack slice for the `dashboard`
capability. It is placeholder-safe scaffold, not production-ready GKE wiring.

Runtime shape:

- Dashboard uses shared `web`, `api-gateway-core`, `topology-service`,
  `alerts-service`, and `analytics-service` references.
- Tenant deployment decisions control whether the dashboard surface is rendered
  as a shared runtime reference or tenant-dedicated deployment.
- Menu and route visibility must come from the enabled `dashboard`
  CapabilityPack.

Deferred:

- real Gateway/HTTPRoute resources and hostnames
- tenant-specific dashboard query policy overlays
- real Workload Identity GSA bindings
- real Secret Manager secret names and versions
