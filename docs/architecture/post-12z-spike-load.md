# Post-12Z spike Load Report

Decision: **HOLD_FOR_FIXES**

Generated: 2026-06-14T09:50:37.908Z

## Evidence

- Missing evidence: none
- Requests: 8562
- Latency p50/p95/p99: 1421.6923 / 2405.86175455 / 8452.129821859997 ms
- 5xx count: 24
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
| reports-service | 75 / 75 | 87 / 87 | 0 | 0 | 113 / 225 | 128 / 256 | 1 / 3 |
| api-gateway-alerts | 23 / 23 | 59 / 59 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| integration-dispatcher | 2 / 2 | 33 / 33 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| legal-service | 24 / 24 | 38 / 38 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| api-gateway-core | 61 / 61 | 68 / 68 | 0 | 0 | 92 / 183 | 128 / 256 | 1 / 3 |
| vernemq | 2 / 2 | 88 / 88 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| live-transcoder | 1 / 1 | 19 / 19 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| turn | 1 / 1 | 15 / 15 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| watchlist-service | 1 / 1 | 51 / 51 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| runtime-config-controller | 4 / 4 | 64 / 64 | 35 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| clamav | 1 / 1 | 1031 / 1031 | 0 | 0 | 50 / 100 | 1341 / 1856 | 1 / 3 |
| forensics-service | 1 / 1 | 32 / 32 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mqtt-bridge | 3 / 3 | 37 / 37 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| operations-ledger-service | 4 / 4 | 45 / 45 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| lpr-service | 1 / 1 | 51 / 51 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| web | 499 / 499 | 145 / 145 | 0 | 0 | 749 / 1497 | 189 / 261 | 1 / 3 |
| api-gateway | 4 / 4 | 58 / 58 | 2 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| topology-service | 227 / 227 | 70 / 70 | 0 | 0 | 341 / 681 | 128 / 256 | 1 / 3 |
| recordings-service | 7 / 7 | 53 / 53 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| qa-reports-mongo | 3 / 3 | 176 / 176 | 0 | 0 | 50 / 100 | 229 / 317 | 1 / 3 |
| keycloak | 4 / 4 | 536 / 536 | 0 | 0 | 50 / 100 | 697 / 965 | 1 / 3 |
| policy-audit-service | 1 / 1 | 35 / 35 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| signaling | 1 / 1 | 40 / 40 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| analytics-service | 22 / 22 | 62 / 62 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mongodb | 282 / 282 | 637 / 637 | 0 | 0 | 423 / 846 | 829 / 1147 | 1 / 3 |
| qa-smoke-jwks | 1 / 1 | 18 / 18 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| alerts-service | 10 / 10 | 63 / 63 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mediamtx | 1 / 1 | 5 / 5 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| qa-core-nats-reports | 1 / 1 | 4 / 4 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| topology-health-redis | 13 / 13 | 3 / 3 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |

## Safety

- Secret values printed: false
- Tokens, cookies, storage states committed: false
- Raw payloads printed: false
