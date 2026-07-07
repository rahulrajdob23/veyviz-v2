# Admin IAM ServicePack Scaffold

This directory is the Kubernetes-facing ServicePack slice for the `admin-iam`
capability. It is placeholder-safe scaffold, not production-ready GKE wiring.

Runtime shape:

- `admin-iam` owns IAM and settings visibility.
- The pack references `topology-service`, `api-gateway-core`, and Keycloak from
  `platform-core`.
- Tenant decisions must omit this pack when the capability is disabled.

Deferred:

- real Keycloak realm/client bootstrap resources
- tenant IAM seed jobs
- real Workload Identity GSA bindings
- real Secret Manager secret names and versions
