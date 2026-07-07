# Post-12Z hpa-steady-40m Load Report

Decision: **HOLD_FOR_FIXES**

Generated: 2026-06-14T15:19:00.115Z

## Evidence

- Missing evidence: none
- Requests: 82829
- Latency p50/p95/p99: 120.462063 / 2366.051901199983 / 10479.11318464 ms
- 5xx count: 0
- Timeout count: 292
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
| 2026-06-14T13:43:00.000Z | 200.303694 | 1608.864003 | 2128.800567 | 2000 |
| 2026-06-14T13:44:00.000Z | 121.87686 | 3109.520164 | 16813.943805 | 2000 |
| 2026-06-14T13:45:00.000Z | 152.903538 | 3980.43116 | 28219.222762 | 2000 |
| 2026-06-14T13:46:00.000Z | 132.321709 | 2208.685952 | 4138.087897 | 2000 |
| 2026-06-14T13:47:00.000Z | 113.077298 | 1920.458759 | 5033.708962 | 2000 |
| 2026-06-14T13:48:00.000Z | 173.560112 | 2344.255859 | 4163.954479 | 2000 |
| 2026-06-14T13:49:00.000Z | 123.235276 | 2118.925575 | 3561.864919 | 2000 |
| 2026-06-14T13:50:00.000Z | 177.328234 | 3290.689384 | 5645.542648 | 2000 |
| 2026-06-14T13:51:00.000Z | 111.204996 | 2564.663284 | 6204.534274 | 2000 |
| 2026-06-14T13:52:00.000Z | 114.620478 | 3931.103977 | 29998.021943 | 2000 |
| 2026-06-14T13:53:00.000Z | 114.249076 | 3118.213868 | 18201.914575 | 2000 |
| 2026-06-14T13:54:00.000Z | 104.236217 | 1591.255088 | 3144.71931 | 2000 |
| 2026-06-14T13:55:00.000Z | 105.672002 | 2402.656645 | 5086.818227 | 2000 |
| 2026-06-14T13:56:00.000Z | 115.236264 | 2936.845847 | 11883.131071 | 2000 |
| 2026-06-14T13:57:00.000Z | 127.426281 | 1850.2878 | 29996.998754 | 2000 |
| 2026-06-14T13:58:00.000Z | 111.090086 | 2136.831887 | 15465.634776 | 2000 |
| 2026-06-14T13:59:00.000Z | 112.789122 | 3415.472961 | 7077.79542 | 2000 |
| 2026-06-14T14:00:00.000Z | 123.514491 | 2140.01969 | 11235.67743 | 2000 |
| 2026-06-14T14:01:00.000Z | 142.151652 | 2049.52147 | 11473.717246 | 2000 |
| 2026-06-14T14:02:00.000Z | 108.678424 | 2063.177393 | 7210.814366 | 2000 |
| 2026-06-14T14:03:00.000Z | 111.437061 | 3516.864768 | 5399.102587 | 2000 |
| 2026-06-14T14:04:00.000Z | 115.096473 | 2066.586563 | 16966.628252 | 2000 |
| 2026-06-14T14:05:00.000Z | 114.365911 | 2023.295276 | 3173.778151 | 2000 |
| 2026-06-14T14:06:00.000Z | 121.685641 | 2110.008102 | 5724.089792 | 2000 |
| 2026-06-14T14:07:00.000Z | 108.056466 | 1631.798828 | 2115.265785 | 2000 |
| 2026-06-14T14:08:00.000Z | 95.613116 | 2551.70704 | 29998.420362 | 2000 |
| 2026-06-14T14:09:00.000Z | 109.515688 | 5063.107833 | 29998.675911 | 2000 |
| 2026-06-14T14:10:00.000Z | 121.267381 | 2049.038737 | 25300.581376 | 2000 |
| 2026-06-14T14:11:00.000Z | 98.494539 | 1694.012393 | 2847.149527 | 2000 |
| 2026-06-14T14:12:00.000Z | 185.013007 | 2138.039901 | 5023.255203 | 2000 |
| 2026-06-14T14:13:00.000Z | 317.835648 | 3564.34978 | 7235.059726 | 2000 |
| 2026-06-14T14:14:00.000Z | 134.4304 | 2468.753308 | 14663.680201 | 2000 |
| 2026-06-14T14:15:00.000Z | 106.820821 | 2777.5285 | 10885.468497 | 2000 |
| 2026-06-14T14:16:00.000Z | 120.518822 | 2140.125201 | 19100.085842 | 2000 |
| 2026-06-14T14:17:00.000Z | 119.49304 | 3221.998847 | 6216.372869 | 2000 |
| 2026-06-14T14:18:00.000Z | 103.487597 | 3517.666302 | 29998.570072 | 2000 |
| 2026-06-14T14:19:00.000Z | 117.78624 | 3154.475544 | 16649.262288 | 2000 |
| 2026-06-14T14:20:00.000Z | 115.278096 | 3894.038611 | 29998.149698 | 2000 |
| 2026-06-14T14:21:00.000Z | 95.914934 | 3735.153582 | 29998.604115 | 2000 |
| 2026-06-14T14:22:00.000Z | 102.257706 | 6055.347529 | 25713.353945 | 2000 |
| 2026-06-14T14:23:00.000Z | 90.773993 | 2105.844418 | 29997.737964 | 2000 |

