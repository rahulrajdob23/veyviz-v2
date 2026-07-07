# Data, Auth, and Runtime Grounding Checklist

Use this checklist before implementation planning for any new feature.

## Data grounding

Confirm all of the following:

- which persistent store is authoritative
  - MongoDB
  - Redis
  - object storage
  - MQTT topics only
  - no persistence
- whether the feature adds:
  - new collection
  - new index
  - new stream or pubsub key
  - new bucket or prefix
  - new TTL or retention rule
- whether historical reads use:
  - raw events
  - rollups
  - cached snapshots
  - derived views

## Auth grounding

Decide exactly which principal type applies:

- browser user via OIDC
- internal service via `INTERNAL_SERVICE_TOKEN`
- device via device cert
- external machine via service-client mTLS
- admin-only operator flow

For every feature, specify:

- who can call it
- where the identity is resolved
- where permissions are enforced
- what negative cases must fail

## Runtime grounding

Confirm:

- whether the feature is synchronous, background, scheduled, or event-driven
- whether it changes startup requirements
- whether it needs new env vars or secrets
- whether it changes probes, ports, or resource needs
- whether it affects realtime fanout, websocket tickets, or MQTT topics
- whether it changes bucket provisioning, signed URLs, or IAM behavior

## Invariants that should be checked every time

- do not break tenant scoping
- do not widen a public edge surface without explicitly documenting it
- do not replace scoped machine identity with a shared token shortcut
- do not add new raw-history growth where a rollup or bounded stream is intended
- do not add feature behavior that depends on VM-only runtime assumptions
- do not make the browser the only source of truth for security-relevant decisions
