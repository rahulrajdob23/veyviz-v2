# Post-12Z hpa-stress-100 Load Report

Decision: **HOLD_FOR_FIXES**

Generated: 2026-06-14T15:19:05.084Z

## Evidence

- Missing evidence: none
- Requests: 86291
- Latency p50/p95/p99: 158.659817 / 2015.6914969999998 / 6847.216219900014 ms
- 5xx count: 0
- Timeout count: 214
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
| 2026-06-14T14:33:00.000Z | 60.596854 | 745.228716 | 1092.318857 | 2000 |
| 2026-06-14T14:34:00.000Z | 94.971325 | 2119.335557 | 3728.379836 | 2000 |
| 2026-06-14T14:35:00.000Z | 84.764049 | 1379.799251 | 8738.307287 | 2000 |
| 2026-06-14T14:36:00.000Z | 107.577806 | 2102.075724 | 4769.287369 | 2000 |
| 2026-06-14T14:37:00.000Z | 150.1027 | 2374.041723 | 7098.143276 | 2000 |
| 2026-06-14T14:38:00.000Z | 211.304742 | 3940.545603 | 18613.168874 | 2000 |
| 2026-06-14T14:39:00.000Z | 199.072557 | 2419.96207 | 11570.734861 | 2000 |
| 2026-06-14T14:40:00.000Z | 154.338511 | 2060.243692 | 3773.391294 | 2000 |
| 2026-06-14T14:41:00.000Z | 125.596137 | 3780.862177 | 30006.709776 | 2000 |
| 2026-06-14T14:42:00.000Z | 136.076538 | 5808.438324 | 29997.833085 | 2000 |
| 2026-06-14T14:43:00.000Z | 174.685406 | 1639.251076 | 2865.181933 | 2000 |
| 2026-06-14T14:44:00.000Z | 181.995837 | 1620.526761 | 3049.288388 | 2000 |
| 2026-06-14T14:45:00.000Z | 195.840804 | 1681.024585 | 12650.343097 | 2000 |
| 2026-06-14T14:46:00.000Z | 197.820171 | 1677.466144 | 3157.531955 | 2000 |
| 2026-06-14T14:47:00.000Z | 187.525582 | 2141.28659 | 6750.402953 | 2000 |
| 2026-06-14T14:48:00.000Z | 182.804372 | 1332.074987 | 3015.733894 | 2000 |
| 2026-06-14T14:49:00.000Z | 162.141105 | 2015.138494 | 29997.810439 | 2000 |
| 2026-06-14T14:50:00.000Z | 153.752097 | 2324.644221 | 11277.765875 | 2000 |
| 2026-06-14T14:51:00.000Z | 187.982882 | 1675.090524 | 3028.689463 | 2000 |
| 2026-06-14T14:52:00.000Z | 157.796812 | 1578.10779 | 4213.527921 | 2000 |
| 2026-06-14T14:53:00.000Z | 179.872809 | 1823.234325 | 6886.740769 | 2000 |
| 2026-06-14T14:54:00.000Z | 131.847494 | 1871.339096 | 5009.171636 | 2000 |
| 2026-06-14T14:55:00.000Z | 100.014339 | 2239.155 | 8131.508902 | 2000 |
| 2026-06-14T14:56:00.000Z | 89.530889 | 1659.81363 | 2150.605139 | 2000 |

### Throughput vs Concurrent Users

