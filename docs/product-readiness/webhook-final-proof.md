# Webhook Final Proof

Generated: 2026-07-05T08:20:00Z

## Result

Final status: `BLOCKED_RECEIVER_SIDE_WEBHOOK_AUTH`

Veyviz-side source and runtime hardening is now deployed through Cloud Build and
Helm:

- topology/watchlist signing is platform-managed as
  `env:DISPATCHER_SIGNING_SECRET`;
- editable topology/watchlist signing-secret input is hidden in the web UI;
- API Gateway rejects cross-domain subscribed events with `400`;
- API Gateway exposes the same allowed webhook base as topology and dispatcher;
- integration-dispatcher egress is no longer blocked by its NetworkPolicy;
- required signature headers were present in the live runtime canary.

The remaining blocker is receiver-side behavior at `kgfaiservices.veyviz.com`:

- watchlist webhook returned HTTP `400` with
  `watchlist_webhook_signature_invalid`;
- topology webhook returned HTTP `401` with `forensics_auth_required`.

That means Veyviz can now reach and sign requests to the receiver, but the
receiver verification/configuration is not accepting the watchlist/topology
webhook contract.

## Signing Secret Model

The operator should not type or know the raw webhook signing secret in the
service-client form. The sender stores the safe reference:

```text
env:DISPATCHER_SIGNING_SECRET
```

The raw secret remains in Secret Manager and is exposed to
`integration-dispatcher` by runtime secret wiring. The receiver at
`kgfaiservices.veyviz.com` must have the same raw value in its own verification
configuration. The service-client certificate, bootstrap token, and Redis
publisher password are separate credentials and are not webhook signing secrets.

Secret metadata was observed for:

```text
vevyiz-tenants-premium-cell-integrations-webhook-signing-secret
```

Enabled versions observed: `1`

The secret payload was not read or printed.

## Source And Helm Proof

Focused verification:

```text
pnpm --filter @veyviz/api-gateway test -- service-clients.service.spec.ts integrations.controller.spec.ts internal-or-service-client-media-ingest.guard.spec.ts
pnpm --filter @veyviz/topology test -- integration-subscriptions.service.spec.ts
node --test tools/quality/settings-ux-contract.test.mjs
helm lint deploy/helm/veyviz-hub -f deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml -f artifacts/deploy/final-burn-image-digests.values.yaml
```

Results:

- Latest API Gateway focused Jest: `22/22` passed.
- Topology focused Jest: `6/6` passed.
- Settings UX contract: `11/11` passed.
- Helm lint: passed.

## Live Runtime Proof

Deployment path:

- Cloud Build API Gateway image:
  `sha256:16cadcb04f07730a5466a70bcea064c0df8074cf7c8e37d5b2d1a80a0d9d9f20`
- Cloud Build topology image:
  `sha256:6c3d11b27518ff603440f13cbc6c02474abfba4ad191581930d991bba711a24f`
- Cloud Build web image:
  `sha256:9f31ea1ad5c7a63340199621a09f9e3ec28dd745bc8591975f2a754944d74e49`
- Helm revision: `157`

Read-only runtime checks:

- `api-gateway-core-config` has
  `INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS=https://kgfaiservices.veyviz.com`
- `api-gateway-core-config` has
  `TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS=https://kgfaiservices.veyviz.com`
- `api-gateway-core-config` has
  `WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS=https://kgfaiservices.veyviz.com`
- `topology-service-config` has the same allowed base values.
- `integrations-dispatcher-egress-boundary` includes approved receiver CIDR
  `8.232.26.9/32` on TCP `443`.
- `https://app.veyviz.com/api/healthz` returned HTTP `200`.

## Live Canary Status

The canary was executed from inside the `integration-dispatcher` pod so the
runtime used its mounted `DISPATCHER_SIGNING_SECRET` internally. The secret
value was not printed.

Required outbound headers were present:

- `X-Veyviz-Tenant-Id`
- `X-Veyviz-Domain`
- `X-Veyviz-Timestamp`
- `X-Veyviz-Signature`

Results:

- Watchlist endpoint:
  `https://kgfaiservices.veyviz.com/api/watchlist/webhook`
  - HTTP status: `400`
  - tenant: `kgf-studio`
  - event: `watchlist.person.upsert`
  - receiver code: `watchlist_webhook_signature_invalid`
- Topology endpoint:
  `https://kgfaiservices.veyviz.com/api/topology/webhook`
  - HTTP status: `401`
  - tenant: `kgf-studio`
  - event: `topology.camera.upsert`
  - receiver code: `forensics_auth_required`

## Latest Runtime Rerun

Rerun time: 2026-07-05T13:27:22Z

The canary was rerun from inside the live `integration-dispatcher` pod after
the later Helm revision `162` rollout. The runtime secret was used internally;
the secret value and signature value were not printed.

Required outbound headers were still present:

- `X-Veyviz-Tenant-Id`
- `X-Veyviz-Domain`
- `X-Veyviz-Timestamp`
- `X-Veyviz-Signature`

Rerun results:

- Watchlist endpoint:
  - HTTP status: `400`
  - tenant: `kgf-studio`
  - event: `watchlist.person.upsert`
  - event ID: `codex-rerun-watchlist-1783258042683`
  - receiver code: `watchlist_webhook_signature_invalid`
- Topology endpoint:
  - HTTP status: `401`
  - tenant: `kgf-studio`
  - event: `topology.camera.upsert`
  - event ID: `codex-rerun-topology-1783258042683`
  - receiver code: `forensics_auth_required`

The blocker remains current.

## Remaining Blocker

Receiver-side webhook verification/configuration must be fixed:

- receiver must verify with the same platform signing secret value;
- topology endpoint must accept topology webhook auth instead of requiring
  forensics auth.