### Throughput vs Concurrent Users

| Time | VUs | RPS |
| --- | ---: | ---: |
| 2026-06-14T13:43:00.000Z | 50 | 4.433 |
| 2026-06-14T13:44:00.000Z | 50 | 28.067 |
| 2026-06-14T13:45:00.000Z | 50 | 30.633 |
| 2026-06-14T13:46:00.000Z | 50 | 41.1 |
| 2026-06-14T13:47:00.000Z | 50 | 41.65 |
| 2026-06-14T13:48:00.000Z | 50 | 39.367 |
| 2026-06-14T13:49:00.000Z | 50 | 40.317 |
| 2026-06-14T13:50:00.000Z | 50 | 36.267 |
| 2026-06-14T13:51:00.000Z | 50 | 28.683 |
| 2026-06-14T13:52:00.000Z | 50 | 33.183 |
| 2026-06-14T13:53:00.000Z | 50 | 32 |
| 2026-06-14T13:54:00.000Z | 50 | 45.833 |
| 2026-06-14T13:55:00.000Z | 50 | 36.733 |
| 2026-06-14T13:56:00.000Z | 50 | 34.317 |
| 2026-06-14T13:57:00.000Z | 50 | 30.633 |
| 2026-06-14T13:58:00.000Z | 50 | 34.95 |
| 2026-06-14T13:59:00.000Z | 50 | 36.117 |
| 2026-06-14T14:00:00.000Z | 50 | 32.217 |
| 2026-06-14T14:01:00.000Z | 50 | 40.667 |
| 2026-06-14T14:02:00.000Z | 50 | 39.917 |
| 2026-06-14T14:03:00.000Z | 50 | 32.3 |
| 2026-06-14T14:04:00.000Z | 50 | 39.4 |
| 2026-06-14T14:05:00.000Z | 50 | 41.567 |
| 2026-06-14T14:06:00.000Z | 50 | 40.133 |
| 2026-06-14T14:07:00.000Z | 50 | 46.667 |
| 2026-06-14T14:08:00.000Z | 50 | 24.65 |
| 2026-06-14T14:09:00.000Z | 50 | 20.933 |
| 2026-06-14T14:10:00.000Z | 50 | 36.1 |
| 2026-06-14T14:11:00.000Z | 50 | 44.217 |
| 2026-06-14T14:12:00.000Z | 50 | 37.5 |
| 2026-06-14T14:13:00.000Z | 50 | 33.95 |
| 2026-06-14T14:14:00.000Z | 50 | 35.3 |
| 2026-06-14T14:15:00.000Z | 50 | 32.333 |
| 2026-06-14T14:16:00.000Z | 50 | 30.833 |
| 2026-06-14T14:17:00.000Z | 50 | 32.633 |
| 2026-06-14T14:18:00.000Z | 50 | 32.75 |
| 2026-06-14T14:19:00.000Z | 50 | 31.717 |
| 2026-06-14T14:20:00.000Z | 50 | 23.15 |
| 2026-06-14T14:21:00.000Z | 50 | 23.033 |
| 2026-06-14T14:22:00.000Z | 50 | 26.983 |
| 2026-06-14T14:23:00.000Z | 50 | 27.25 |

### Error Rate Timeline

