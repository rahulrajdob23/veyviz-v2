# Post-12Z hpa-spike-250 Load Report

Decision: **HOLD_FOR_FIXES**

Generated: 2026-06-14T15:19:08.008Z

## Evidence

- Missing evidence: none
- Requests: 63472
- Latency p50/p95/p99: 329.925112 / 5527.639826699992 / 11940.680447790004 ms
- 5xx count: 0
- Timeout count: 312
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
| 2026-06-14T14:57:00.000Z | 92.970101 | 1679.941111 | 2138.207546 | 2000 |
| 2026-06-14T14:58:00.000Z | 79.612683 | 2402.81132 | 8291.726372 | 2000 |
| 2026-06-14T14:59:00.000Z | 85.917022 | 1777.025467 | 4068.245611 | 2000 |
| 2026-06-14T15:00:00.000Z | 77.998021 | 1938.948688 | 6800.830364 | 2000 |
| 2026-06-14T15:01:00.000Z | 74.764185 | 2090.127301 | 5176.519828 | 2000 |
| 2026-06-14T15:02:00.000Z | 251.430548 | 2259.832011 | 29998.178567 | 2000 |
| 2026-06-14T15:03:00.000Z | 589.270483 | 16450.335881 | 29998.598838 | 2000 |
| 2026-06-14T15:04:00.000Z | 677.778597 | 7132.078605 | 29997.961726 | 2000 |
| 2026-06-14T15:05:00.000Z | 711.588113 | 6517.138865 | 9360.632613 | 2000 |
| 2026-06-14T15:06:00.000Z | 701.02647 | 6606.845874 | 9044.605361 | 2000 |
| 2026-06-14T15:07:00.000Z | 777.691748 | 6794.287658 | 9280.417841 | 2000 |
| 2026-06-14T15:08:00.000Z | 686.253555 | 5852.378202 | 7970.306609 | 2000 |
| 2026-06-14T15:09:00.000Z | 486.541633 | 3778.765685 | 6220.37239 | 2000 |
| 2026-06-14T15:10:00.000Z | 204.706511 | 2018.182495 | 3657.568005 | 2000 |
| 2026-06-14T15:11:00.000Z | 78.882649 | 1858.311578 | 4474.466782 | 2000 |
| 2026-06-14T15:12:00.000Z | 89.973364 | 2118.660443 | 4528.830611 | 2000 |
| 2026-06-14T15:13:00.000Z | 1079.20897 | 2126.75103 | 2126.75103 | 2000 |

### Throughput vs Concurrent Users

| Time | VUs | RPS |
| --- | ---: | ---: |
| 2026-06-14T14:57:00.000Z | 50 | 35.833 |
| 2026-06-14T14:58:00.000Z | 50 | 40.467 |
| 2026-06-14T14:59:00.000Z | 50 | 41.083 |
| 2026-06-14T15:00:00.000Z | 50 | 44.433 |
| 2026-06-14T15:01:00.000Z | 50 | 39.467 |
| 2026-06-14T15:02:00.000Z | 232 | 69.333 |
| 2026-06-14T15:03:00.000Z | 250 | 75.283 |
| 2026-06-14T15:04:00.000Z | 250 | 99.583 |
| 2026-06-14T15:05:00.000Z | 250 | 98.7 |
| 2026-06-14T15:06:00.000Z | 250 | 100 |
| 2026-06-14T15:07:00.000Z | 250 | 97.533 |
| 2026-06-14T15:08:00.000Z | 250 | 99.3 |
| 2026-06-14T15:09:00.000Z | 193 | 93.217 |
| 2026-06-14T15:10:00.000Z | 123 | 71.633 |
| 2026-06-14T15:11:00.000Z | 58 | 38.9 |
| 2026-06-14T15:12:00.000Z | 28 | 13.017 |
| 2026-06-14T15:13:00.000Z | 3 | 0.083 |

### Error Rate Timeline

