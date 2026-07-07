# Webhook Signing Secret Final Proof

Generated: 2026-07-05

Result: **BLOCKED**

Secret Manager metadata exists for `vevyiz-tenants-premium-cell-integrations-webhook-signing-secret` in project `vevyiz-tenants`, with an enabled version observed. The live `integration-dispatcher` deployment consumes `DISPATCHER_SIGNING_SECRET` from Kubernetes secret `integration-dispatcher-runtime-secrets`. Helm and Terraform source both reference the same Secret Manager secret path.

Signed request construction includes the required headers:

- `X-Veyviz-Tenant-Id`
- `X-Veyviz-Domain`
- `X-Veyviz-Timestamp`
- `X-Veyviz-Signature`

Live receiver results:

- Watchlist: HTTP `400`, response code `watchlist_webhook_signature_invalid`.
- Topology: HTTP `401`, response code `forensics_auth_required`.

No secret payload was committed. The final machine artifact is `artifacts/provider-canaries/webhook-signing-secret-final-proof.json`.