| Time | VUs | RPS |
| --- | ---: | ---: |
| 2026-06-14T14:33:00.000Z | 5 | 1.017 |
| 2026-06-14T14:34:00.000Z | 25 | 12.967 |
| 2026-06-14T14:35:00.000Z | 45 | 29.283 |
| 2026-06-14T14:36:00.000Z | 65 | 44.917 |
| 2026-06-14T14:37:00.000Z | 85 | 53.2 |
| 2026-06-14T14:38:00.000Z | 100 | 55.917 |
| 2026-06-14T14:39:00.000Z | 100 | 70.467 |
| 2026-06-14T14:40:00.000Z | 100 | 64.867 |
| 2026-06-14T14:41:00.000Z | 100 | 50.45 |
| 2026-06-14T14:42:00.000Z | 100 | 54.233 |
| 2026-06-14T14:43:00.000Z | 100 | 89.367 |
| 2026-06-14T14:44:00.000Z | 100 | 88.283 |
| 2026-06-14T14:45:00.000Z | 100 | 77.717 |
| 2026-06-14T14:46:00.000Z | 100 | 86.6 |
| 2026-06-14T14:47:00.000Z | 100 | 78.267 |
| 2026-06-14T14:48:00.000Z | 100 | 88.417 |
| 2026-06-14T14:49:00.000Z | 100 | 56.083 |
| 2026-06-14T14:50:00.000Z | 100 | 78.1 |
| 2026-06-14T14:51:00.000Z | 100 | 86.717 |
| 2026-06-14T14:52:00.000Z | 100 | 88.417 |
| 2026-06-14T14:53:00.000Z | 100 | 80.683 |
| 2026-06-14T14:54:00.000Z | 92 | 62.033 |
| 2026-06-14T14:55:00.000Z | 58 | 31.75 |
| 2026-06-14T14:56:00.000Z | 24 | 8.433 |

### Error Rate Timeline

