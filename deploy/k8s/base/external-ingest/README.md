# External Ingest Base Scaffold

Placeholder ServicePack resources for machine-auth external ingest.

Scope:

- `ingest-bootstrap`: service-client enrollment and bootstrap route intent.
- `ingest-api`: machine-only ingest API route intent.
- machine ingress separation from public browser ingress.
- service-client CA and mTLS placeholder references.

Rules preserved here:

- human auth and machine auth stay separate
- browser hosts do not require or terminate machine client certificates
- `/ingest-api/*` and `/ingest-bootstrap/*` route only through machine-ingress
  intent
- Redis, raw RTSP publish, raw MQTT, databases, and internal service ports are
  not public surfaces
- Secret Manager and Workload Identity references stay templates only

These files intentionally avoid final Gateway API, certificate lifecycle,
client-certificate rotation, live secrets, storage redesign, or production
hostnames.

## Image Decision

`ingest-api` and `ingest-bootstrap` remain blocked/deferred for GKE runtime
execution until a real runtime owner is implemented.

See `docs/gke-external-ingest-image-decision.md`.
