# Post-12Z soak-2h Load Report

Decision: **GO_FOR_PROFILE**

Generated: 2026-06-14T09:50:37.990Z

## Evidence

- Missing evidence: none
- Requests: 186539
- Latency p50/p95/p99: 1360.738174 / 2192.2218569 / 2489.63429138 ms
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
| device-identity-service | 1 / 1 | 27 / 27 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| reports-service | 78 / 85 | 89 / 96 | 0 | 0 | 117 / 255 | 128 / 256 | 1 / 3 |
| api-gateway-alerts | 23 / 25 | 60 / 60 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| integration-dispatcher | 2 / 2 | 33 / 34 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| legal-service | 25 / 27 | 38 / 38 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| api-gateway-core | 62 / 68 | 69 / 69 | 0 | 0 | 93 / 204 | 128 / 256 | 1 / 3 |
| vernemq | 2 / 2 | 89 / 89 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| live-transcoder | 1 / 1 | 19 / 19 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| turn | 1 / 1 | 15 / 15 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| watchlist-service | 1 / 1 | 51 / 51 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| runtime-config-controller | 5 / 9 | 66 / 66 | 35 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| clamav | 1 / 1 | 1031 / 1031 | 0 | 0 | 50 / 100 | 1341 / 1856 | 1 / 3 |
| forensics-service | 1 / 2 | 32 / 32 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mqtt-bridge | 3 / 3 | 37 / 37 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| operations-ledger-service | 2 / 5 | 46 / 46 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| lpr-service | 1 / 2 | 51 / 52 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| web | 499 / 500 | 149 / 151 | 0 | 0 | 749 / 1500 | 194 / 272 | 1 / 3 |
| api-gateway | 4 / 7 | 58 / 58 | 2 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| topology-service | 241 / 254 | 72 / 72 | 0 | 0 | 362 / 762 | 128 / 256 | 1 / 3 |
| recordings-service | 8 / 9 | 54 / 54 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| qa-reports-mongo | 3 / 4 | 176 / 177 | 0 | 0 | 50 / 100 | 229 / 319 | 1 / 3 |
| keycloak | 3 / 4 | 537 / 537 | 0 | 0 | 50 / 100 | 699 / 967 | 1 / 3 |
| policy-audit-service | 1 / 2 | 35 / 35 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| signaling | 1 / 3 | 40 / 40 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| analytics-service | 20 / 22 | 62 / 62 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mongodb | 288 / 297 | 797 / 845 | 0 | 0 | 432 / 891 | 1037 / 1521 | 1 / 3 |
| qa-smoke-jwks | 1 / 1 | 18 / 18 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| alerts-service | 9 / 11 | 63 / 63 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mediamtx | 1 / 1 | 5 / 5 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| qa-core-nats-reports | 1 / 1 | 4 / 4 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| topology-health-redis | 13 / 13 | 4 / 4 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |

## Safety

- Secret values printed: false
- Tokens, cookies, storage states committed: false
- Raw payloads printed: false