| Time | 5xx | Timeouts | Failed | Error % |
| --- | ---: | ---: | ---: | ---: |
| 2026-06-14T13:43:00.000Z | 0 | 0 | 145 | 54.511 |
| 2026-06-14T13:44:00.000Z | 0 | 0 | 1012 | 60.095 |
| 2026-06-14T13:45:00.000Z | 0 | 0 | 1192 | 64.853 |
| 2026-06-14T13:46:00.000Z | 0 | 0 | 1532 | 62.125 |
| 2026-06-14T13:47:00.000Z | 0 | 0 | 1565 | 62.625 |
| 2026-06-14T13:48:00.000Z | 0 | 0 | 1528 | 64.691 |
| 2026-06-14T13:49:00.000Z | 0 | 0 | 1526 | 63.084 |
| 2026-06-14T13:50:00.000Z | 0 | 0 | 1406 | 64.614 |
| 2026-06-14T13:51:00.000Z | 0 | 0 | 1071 | 62.231 |
| 2026-06-14T13:52:00.000Z | 0 | 0 | 1266 | 63.586 |
| 2026-06-14T13:53:00.000Z | 0 | 0 | 1204 | 62.708 |
| 2026-06-14T13:54:00.000Z | 0 | 0 | 1738 | 63.2 |
| 2026-06-14T13:55:00.000Z | 0 | 0 | 1357 | 61.57 |
| 2026-06-14T13:56:00.000Z | 0 | 0 | 1325 | 64.352 |
| 2026-06-14T13:57:00.000Z | 0 | 0 | 1196 | 65.071 |
| 2026-06-14T13:58:00.000Z | 0 | 0 | 1339 | 63.853 |
| 2026-06-14T13:59:00.000Z | 0 | 0 | 1352 | 62.39 |
| 2026-06-14T14:00:00.000Z | 0 | 0 | 1231 | 63.683 |
| 2026-06-14T14:01:00.000Z | 0 | 0 | 1528 | 62.623 |
| 2026-06-14T14:02:00.000Z | 0 | 0 | 1502 | 62.714 |
| 2026-06-14T14:03:00.000Z | 0 | 0 | 1205 | 62.178 |
| 2026-06-14T14:04:00.000Z | 0 | 0 | 1452 | 61.421 |
| 2026-06-14T14:05:00.000Z | 0 | 0 | 1568 | 62.871 |
| 2026-06-14T14:06:00.000Z | 0 | 0 | 1528 | 63.455 |
| 2026-06-14T14:07:00.000Z | 0 | 0 | 1773 | 63.321 |
| 2026-06-14T14:08:00.000Z | 0 | 0 | 933 | 63.083 |
| 2026-06-14T14:09:00.000Z | 0 | 0 | 835 | 66.481 |
| 2026-06-14T14:10:00.000Z | 0 | 0 | 1408 | 65.005 |
| 2026-06-14T14:11:00.000Z | 0 | 0 | 1732 | 65.285 |
| 2026-06-14T14:12:00.000Z | 0 | 0 | 1418 | 63.022 |
| 2026-06-14T14:13:00.000Z | 0 | 0 | 1312 | 64.408 |
| 2026-06-14T14:14:00.000Z | 0 | 0 | 1350 | 63.739 |
| 2026-06-14T14:15:00.000Z | 0 | 0 | 1228 | 63.299 |
| 2026-06-14T14:16:00.000Z | 0 | 0 | 1178 | 63.676 |
| 2026-06-14T14:17:00.000Z | 0 | 0 | 1253 | 63.994 |
| 2026-06-14T14:18:00.000Z | 0 | 0 | 1282 | 65.242 |
| 2026-06-14T14:19:00.000Z | 0 | 0 | 1207 | 63.426 |
| 2026-06-14T14:20:00.000Z | 0 | 0 | 853 | 61.411 |
| 2026-06-14T14:21:00.000Z | 0 | 0 | 890 | 64.399 |
| 2026-06-14T14:22:00.000Z | 0 | 0 | 1034 | 63.867 |
| 2026-06-14T14:23:00.000Z | 0 | 0 | 1036 | 63.364 |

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
| https://app.veyviz.com/keycloak/realms/qa-tenant-a/protocol/openid-connect/auth?client_id=hub-web&scope=openid%20profile%20email&response_type=code&redirect_uri=https%3A%2F%2Fapp.veyviz.com%2Fapi%2Fauth%2Fcallback%2Fkeycloak&tenant=qa-tenant-a&state=xzjruOKGW3MGezDKTUNcGOBbe0M2a4nqITKOJ-55QPE&code_challenge=xWoirDaSvBvAUZokWwhx1aVS-OHFtGzclB0I_IdJknA&code_challenge_method=S256&nonce=xGM125cQs0vuzVL2y14GEXlPNsvqo6kgapaeALY_6W8 | 1 | 0 | 100 |
| https://app.veyviz.com/keycloak/realms/qa-tenant-a/login-actions/authenticate?session_code=5SNv-kgNbVC0NkuEVS47U1hd9oDHTZRBTHdGtzSEzw4&amp;execution=7e39a951-546b-46eb-8eb9-dc92ffd6744b&amp;client_id=hub-web&amp;tab_id=PKsxqGMtUiE | 1 | 0 | 100 |
| https://app.veyviz.com/api/auth/callback/keycloak?state=xzjruOKGW3MGezDKTUNcGOBbe0M2a4nqITKOJ-55QPE&session_state=0a66bab0-8eb6-4791-a7f4-de6d3ee5b478&iss=https%3A%2F%2Fapp.veyviz.com%2Fkeycloak%2Frealms%2Fqa-tenant-a&code=32a27ae7-ddd3-419f-bb5f-f4325408c9e9.0a66bab0-8eb6-4791-a7f4-de6d3ee5b478.958d4db5-c4cd-4b75-815a-e4b6b303c2ca | 1 | 0 | 100 |
| https://app.veyviz.com/en | 2787 | 0 | 100 |
| https://app.veyviz.com/api/analytics/directory | 2010 | 0 | 100 |
| https://app.veyviz.com/web-api/analytics/directory | 1 | 0 | 100 |
| https://app.veyviz.com/web-api/live/cameras | 2661 | 0 | 100 |
| https://app.veyviz.com/web-api/cameras?limit=1 | 2730 | 0 | 100 |
| https://app.veyviz.com/web-api/alerts?limit=1 | 5568 | 0 | 100 |
| https://app.veyviz.com/web-api/alerts/stats | 5596 | 0 | 100 |
| https://app.veyviz.com/en/alerts | 2749 | 0 | 100 |
| https://app.veyviz.com/api/analytics/infrastructure | 1916 | 0 | 100 |
| https://app.veyviz.com/api/analytics/hot-cold-zones | 2012 | 0 | 100 |
| https://app.veyviz.com/web-api/sites | 2746 | 0 | 100 |
| https://app.veyviz.com/web-api/live/credentials | 2708 | 0 | 100 |
| https://app.veyviz.com/_next/static/chunks/59ddffb7-86a7c18115d512e8.js | 4505 | 0 | 100 |
| https://app.veyviz.com/en/analytics | 2075 | 0 | 100 |
| https://app.veyviz.com/_next/static/chunks/4210-7a06bb188a6516ff.js | 4726 | 0 | 100 |
| https://app.veyviz.com/api/analytics/global-kpis | 1944 | 0 | 100 |
| https://app.veyviz.com/en/recordings | 2032 | 0 | 100 |
| https://app.veyviz.com/api/analytics/kpis | 2001 | 0 | 100 |
| https://app.veyviz.com/en/inventory | 2053 | 0 | 100 |
| https://app.veyviz.com/_next/static/css/88ad49a8f25814cc.css | 4604 | 0 | 100 |
| https://app.veyviz.com/en/live | 2141 | 0 | 100 |
| https://app.veyviz.com/web-api/recordings?page=1&limit=1 | 5511 | 0 | 100 |
| https://app.veyviz.com/web-api/dashboard/history | 5512 | 0 | 100 |
| https://app.veyviz.com/web-api/zones | 2783 | 0 | 100 |
| https://app.veyviz.com/web-api/dashboard/snapshot | 5529 | 0 | 100 |
| https://app.veyviz.com/api/analytics/trends?range=day | 1911 | 0 | 100 |
| https://app.veyviz.com/api/analytics/leaderboards | 2011 | 0 | 100 |

## Safety

- Secret values printed: false
- Tokens, cookies, storage states committed: false
- Raw payloads printed: false
