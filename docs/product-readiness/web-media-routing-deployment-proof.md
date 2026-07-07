# Web Media Routing Deployment Proof

Timestamp: 2026-07-07T10:38:18.8203725Z
Branch: codex/product-readiness-integration
Source commit: 27f5571e

## Deployment

- Cloud Build project: vevyiz-tenants
- Cloud Build region: asia-south1
- Cloud Build ID: ceb2343d-514e-4eec-a7f5-f21e51f81416
- Image: asia-south1-docker.pkg.dev/vevyiz-tenants/veyviz/web@sha256:99a82677f5b7def9357186ff346f276b2606092f642ff800567de9a4e46196cf
- Helm release: vevyiz-tenants
- Helm namespace: vevyiz-tenants
- Helm revision: 185
- Rollout: deployment/web successfully rolled out

## Runtime Checks

- Runtime SLO/security smoke: PASS
- Unauthenticated sd_h264 RTSP BFF request: 401, no ticket/storage leak marker
- Unauthenticated recordings media route: no signed GCS marker
- Unauthenticated alerts media route: no signed GCS marker
- KGF admin/viewer prod matrix: PASS, 3/3
- Pukalakkatt admin/viewer prod matrix: PASS, 3/3

## Important Notes

- One uth-entry.spec.ts mock-style login-hint test timed out in live mode; 7/8 auth-entry checks passed. The failed case waits for a mocked request and is not treated as a live production blocker.
- Initial prod matrix attempts saw transient 500s during post-rollout convergence. Direct authenticated probes then returned 200, and both tenant matrices passed after convergence.

## Remaining NO_GO Blockers

- Webhook receiver remains paused by owner decision: watchlist/topology receiver auth/signature is not configured for final green.
- RPI edge RCA and sd/hd_ai camera resource proof are still pending reliable edge telemetry.
- Ops backup/restore proof and policy-audit pre-production hash-chain exclusion/reset/backfill proof remain outside this web rollout.
- Full production GO is not claimed.
