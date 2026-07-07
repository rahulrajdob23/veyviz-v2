# Post-12Z mtls-ingest-eventing Load Report

Decision: **GO_FOR_PROFILE**

Generated: 2026-06-14T09:50:37.713Z

## Evidence

- Missing evidence: none
- Requests: not collected
- Latency p50/p95/p99: n/a / n/a / n/a ms
- 5xx count: 0
- Timeout count: not collected
- Auth failure count: 0
- WebSocket reconnect count: not collected
- mTLS pass/reject: 1 / 1
- Outbox stuck count: 0
- Projection lag: not collected ms
- Bottleneck service: mongodb

## Resource Recommendations

| Workload | CPU p95/max m | Mem p95/max Mi | Restarts | OOM | Recommended CPU req/limit m | Recommended mem req/limit Mi | HPA min/max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| device-identity-service | 1 / 1 | 25 / 25 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| reports-service | 74 / 74 | 72 / 72 | 0 | 0 | 111 / 222 | 128 / 256 | 1 / 3 |
| api-gateway-alerts | 4 / 4 | 56 / 56 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| integration-dispatcher | 2 / 2 | 33 / 33 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| legal-service | 2 / 2 | 36 / 36 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| api-gateway-core | 8 / 8 | 59 / 59 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| vernemq | 2 / 2 | 88 / 88 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| live-transcoder | 1 / 1 | 19 / 19 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| turn | 1 / 1 | 15 / 15 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| watchlist-service | 1 / 1 | 51 / 51 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| runtime-config-controller | 3 / 3 | 63 / 63 | 35 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| clamav | 1 / 1 | 1031 / 1031 | 0 | 0 | 50 / 100 | 1341 / 1856 | 1 / 3 |
| forensics-service | 1 / 1 | 32 / 32 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mqtt-bridge | 3 / 3 | 36 / 36 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| operations-ledger-service | 2 / 2 | 44 / 44 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| lpr-service | 1 / 1 | 51 / 51 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| web | 37 / 37 | 105 / 105 | 0 | 0 | 56 / 111 | 137 / 256 | 1 / 3 |
| api-gateway | 3 / 3 | 58 / 58 | 2 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| topology-service | 3 / 3 | 62 / 62 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| recordings-service | 1 / 1 | 50 / 50 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| qa-reports-mongo | 3 / 3 | 176 / 176 | 0 | 0 | 50 / 100 | 229 / 317 | 1 / 3 |
| keycloak | 2 / 2 | 534 / 534 | 0 | 0 | 50 / 100 | 695 / 962 | 1 / 3 |
| policy-audit-service | 1 / 1 | 34 / 34 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| signaling | 1 / 1 | 39 / 39 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| analytics-service | 4 / 4 | 56 / 56 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mongodb | 133 / 133 | 357 / 357 | 0 | 0 | 200 / 399 | 465 / 643 | 1 / 3 |
| qa-smoke-jwks | 1 / 1 | 17 / 17 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| alerts-service | 1 / 1 | 60 / 60 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mediamtx | 1 / 1 | 5 / 5 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| qa-core-nats-reports | 1 / 1 | 4 / 4 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| topology-health-redis | 5 / 5 | 3 / 3 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |

## Safety

- Secret values printed: false
- Tokens, cookies, storage states committed: false
- Raw payloads printed: false
