# Alerts ServicePack Scaffold

This directory is the Kubernetes-facing ServicePack slice for the `alerts`
capability. It is intentionally a placeholder-safe base, not production-ready
GKE wiring.

Included scaffold workloads:

- `api-gateway-alerts`
- `alerts-service`

Surface split:

- Human/browser traffic enters through public HTTPS routes for `/alerts`,
  `/api/alerts`, and `/api/alert-types`.
- Machine alert ingest uses the service-client surface for `/api/media/alerts`.
  Private machine/media connectivity is preferred; public mTLS remains a
  connectivity-mode option, not a browser route.
- `alerts-service` stays internal TCP only and owns alert metadata calls behind
  the gateway.

Storage and secrets:

- MongoDB remains the phase 1 durable authority for alert metadata and rollups.
- GCS remains the authority for alert snapshots and clips.
- Redis is modeled only for transient `alerts:realtime` pubsub/fanout and must
  not be treated as durable alert state.
- Secret values are not present in this base. Secret Manager resource names,
  GCS bucket names, Redis endpoints, MongoDB endpoints, and image tags are
  overlay-owned placeholders.

Deferred:

- real Gateway/HTTPRoute resources and hostnames
- real Workload Identity GSA bindings
- real Secret Manager secret names and versions
- real MongoDB, Redis, and GCS values
- runtime-config-controller reconciliation behavior
- production-grade probes, autoscaling, disruption budgets, and full NetworkPolicy