| Time | 5xx | Timeouts | Failed | Error % |
| --- | ---: | ---: | ---: | ---: |
| 2026-06-14T14:57:00.000Z | 0 | 0 | 1328 | 61.767 |
| 2026-06-14T14:58:00.000Z | 0 | 0 | 1498 | 61.697 |
| 2026-06-14T14:59:00.000Z | 0 | 0 | 1555 | 63.083 |
| 2026-06-14T15:00:00.000Z | 0 | 0 | 1665 | 62.453 |
| 2026-06-14T15:01:00.000Z | 0 | 0 | 1514 | 63.936 |
| 2026-06-14T15:02:00.000Z | 0 | 0 | 2656 | 63.846 |
| 2026-06-14T15:03:00.000Z | 0 | 0 | 2941 | 65.11 |
| 2026-06-14T15:04:00.000Z | 0 | 0 | 4001 | 66.962 |
| 2026-06-14T15:05:00.000Z | 0 | 0 | 3927 | 66.312 |
| 2026-06-14T15:06:00.000Z | 0 | 0 | 3984 | 66.4 |
| 2026-06-14T15:07:00.000Z | 0 | 0 | 3806 | 65.038 |
| 2026-06-14T15:08:00.000Z | 0 | 0 | 3905 | 65.542 |
| 2026-06-14T15:09:00.000Z | 0 | 0 | 3601 | 64.384 |
| 2026-06-14T15:10:00.000Z | 0 | 0 | 2719 | 63.262 |
| 2026-06-14T15:11:00.000Z | 0 | 0 | 1521 | 65.167 |
| 2026-06-14T15:12:00.000Z | 0 | 0 | 501 | 64.149 |
| 2026-06-14T15:13:00.000Z | 0 | 0 | 5 | 100 |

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
| https://app.veyviz.com/api/auth/session | 2 | 0 | 100 |
| https://app.veyviz.com/api/auth/csrf | 1 | 0 | 100 |
| https://app.veyviz.com/api/auth/signin/keycloak?tenant=qa-tenant-a | 1 | 0 | 100 |
| https://app.veyviz.com/keycloak/realms/qa-tenant-a/protocol/openid-connect/auth?client_id=hub-web&scope=openid%20profile%20email&response_type=code&redirect_uri=https%3A%2F%2Fapp.veyviz.com%2Fapi%2Fauth%2Fcallback%2Fkeycloak&tenant=qa-tenant-a&state=NoBrBkPqeDym6_eEbX0BxrITyH-jv9t6BCgBM6QM4-4&code_challenge=czHhGhaswYSgjL7PqpQghP2j9xOmAVsY0QYkuE-2rEk&code_challenge_method=S256&nonce=r0PPdPTHG_3V9-a2bU10uuqP-PTYPR-HEYysPp3gm5E | 1 | 0 | 100 |
| https://app.veyviz.com/keycloak/realms/qa-tenant-a/login-actions/authenticate?session_code=01J2v2SUUyznuGMhKqoWIg2zdX2bS6F4bCDsRpo_OO0&amp;execution=7e39a951-546b-46eb-8eb9-dc92ffd6744b&amp;client_id=hub-web&amp;tab_id=spgVR-id1nI | 1 | 0 | 100 |
| https://app.veyviz.com/api/auth/callback/keycloak?state=NoBrBkPqeDym6_eEbX0BxrITyH-jv9t6BCgBM6QM4-4&session_state=fe853d07-2b88-4b33-8cb2-2ed65b4fefb0&iss=https%3A%2F%2Fapp.veyviz.com%2Fkeycloak%2Frealms%2Fqa-tenant-a&code=f8e249af-851e-4f62-94a8-3041a7792c67.fe853d07-2b88-4b33-8cb2-2ed65b4fefb0.958d4db5-c4cd-4b75-815a-e4b6b303c2ca | 1 | 0 | 100 |
| https://app.veyviz.com/en | 2145 | 0 | 100 |
| https://app.veyviz.com/api/analytics/directory | 1476 | 0 | 100 |
| https://app.veyviz.com/web-api/analytics/directory | 1 | 0 | 100 |
| https://app.veyviz.com/web-api/live/cameras | 2115 | 0 | 100 |
| https://app.veyviz.com/api/analytics/hot-cold-zones | 1539 | 0 | 100 |
| https://app.veyviz.com/web-api/dashboard/history | 4225 | 0 | 100 |
| https://app.veyviz.com/api/analytics/leaderboards | 1536 | 0 | 100 |
| https://app.veyviz.com/api/analytics/trends?range=day | 1545 | 0 | 100 |
| https://app.veyviz.com/web-api/live/credentials | 2180 | 0 | 100 |
| https://app.veyviz.com/web-api/alerts?limit=1 | 4149 | 0 | 100 |
| https://app.veyviz.com/api/analytics/global-kpis | 1504 | 0 | 100 |
| https://app.veyviz.com/en/analytics | 1597 | 0 | 100 |
| https://app.veyviz.com/api/analytics/infrastructure | 1464 | 0 | 100 |
| https://app.veyviz.com/_next/static/css/88ad49a8f25814cc.css | 3487 | 0 | 100 |
| https://app.veyviz.com/web-api/alerts/stats | 4274 | 0 | 100 |
| https://app.veyviz.com/en/live | 1591 | 0 | 100 |
| https://app.veyviz.com/en/inventory | 1535 | 0 | 100 |
| https://app.veyviz.com/_next/static/chunks/59ddffb7-86a7c18115d512e8.js | 3595 | 0 | 100 |
| https://app.veyviz.com/en/alerts | 2085 | 0 | 100 |
| https://app.veyviz.com/web-api/recordings?page=1&limit=1 | 4266 | 0 | 100 |
| https://app.veyviz.com/web-api/dashboard/snapshot | 4209 | 0 | 100 |
| https://app.veyviz.com/web-api/sites | 2048 | 0 | 100 |
| https://app.veyviz.com/web-api/zones | 2188 | 0 | 100 |
| https://app.veyviz.com/web-api/cameras?limit=1 | 2092 | 0 | 100 |
| https://app.veyviz.com/_next/static/chunks/4210-7a06bb188a6516ff.js | 3469 | 0 | 100 |
| https://app.veyviz.com/en/recordings | 1613 | 0 | 100 |
| https://app.veyviz.com/api/analytics/kpis | 1537 | 0 | 100 |

## Safety

- Secret values printed: false
- Tokens, cookies, storage states committed: false
- Raw payloads printed: false
