# Watchlist ServicePack Scaffold

This directory is the Kubernetes-facing ServicePack slice for the `watchlist`
capability. It is placeholder-safe scaffold, not production-ready GKE wiring.

Included scaffold workloads:

- `watchlist-service`

Surface split:

- Human/browser traffic remains on the shared `api-gateway-core` watchlist
  route group and uses Keycloak/OIDC plus tenant permissions for `/watchlist`,
  `/api/watchlist`, and `/web-api/watchlist`.
- Machine sync routes for `/api/watchlist/snapshot` and
  `/api/watchlist/changes` are modeled separately as service-client routes
  with the `watchlist.sync.read` permission and `watchlist_sync` purpose.
- `watchlist-service` stays internal TCP only behind the gateway route group.

Storage and scan placeholders:

- MongoDB is the phase 1 durable authority target for people, face metadata,
  matches, subscribers, sync config, signing settings, and snapshots.
- GCS is the authority for watchlist face attachment objects.
- Redis is represented only as cache and bounded change-stream transport.
  It must not be treated as durable watchlist state.
- ClamAV/upload-scan is a placeholder dependency for accepted face uploads.
- Secret values are not present in this base. Secret Manager resource names,
  GCS bucket names, Redis endpoints, MongoDB endpoints, ClamAV endpoints, and
  image tags are overlay-owned placeholders.

Deferred:

- closing the current Redis-only watchlist authority gap in service code
- real Gateway/HTTPRoute resources and hostnames
- real Workload Identity GSA bindings
- real Secret Manager secret names and versions
- real MongoDB, Redis, GCS, and ClamAV values
- runtime-config-controller reconciliation behavior
- production-grade probes, autoscaling, disruption budgets, and full egress policy
