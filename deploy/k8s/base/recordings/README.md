# Recordings ServicePack Scaffold

This directory is the Kubernetes-facing ServicePack slice for the `recordings`
capability. It is placeholder-safe scaffold, not production-ready GKE wiring.

Included scaffold workloads:

- `recordings-service`

Surface split:

- Human/browser traffic remains on the shared `api-gateway-core` recordings
  route group and uses Keycloak/OIDC plus tenant permissions for `/recordings`,
  `/api/recordings`, and signed URL requests.
- Machine media ingest for `/api/media/recordings` is modeled separately as a
  service-client route with the `recordings.ingest.write` permission and
  `recordings_ingest` purpose.
- `recordings-service` stays internal TCP only behind the gateway route group.

Storage placeholders:

- MongoDB is the phase 1 durable authority target for recording metadata and
  object pointers.
- GCS is the authority for recording media objects.
- Signed URL config is explicit through GCS signed URL TTL placeholders. The
  legacy Vault fallback is documented as placeholder-only and disabled by
  default in this base.
- No transient cache or stream transport is modeled for recordings in this base.

Deferred:

- real Gateway/HTTPRoute resources and hostnames
- real Workload Identity GSA bindings
- real Secret Manager secret names and versions
- real MongoDB and GCS values
- production lifecycle, retention, archive, and restore policies for media
- runtime-config-controller reconciliation behavior
- production-grade probes, autoscaling, disruption budgets, and full egress policy
