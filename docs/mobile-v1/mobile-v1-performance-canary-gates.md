# Mobile v1 Performance, Canary, And Rollback Gates

Status: `NO_GO`; performance and canary execution are `BLOCKED`. Thresholds are acceptance budgets, not observed results.

The mobile BFF, WHEP, and recording-export chains have focused local implementation proof only. They have no deployed, live, pilot, or performance result. Push is not implemented end to end and cannot enter a canary phase.

## Performance Budgets

The backend limits below match `docs/mobile-v1/load-evidence-plan.md` and use strict less-than comparisons.

| Measure | Budget | Current result |
| --- | ---: | --- |
| Pilot mixed-scenario p95 latency | `< 1000 ms` | `NOT_RUN` |
| Pilot mixed-scenario p99 latency | `< 2000 ms` | `NOT_RUN` |
| Error rate | `< 1%` | `NOT_RUN` |
| p95 response size | `< 262144 bytes` | `NOT_RUN` |
| p99 response size | `< 393216 bytes` | `NOT_RUN` |
| Maximum response size | `< 524288 bytes` | `NOT_RUN` |
| Android cold/warm launch, memory, CPU, battery, jank, resume | Named-device budget and raw measurement required before signoff | `PARTIAL DEBUG`: Galaxy F22 cold activity launch observed at 1073 ms on 2026-07-15; signed-candidate measurements remain `NOT_RUN` |
| WHEP start/cleanup and export queue/download | Surface-specific budget, sample count, and timeout required before signoff | `NOT_RUN`; local contracts only |
| Push delivery | Surface-specific budget, provider acceptance, sample count, and timeout required before signoff | `BLOCKED`; end-to-end implementation absent |

The pilot run must cover dashboard, live groups, alerts, recordings, LNPR, notifications, occupancy, operations, and poor-network recovery. Record p50/p95/p99, request and error counts, response bytes, queue depth, audit success, and same-window web smoke.

## Canary Gates

| Phase | Exposure | Entry gate | Exit evidence | Current |
| --- | --- | --- | --- | --- |
| 0 | Backend source present; deployed default-off state unproven | Web smoke, health, flags-off snapshot, unallowlisted denial | No mobile exposure and no web regression | `BLOCKED` |
| 1 | Internal allowlist | Auth, tenant matrix, read workflows, denied routes | Redacted device/UAT/audit bundle | `BLOCKED` |
| 2 | Internal media/export subset; push excluded until implemented | WHEP, recording playback, export, and denial proof | Media/export artifacts and monitor snapshot | `BLOCKED` |
| 3 | One pilot tenant | Full role/device UAT and performance budgets | Owner signoff, support readiness, no-go review | `BLOCKED` |
| 4 | Limited expansion | Repeat phase 3 and review rollback rehearsal | Advance decision with timestamp and approvers | `BLOCKED` |

Required feature controls are `MOBILE_API_V1_ENABLED`, `MOBILE_API_V1_ALLOWED_TENANTS`, `MOBILE_PUSH_ENABLED`, `MOBILE_STREAM_TOKEN_ENABLED`, `MOBILE_RECORDING_EXPORT_ENABLED`, `MOBILE_LNPR_ENABLED`, `MOBILE_OCCUPANCY_ANALYTICS_ENABLED`, and `MOBILE_OPERATIONS_ANALYTICS_ENABLED`. The presence of `MOBILE_PUSH_ENABLED` is not push implementation proof; keep it off.

## Stop And Rollback

Stop immediately for a tenant/resource leak, wrong-device push, secret or internal-route exposure, false mutation success, export queue growth without recovery, audit failure, web regression, sustained timeout/5xx breach, or any budget breach.

1. Disable the affected feature flag and remove the pilot tenant from the allowlist.
2. Stop push fanout if it is implemented in a future approved release, and pause export workers when delivery or export safety is uncertain.
3. Revoke affected mobile sessions/devices when identity or tenant scope is uncertain.
4. Run denied-route checks and web smoke after the flag change.
5. Roll back the signed app/backend deployment only if flags do not remove the behavior or shared services are affected.
6. Record flags before/after, tenant allowlist, timestamps, services changed, user impact, cleanup actions, and the re-forward criteria.

No rollback is considered rehearsed until the formerly allowed tenant is denied and the web application remains healthy in the same evidence window.

## Evidence Command Set

```powershell
pnpm run check:mobile-v1:load-tooling
pnpm run load:mobile-v1:pilot
node tools/mobile/android-device-acceptance-evidence.mjs --runs 3 --out artifacts/mobile-v1/native-device/run
```

The real load and device runs require operator-supplied environments. A local contract test or a plan-only JSON scaffold is not a performance or canary pass.
