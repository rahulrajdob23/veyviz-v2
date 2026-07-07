# Integrations ServicePack

`integrations` owns the optional `integration-dispatcher` worker for GKE.

Ownership decision: use a dedicated ServicePack, not `platform-core` and not `external-ingest`. The dispatcher is a real outbound webhook worker with MongoDB subscription authority, transient Redis stream reads, webhook signing, retry, and dead-letter behavior. It should run only when the tenant or shared tier enables integrations.

Default security posture:

- MongoDB is the durable authority for `integration_subscriptions` and `topology_sync_events`.
- Redis is transient watchlist stream input only.
- Webhook signing uses `DISPATCHER_SIGNING_SECRET` from Secret Manager sync.
- Public webhook egress is denied by default. Overlays must add an approved egress gateway or equivalent policy and an allowlist reference.
- No real webhook URLs, MongoDB URLs, Redis URLs, Secret Manager resource values, registry hosts, or credentials belong in base manifests.

This pack is scaffold-only. It does not apply a cluster, create Secret Manager values, provision MongoDB or Redis, or authorize production webhook delivery.
