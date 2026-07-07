# LNPR ServicePack Scaffold

This directory is the Kubernetes-facing ServicePack slice for the `lnpr`
capability. It is placeholder-safe scaffold, not production-ready GKE wiring.

Runtime shape:

- `lnpr` owns the `/lnpr`, LPR settings, policy, and operator surfaces.
- Phase 1 keeps the runtime implementation on `analytics-service`.
- New machine ingest should use the `external-ingest` mTLS surface.
- The legacy Redis LNPR stream remains compatibility-only and must stay bounded.

Storage rules:

- MongoDB remains the phase 1 durable authority for accepted LNPR events, visit
  sessions, policies, and purposes.
- Redis is modeled only as transient compatibility ingest.
- No gate actuation or hardware control is implemented here.

Deferred:

- real Gateway/HTTPRoute resources and hostnames
- real Workload Identity GSA bindings
- real Secret Manager secret names and versions
- producer ACL users and Redis stream trim enforcement implementation
- production-grade probes, autoscaling, disruption budgets, and full
  NetworkPolicy
