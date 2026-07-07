# Post-12Z onboarding-60m Load Report

Decision: **GO_FOR_PROFILE**

Generated: 2026-06-14T09:50:37.783Z

## Evidence

- Missing evidence: none
- Requests: 92387
- Latency p50/p95/p99: 1377.667095 / 2216.7487715999996 / 2537.50360162 ms
- 5xx count: 0
- Timeout count: not collected
- Auth failure count: 0
- WebSocket reconnect count: not collected
- mTLS pass/reject: not collected / not collected
- Outbox stuck count: not collected
- Projection lag: not collected ms
- Bottleneck service: web

## Resource Recommendations

| Workload | CPU p95/max m | Mem p95/max Mi | Restarts | OOM | Recommended CPU req/limit m | Recommended mem req/limit Mi | HPA min/max |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| device-identity-service | 1 / 1 | 26 / 26 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| reports-service | 85 / 86 | 75 / 88 | 0 | 0 | 128 / 258 | 128 / 256 | 1 / 3 |
| api-gateway-alerts | 25 / 30 | 59 / 60 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| integration-dispatcher | 2 / 2 | 34 / 34 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| legal-service | 25 / 26 | 38 / 38 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| api-gateway-core | 61 / 65 | 68 / 69 | 0 | 0 | 92 / 195 | 128 / 256 | 1 / 3 |
| vernemq | 2 / 2 | 88 / 88 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| live-transcoder | 1 / 1 | 19 / 19 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| turn | 1 / 1 | 15 / 15 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| watchlist-service | 1 / 1 | 51 / 52 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| runtime-config-controller | 5 / 6 | 66 / 66 | 35 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| clamav | 1 / 1 | 1031 / 1031 | 0 | 0 | 50 / 100 | 1341 / 1856 | 1 / 3 |
| forensics-service | 1 / 1 | 32 / 32 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mqtt-bridge | 3 / 3 | 37 / 37 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| operations-ledger-service | 2 / 3 | 45 / 45 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| lpr-service | 1 / 1 | 51 / 52 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| web | 499 / 500 | 146 / 146 | 0 | 0 | 749 / 1500 | 190 / 263 | 1 / 3 |
| api-gateway | 3 / 5 | 58 / 58 | 2 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| topology-service | 245 / 256 | 71 / 72 | 0 | 0 | 368 / 768 | 128 / 256 | 1 / 3 |
| recordings-service | 11 / 13 | 53 / 53 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| qa-reports-mongo | 4 / 4 | 176 / 176 | 0 | 0 | 50 / 100 | 229 / 317 | 1 / 3 |
| keycloak | 4 / 9 | 536 / 536 | 0 | 0 | 50 / 100 | 697 / 965 | 1 / 3 |
| policy-audit-service | 1 / 1 | 35 / 35 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| signaling | 1 / 1 | 40 / 40 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| analytics-service | 24 / 29 | 62 / 62 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mongodb | 276 / 279 | 591 / 635 | 0 | 0 | 414 / 837 | 769 / 1143 | 1 / 3 |
| qa-smoke-jwks | 1 / 1 | 18 / 19 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| alerts-service | 11 / 12 | 63 / 63 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mediamtx | 1 / 1 | 5 / 5 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| qa-core-nats-reports | 1 / 1 | 4 / 4 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| topology-health-redis | 13 / 13 | 3 / 4 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |

## Safety

- Secret values printed: false
- Tokens, cookies, storage states committed: false
- Raw payloads printed: false
