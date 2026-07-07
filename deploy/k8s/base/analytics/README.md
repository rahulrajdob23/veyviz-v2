# Analytics ServicePack Scaffold

This directory is the Kubernetes-facing ServicePack slice for analytics and
runtime support. It is a placeholder-safe base, not production-ready GKE wiring.

Included scaffold workload:

- `analytics-service`

Capability and ServicePack model:

- `analytics` owns the `/analytics` human analytics surface.
- `lnpr` owns the `/lnpr` and LPR policy/operator surfaces in
  `deploy/k8s/base/lnpr`.
- Both surfaces can still bind to the same `analytics-service` runtime in phase
  1, but their CapabilityPack and ServicePack catalog records remain separate.

Redis and storage rules:

- Redis streams are modeled only as bounded transient ingest compatibility.
- `analytics:perimeter`, `analytics:footfall`, and optional `analytics:stream`
  must have `MAXLEN`, trim, or equivalent bounded retention in an
  overlay/runtime contract before phase 1 acceptance.
- MongoDB remains the phase 1 durable authority for analytics history.
- Redis is never modeled as durable truth for accepted analytics or LNPR data.

Deferred:

- final Gateway/HTTPRoute resources and hostnames
- real Workload Identity GSA bindings
- real Secret Manager secret names and versions
- real MongoDB and Redis endpoints
- producer ACL users and Redis stream trim enforcement implementation
- production-grade probes, autoscaling, disruption budgets, and full
  NetworkPolicy
