# Veyviz Integration Skill Library

Use focused skills for a bounded change:

- `veyviz-integration-intake`: scope business flow and owners.
- `veyviz-tenant-identity-contract`: tenant, camera, role, device, and service-client contracts.
- `veyviz-contracts-and-boundaries`: gateway, owner, internal command, and data authority changes.
- `veyviz-business-event-chain`: Drawing, Alert, Analytics, Ledger, LPR, Watchlist, Report, and Forensics flows.
- `veyviz-media-security`: uploads, media proxies, previews, recordings, and signed URLs.
- `veyviz-stream-connector`: enrollment, MQTT, RTSP, SD, HD_AI, MediaMTX, and edge continuity.
- `veyviz-provider-and-secret-contract`: providers, webhooks, service clients, Secret Manager, and delivery proof.
- `veyviz-runtime-and-production-proof`: Cloud Build, Terraform, Helm, runtime proof, rollback, and current evidence.

Use `veyviz-integration-orchestrator` for a feature, migration, vendor integration, architecture rework, or production change spanning multiple domains. It begins with intake, selects only applicable focused skills, requires focused proof before wider regression, and prevents completion claims without deployed runtime and UI/API evidence.

The personal plugin `veyviz-product-integration` exposes the same skills as `veyviz-product-*` aliases outside an active Veyviz worktree. The repository skills remain canonical; the aliases do not carry product logic, secrets, tenant values, or copies of RCA material.