| Time | 5xx | Timeouts | Failed | Error % |
| --- | ---: | ---: | ---: | ---: |
| 2026-06-14T14:33:00.000Z | 0 | 0 | 35 | 57.377 |
| 2026-06-14T14:34:00.000Z | 0 | 0 | 484 | 62.211 |
| 2026-06-14T14:35:00.000Z | 0 | 0 | 1082 | 61.582 |
| 2026-06-14T14:36:00.000Z | 0 | 0 | 1702 | 63.154 |
| 2026-06-14T14:37:00.000Z | 0 | 0 | 2023 | 63.377 |
| 2026-06-14T14:38:00.000Z | 0 | 0 | 2139 | 63.756 |
| 2026-06-14T14:39:00.000Z | 0 | 0 | 2758 | 65.232 |
| 2026-06-14T14:40:00.000Z | 0 | 0 | 2518 | 64.697 |
| 2026-06-14T14:41:00.000Z | 0 | 0 | 1919 | 63.396 |
| 2026-06-14T14:42:00.000Z | 0 | 0 | 2055 | 63.153 |
| 2026-06-14T14:43:00.000Z | 0 | 0 | 3468 | 64.677 |
| 2026-06-14T14:44:00.000Z | 0 | 0 | 3391 | 64.017 |
| 2026-06-14T14:45:00.000Z | 0 | 0 | 2960 | 63.478 |
| 2026-06-14T14:46:00.000Z | 0 | 0 | 3349 | 64.453 |
| 2026-06-14T14:47:00.000Z | 0 | 0 | 3051 | 64.97 |
| 2026-06-14T14:48:00.000Z | 0 | 0 | 3417 | 64.411 |
| 2026-06-14T14:49:00.000Z | 0 | 0 | 2076 | 61.694 |
| 2026-06-14T14:50:00.000Z | 0 | 0 | 3098 | 66.112 |
| 2026-06-14T14:51:00.000Z | 0 | 0 | 3381 | 64.982 |
| 2026-06-14T14:52:00.000Z | 0 | 0 | 3471 | 65.429 |
| 2026-06-14T14:53:00.000Z | 0 | 0 | 3055 | 63.107 |
| 2026-06-14T14:54:00.000Z | 0 | 0 | 2397 | 64.401 |
| 2026-06-14T14:55:00.000Z | 0 | 0 | 1202 | 63.097 |
| 2026-06-14T14:56:00.000Z | 0 | 0 | 303 | 59.881 |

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
| https://app.veyviz.com/keycloak/realms/qa-tenant-a/protocol/openid-connect/auth?client_id=hub-web&scope=openid%20profile%20email&response_type=code&redirect_uri=https%3A%2F%2Fapp.veyviz.com%2Fapi%2Fauth%2Fcallback%2Fkeycloak&tenant=qa-tenant-a&state=d6ekIf3KvxwIeX2QRT6Z7Gf9bOwgX7BuBQPw14eCDIU&code_challenge=1bMZkSdVyGesU8TWnG6Rm8YTprtyJwNyNPxhlFk8BGw&code_challenge_method=S256&nonce=iA2q_bX8TnMWho_6FqB5q_TGY6ERRZ9csi_mCABh4WI | 1 | 0 | 100 |
| https://app.veyviz.com/keycloak/realms/qa-tenant-a/login-actions/authenticate?session_code=cR9kTwz8bFTwJUSxoNG6iNJRk1Jy5O9YJNr1PQX2k68&amp;execution=7e39a951-546b-46eb-8eb9-dc92ffd6744b&amp;client_id=hub-web&amp;tab_id=F7pDGoCy_JY | 1 | 0 | 100 |
| https://app.veyviz.com/api/auth/callback/keycloak?state=d6ekIf3KvxwIeX2QRT6Z7Gf9bOwgX7BuBQPw14eCDIU&session_state=229ca087-4662-4d34-b5f9-93b5ad106ca3&iss=https%3A%2F%2Fapp.veyviz.com%2Fkeycloak%2Frealms%2Fqa-tenant-a&code=8ba418f2-3a05-4871-a9c8-95fcf9d94c07.229ca087-4662-4d34-b5f9-93b5ad106ca3.958d4db5-c4cd-4b75-815a-e4b6b303c2ca | 1 | 0 | 100 |
| https://app.veyviz.com/en | 2991 | 0 | 100 |
| https://app.veyviz.com/api/analytics/directory | 2106 | 0 | 100 |
| https://app.veyviz.com/web-api/analytics/directory | 1 | 0 | 100 |
| https://app.veyviz.com/web-api/live/cameras | 2814 | 0 | 100 |
| https://app.veyviz.com/web-api/cameras?limit=1 | 2871 | 0 | 100 |
| https://app.veyviz.com/web-api/alerts/stats | 5655 | 0 | 100 |
| https://app.veyviz.com/en/alerts | 3003 | 0 | 100 |
| https://app.veyviz.com/_next/static/chunks/4210-7a06bb188a6516ff.js | 4933 | 0 | 100 |
| https://app.veyviz.com/web-api/dashboard/history | 5666 | 0 | 100 |
| https://app.veyviz.com/_next/static/chunks/59ddffb7-86a7c18115d512e8.js | 4813 | 0 | 100 |
| https://app.veyviz.com/web-api/alerts?limit=1 | 5696 | 0 | 100 |
| https://app.veyviz.com/web-api/dashboard/snapshot | 5542 | 0 | 100 |
| https://app.veyviz.com/api/analytics/leaderboards | 2013 | 0 | 100 |
| https://app.veyviz.com/_next/static/css/88ad49a8f25814cc.css | 4855 | 0 | 100 |
| https://app.veyviz.com/web-api/zones | 2830 | 0 | 100 |
| https://app.veyviz.com/web-api/live/credentials | 2899 | 0 | 100 |
| https://app.veyviz.com/api/analytics/trends?range=day | 2096 | 0 | 100 |
| https://app.veyviz.com/api/analytics/infrastructure | 1964 | 0 | 100 |
| https://app.veyviz.com/en/inventory | 2157 | 0 | 100 |
| https://app.veyviz.com/api/analytics/global-kpis | 2126 | 0 | 100 |
| https://app.veyviz.com/web-api/recordings?page=1&limit=1 | 5731 | 0 | 100 |
| https://app.veyviz.com/api/analytics/kpis | 2059 | 0 | 100 |
| https://app.veyviz.com/en/live | 2201 | 0 | 100 |
| https://app.veyviz.com/en/recordings | 2117 | 0 | 100 |
| https://app.veyviz.com/en/analytics | 2134 | 0 | 100 |
| https://app.veyviz.com/web-api/sites | 2989 | 0 | 100 |
| https://app.veyviz.com/api/analytics/hot-cold-zones | 2022 | 0 | 100 |

## Safety

- Secret values printed: false
- Tokens, cookies, storage states committed: false
- Raw payloads printed: false
