# Forensics Service Pack

This base slice scaffolds the Kubernetes-facing forensics ServicePack.

Phase 1 storage authority is Cloud SQL PostgreSQL. Redis is intentionally not a forensics durable-state binding. Older `FORENSICS_REDIS_URL` VM config is treated as legacy/reserved and is not rendered by this base.

Environment and cell overlays must fill:

- namespace and image tag or digest
- Workload Identity Google service account annotation
- Secret Manager resource names and versions
- Cloud SQL/PostgreSQL endpoint placeholders
- approved source host allowlist placeholders
- processor base URL and processor allowlist placeholders
- callback base URL and callback service-client identity placeholders
- processor egress policy target bindings

This base must not contain real project IDs, hosts, database names, credentials, processor URLs, callback URLs, approved-source hosts, or Redis durable-state bindings.
