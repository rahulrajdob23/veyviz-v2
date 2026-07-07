# Site Topology ServicePack Scaffold

This directory is the Kubernetes-facing ServicePack slice for the
`site-topology` capability. It is placeholder-safe scaffold, not production-ready
GKE wiring.

Runtime shape:

- `site-topology` owns inventory and site topology visibility.
- It references `topology-service` from `platform-core`.
- Media-plane dependencies remain references to the `live-video` pack when a
  tenant enables device/media topology surfaces.

Deferred:

- real Gateway/HTTPRoute resources and hostnames
- tenant-specific inventory and device sync overlays
- real Workload Identity GSA bindings
- real Secret Manager secret names and versions
