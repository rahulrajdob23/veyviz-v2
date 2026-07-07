# Live Two-Tenant Product Chain Repair Proof - 2026-07-07

## Result

PASS for the current-path KGF and Pukalakkatt AI-rule product chain on live `vevyiz-tenants`.

This proof does not claim final production GO. Webhook receiver validation and pre-customer-data ops backup/restore conditions remain outside this fix.

## Fixes Deployed

- API Gateway now retries one transient Nest TCP close/reset for topology-backed service-client and camera-calibration calls.
- Analytics now resolves AI-rule measurement cameras from topology registry responses shaped as `data.items`, not only root `items`.
- Helm tenant values were updated to the deployed image digests for reproducible rollout.

## Deployment

- Project: `vevyiz-tenants`
- Namespace: `vevyiz-tenants`
- Release: `vevyiz-tenants`
- Helm revision: `187`
- API Gateway Cloud Build: `f1bd8c7d-0864-4491-9e5f-b918fa6c4df6`
- API Gateway image digest: `sha256:eeeada25c305dd66c2a3c2c10dbda71eb78e24992be845adff5aa8a448fcbddb`
- Analytics Cloud Build: `e12f907a-3e92-4e0c-ad3f-25bfc3129813`
- Analytics image digest: `sha256:3b2cf57de6176fac992880e7c9f209c90f162f3e3fd2ec6394479f2a0a76ff01`

## Live Proof

KGF tenant:

- Tenant: `kgf-studio`
- Admin path: live Playwright mutation proof passed.
- Product chain checks: queue metrics, dwell metrics, restricted-zone metrics, LPR context, queue breaches API, Operations Ledger event, Alerts UI summary, LNPR UI context.
- Proof timestamp: `2026-07-07T11:11:44.201Z`

Pukalakkatt tenant:

- Tenant: `pukalakkatt-builders`
- Admin path: live Playwright mutation proof passed.
- Product chain checks: queue metrics, dwell metrics, restricted-zone metrics, LPR context, queue breaches API, Operations Ledger event, Alerts UI summary, LNPR UI context.
- Proof timestamp: `2026-07-07T11:12:20.284Z`

## Post-Deploy Checks

- Runtime SLO/security check: PASS
- `prod-matrix.spec.ts` for `kgf-studio`: PASS, 3/3
- `prod-matrix.spec.ts` for `pukalakkatt-builders`: PASS, 3/3
- `api-gateway-core` rollout: PASS, ready `2/2`
- `api-gateway-alerts` rollout: PASS, ready `2/2`
- `analytics-service` rollout: PASS, ready `1/1`

## Remaining Non-Fake-Green Blockers

- Webhook receiver remains paused by owner decision; watchlist/topology receiver proof is not claimed.
- Ops backup/restore remains `PASS_WITH_PRE_CUSTOMER_DATA_CONDITIONS`: scheduled Mongo logical backup, mock restore proof, and Cloud SQL clone restore drill are still required before onboarding real customer data.
- RPI edge live RCA remains blocked by noninteractive SSH auth, not by product runtime.
