# Post-12Z stress-capacity Load Report

Decision: **HOLD_FOR_FIXES**

Generated: 2026-06-14T09:50:37.837Z

## Evidence

- Missing evidence: none
- Requests: 6346
- Latency p50/p95/p99: 1141.9145595 / 5035.1358632500005 / 6530.409843500006 ms
- 5xx count: 10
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
| reports-service | 77 / 77 | 74 / 74 | 0 | 0 | 116 / 231 | 128 / 256 | 1 / 3 |
| api-gateway-alerts | 24 / 24 | 60 / 60 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| integration-dispatcher | 2 / 2 | 33 / 33 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| legal-service | 26 / 26 | 38 / 38 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| api-gateway-core | 58 / 58 | 65 / 65 | 0 | 0 | 87 / 174 | 128 / 256 | 1 / 3 |
| vernemq | 2 / 2 | 88 / 88 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| live-transcoder | 1 / 1 | 19 / 19 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| turn | 1 / 1 | 15 / 15 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| watchlist-service | 1 / 1 | 51 / 51 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| runtime-config-controller | 4 / 4 | 66 / 66 | 35 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| clamav | 1 / 1 | 1031 / 1031 | 0 | 0 | 50 / 100 | 1341 / 1856 | 1 / 3 |
| forensics-service | 1 / 1 | 32 / 32 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mqtt-bridge | 3 / 3 | 37 / 37 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| operations-ledger-service | 2 / 2 | 45 / 45 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| lpr-service | 1 / 1 | 51 / 51 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| web | 499 / 499 | 145 / 145 | 0 | 0 | 749 / 1497 | 189 / 261 | 1 / 3 |
| api-gateway | 3 / 3 | 58 / 58 | 2 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| topology-service | 239 / 239 | 71 / 71 | 0 | 0 | 359 / 717 | 128 / 256 | 1 / 3 |
| recordings-service | 6 / 6 | 53 / 53 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| qa-reports-mongo | 3 / 3 | 176 / 176 | 0 | 0 | 50 / 100 | 229 / 317 | 1 / 3 |
| keycloak | 2 / 2 | 536 / 536 | 0 | 0 | 50 / 100 | 697 / 965 | 1 / 3 |
| policy-audit-service | 1 / 1 | 35 / 35 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| signaling | 1 / 1 | 40 / 40 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| analytics-service | 20 / 20 | 61 / 61 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mongodb | 244 / 244 | 548 / 548 | 0 | 0 | 366 / 732 | 713 / 987 | 1 / 3 |
| qa-smoke-jwks | 1 / 1 | 18 / 18 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| alerts-service | 9 / 9 | 63 / 63 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mediamtx | 1 / 1 | 5 / 5 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| qa-core-nats-reports | 1 / 1 | 4 / 4 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| topology-health-redis | 13 / 13 | 3 / 3 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |

## Safety

- Secret values printed: false
- Tokens, cookies, storage states committed: false
- Raw payloads printed: false
