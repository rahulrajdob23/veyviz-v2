# Current Runtime State

Generated: 2026-07-04T20:09:59.894Z

## Result

Helm release `vevyiz-tenants` is `deployed` at revision `155`. Deployment convergence captured 26 deployments with 0 not ready. Runtime SLO/security check passed.

## Host Checks

| Host check | Result |
| app root | 307 |
| app health | 200 |
| ingest root | 000|schannel: server closed abruptly (missing close_notify) |
| ingest health | 000|schannel: server closed abruptly (missing close_notify) |

## Residual Blocker

The app host is healthy, but the ingest host still returns a TLS/reset result in the captured check. That remains a GO blocker for ingest-backed external callbacks and service-client write paths.
