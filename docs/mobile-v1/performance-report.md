# Veyviz Mobile v1 Performance Report

Status: partial; local source/contract safety and executable load tooling exist, but release-grade mobile load proof is still blocked on pilot tenant inputs.

## Local Performance Safety Gate

Run:

```powershell
pnpm run check:mobile-v1:local-performance-safety
```

This local gate proves the repo-owned performance guardrails that do not need live credentials:

- mobile list limits are clamped before downstream calls;
- mobile dashboard notification summary uses a bounded unread notification read and degrades with warnings on failure;
- dashboard fanout reads are bounded for alerts, cameras, and LNPR;
- live groups force a bounded page and cap the dynamic Needs Attention rail;
- mobile analytics summaries cap optional rows and keep optional reads permission-gated;
- sensitive stream, media, export, and operation routes remain `no-store`;
- native WebView screen-state arrays are capped before injection;
- sensitive/heavy Mobile BFF routes have route-specific rate-limit buckets for auth, stream-token/WHEP, alert acknowledge, recording playback/export/download-token, and LNPR triage;
- Mobile WHEP proxy request and upstream response bodies are capped with small defaults and an absolute upper bound before buffering/returning payloads;
- binary recording playback and export download streams retain route-specific throttles before media services are called;
- recording export and push delivery workers keep rate-limit or lease controls;
- the mobile push delivery worker remains disabled by default and uses a bounded polling interval;
- push delivery jobs do not persist push-token material.

This gate does not replace real tenant load proof. It is a drift detector for boundedness and production-safety contracts while the live pilot-volume inputs remain parked.

## Load Evidence Plan

`docs/mobile-v1/load-evidence-plan.md` defines the release-grade pilot-volume evidence required before canary. The gate `check:mobile-v1:load-evidence-plan` verifies the plan, while `check:mobile-v1:load-tooling` tests the checked-in k6 catalog/scenario and fail-closed summary validator. The real run uses `load:mobile-v1:pilot` and must produce `artifacts/mobile-v1/load-evidence/run/summary.json`; `check:mobile-v1:load-summary` rejects missing, stale, unsafe, incomplete, or over-threshold evidence.

The checked-in thresholds are p95 `< 1000 ms`, p99 `< 2000 ms`, error rate `< 1%`, p95 bytes `< 262144`, p99 bytes `< 393216`, and maximum bytes `< 524288`, both overall and per surface. This tooling does not replace the real pilot-volume run.
## Scope

Performance proof must cover the mobile v1 surfaces that can fan out or aggregate data:

| Surface | Proof needed before release | Current status |
| --- | --- | --- |
| Dashboard summary | Bounded response size, stable p95 latency, no expensive synchronous aggregation | Local boundedness gate present; live load pending |
| Live groups and camera detail | Real tenant camera-volume test, stable ordering, bounded Needs Attention rail | Local boundedness gate present; live load pending |
| Alerts list/detail/action | List pagination/limits, acknowledge latency, audit write behavior under load | Local list-limit gate present; live load pending |
| Recordings list/detail/playback/export | Bounded list queries, playback proxy latency, export queue/worker throughput, download range behavior | Local bounds/rate/lease gate present; live load pending |
| LNPR list/detail/history/triage | Bounded filters, masked response payloads, no raw-plate leakage in logs/URLs | Local list-limit gate present; live load pending |
| Notifications and push | Inbox/read/resolve latency plus push fanout timing | Local list/job-safety gate present; live provider/load proof pending |
| Occupancy and operations summaries | Optional analytics sections stay permission-gated and bounded at real tenant size | Local row-cap/permission gate present; live load pending |

## Minimum Run

- Local or staging environment with mobile flags enabled only for a test tenant.
- Realistic tenant seed: sites, floors, zones, cameras, alerts, recordings, LNPR visits, notifications, and mobile devices.
- Users: viewer, guard/operator, manager, admin, disabled user, and cross-tenant user.
- Network profiles: normal, poor network, no network recovery, background/foreground resume.
- Metrics captured: p50/p95/p99 latency, 4xx/5xx rate, timeout rate, response size, database/service calls per request, audit-write success, queue depth, export worker attempts, push delivery latency, and web smoke status.

## Exit Criteria

- No unbounded mobile response payloads.
- No mobile request introduces web route behavior or response-shape drift.
- No high/critical risk stays open in `docs/mobile-v1/risk-register.md`.
- No tenant/resource-scope leak appears in load or denial tests.
- Export queue, playback proxy, WHEP proxy, push, and analytics summaries stay stable under the agreed pilot-tenant volume.

## Current Blockers

- No real tenant load run is recorded for dashboard/live/alerts/recordings/LNPR/occupancy/operations.
- No native iOS/Android media playback or export file/share performance proof exists.
- No push fanout latency proof exists.
- No data-backed endpoint e2e/audit matrix has been completed.
