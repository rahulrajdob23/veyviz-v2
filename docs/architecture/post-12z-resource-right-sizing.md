# Post-12Z resource-right-sizing Load Report

Decision: **GO_FOR_PROFILE**

Generated: 2026-06-14T15:19:08.147Z

## Evidence

- Missing evidence: none
- Requests: not collected
- Latency p50/p95/p99: n/a / n/a / n/a ms
- 5xx count: 0
- Timeout count: 0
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
| reports-service | 81 / 81 | 88 / 88 | 0 | 0 | 122 / 243 | 128 / 256 | 1 / 3 |
| api-gateway-alerts | 19 / 19 | 56 / 56 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| integration-dispatcher | 2 / 2 | 34 / 34 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| legal-service | 1 / 1 | 37 / 37 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| api-gateway-core | 32 / 38 | 66 / 67 | 0 | 0 | 50 / 114 | 128 / 256 | 2 / 6 |
| vernemq | 2 / 2 | 91 / 91 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| live-transcoder | 1 / 1 | 19 / 19 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| turn | 1 / 1 | 15 / 15 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| watchlist-service | 1 / 1 | 52 / 52 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| runtime-config-controller | 6 / 6 | 66 / 66 | 35 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| clamav | 1 / 1 | 1033 / 1033 | 0 | 0 | 50 / 100 | 1343 / 1860 | 1 / 3 |
| forensics-service | 1 / 1 | 26 / 26 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mqtt-bridge | 3 / 3 | 38 / 38 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| operations-ledger-service | 4 / 4 | 46 / 46 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| lpr-service | 2 / 2 | 41 / 41 | 0 | 0 | 50 / 100 | 128 / 256 | 2 / 6 |
| web | 184 / 209 | 144 / 145 | 0 | 0 | 276 / 627 | 188 / 261 | 2 / 6 |
| api-gateway | 5 / 5 | 58 / 58 | 2 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| topology-service | 3 / 5 | 58 / 59 | 0 | 0 | 50 / 100 | 128 / 256 | 2 / 6 |
| recordings-service | 1 / 1 | 54 / 54 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| qa-reports-mongo | 4 / 4 | 176 / 176 | 0 | 0 | 50 / 100 | 229 / 317 | 1 / 3 |
| keycloak | 18 / 18 | 517 / 517 | 0 | 0 | 50 / 100 | 673 / 931 | 1 / 3 |
| policy-audit-service | 1 / 1 | 35 / 35 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| signaling | 1 / 1 | 40 / 40 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| analytics-service | 3 / 4 | 52 / 52 | 0 | 0 | 50 / 100 | 128 / 256 | 2 / 6 |
| mongodb | 124 / 124 | 845 / 845 | 0 | 0 | 186 / 372 | 1099 / 1521 | 1 / 3 |
| qa-smoke-jwks | 1 / 1 | 18 / 18 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| alerts-service | 1 / 1 | 63 / 63 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| mediamtx | 1 / 1 | 5 / 5 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| qa-core-nats-reports | 1 / 1 | 4 / 4 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |
| topology-health-redis | 13 / 13 | 4 / 4 | 0 | 0 | 50 / 100 | 128 / 256 | 1 / 3 |

## Required Capacity Charts

### Response Time Percentiles Over Time

| Time | p50 ms | p95 ms | p99 ms | SLO ms |
| --- | ---: | ---: | ---: | ---: |
| n/a | n/a | n/a | n/a | 2000 |

### Throughput vs Concurrent Users

| Time | VUs | RPS |
| --- | ---: | ---: |
| n/a | n/a | n/a |

### Error Rate Timeline

| Time | 5xx | Timeouts | Failed | Error % |
| --- | ---: | ---: | ---: | ---: |
| n/a | n/a | n/a | n/a | n/a |

### Resource Utilization Heatmap

| Workload | CPU band | Memory band | CPU p95 m | Memory p95 Mi |
| --- | --- | --- | ---: | ---: |
| device-identity-service | green | green | 1 | 27 |
| reports-service | green | green | 81 | 88 |
| api-gateway-alerts | green | green | 19 | 56 |
| integration-dispatcher | green | green | 2 | 34 |
| legal-service | green | green | 1 | 37 |
| api-gateway-core | green | green | 32 | 66 |
| vernemq | green | green | 2 | 91 |
| live-transcoder | green | green | 1 | 19 |
| turn | green | green | 1 | 15 |
| watchlist-service | green | green | 1 | 52 |
| runtime-config-controller | green | green | 6 | 66 |
| clamav | green | green | 1 | 1033 |
| forensics-service | green | green | 1 | 26 |
| mqtt-bridge | green | green | 3 | 38 |
| operations-ledger-service | green | green | 4 | 46 |
| lpr-service | green | green | 2 | 41 |
| web | green | green | 184 | 144 |
| api-gateway | green | green | 5 | 58 |
| topology-service | green | green | 3 | 58 |
| recordings-service | green | green | 1 | 54 |
| qa-reports-mongo | green | green | 4 | 176 |
| keycloak | green | green | 18 | 517 |
| policy-audit-service | green | green | 1 | 35 |
| signaling | green | green | 1 | 40 |
| analytics-service | green | green | 3 | 52 |
| mongodb | green | green | 124 | 845 |
| qa-smoke-jwks | green | green | 1 | 18 |
| alerts-service | green | green | 1 | 63 |
| mediamtx | green | green | 1 | 5 |
| qa-core-nats-reports | green | green | 1 | 4 |
| topology-health-redis | green | green | 13 | 4 |

### Transaction Success Waterfall By Endpoint

| Endpoint | Total | Failed | Success % |
| --- | ---: | ---: | ---: |
| n/a | n/a | n/a | n/a |

## Safety

- Secret values printed: false
- Tokens, cookies, storage states committed: false
- Raw payloads printed: false
