# Phase 8H - Product UI/E2E Coverage Matrix

## Objective

Phase 8H maps product UI tabs/pages to backend readiness and current E2E coverage for dashboard, alerts, recordings, analytics, LPR, drawing/calibration, access control, site topology, settings, watchlist, forensics, reports, and live video.

No live mutation was performed. No UI implementation source was changed. This phase records coverage only and keeps `productionReady=false`.

## Probe Evidence

Read-only probes were run against `apps/web` and `services/api-gateway/src`:

- `rg -n "dashboard|alerts|recordings|analytics|lpr|drawing|calibration|access|topology|settings|watchlist|forensics|reports|live" apps/web services/api-gateway/src`
- `Get-ChildItem -Recurse apps/web -File | Select-Object -ExpandProperty FullName`

Additional read-only narrowing inspected the menu route map, API Gateway route bundles, controller permissions, feature route files, and existing E2E specs.

## UI/E2E Coverage Matrix

| Feature | UI route(s) | Backend readiness surface | Current E2E status | Blocker / remediation |
| --- | --- | --- | --- | --- |
| dashboard | `/{locale}`, `/{locale}/dashboard` redirect | `GET /api/dashboard/snapshot`, `GET /api/dashboard/history`, dashboard event stream | partial | Add dedicated dashboard snapshot/history/event E2E in 8I. |
| alerts | `/{locale}/alerts` | Alerts, taxonomy, stats, alert-type APIs | present | Covered by alerts tag/filter/layout E2E and route matrix. |
| recordings | `/{locale}/recordings` | Recordings list, signed-url export, delete API | partial | Add non-mutating recordings list/playback/export E2E in 8I. |
| analytics | `/{locale}/analytics` | Analytics KPI, trend, infrastructure, directory, conversion, unit-history APIs | partial | Add analytics panel/drilldown E2E in 8I. |
| lpr | `/{locale}/lnpr` | LNPR analytics, LPR policies, purposes, annotations, authority flag APIs | present | Covered by local LNPR browser slice plus production LPR/LNPR proofs. |
| drawing-calibration | `/{locale}/admin/tools/drawing` | Live cameras, calibration, calibration frame/readiness, AI rule criteria APIs | present | Covered by drawing/calibration E2E without live mutation in this phase. |
| access-control | `/{locale}/iam` | IAM effective access, permissions, roles, bindings, users, sessions, revocations, audit APIs | present | Covered by IAM scope assignment E2E and production role/scope proofs. |
| site-topology | `/{locale}/inventory` and inventory hashes | Sites, agents, zones, camera registry, stream policy, topology sync APIs | partial | Add full non-mutating inventory readiness matrix for sites/agents/zones/cameras/topology sync in 8I. |
| settings | `/{locale}/settings` | Alert types, LPR purposes, IAM settings panels | partial | Add settings E2E for alert taxonomy, LPR purposes, and IAM settings panels in 8I. |
| watchlist | `/{locale}/watchlist` | Watchlist people, alert policy, sync snapshot/changes APIs | present | Covered by watchlist workspace E2E. |
| forensics | `/{locale}/forensics` | Forensics searches/results/callbacks plus watchlist and recordings context | present | UI coverage exists; real processor integration remains separate production-readiness work. |
| reports | `/{locale}/reports`, `/{locale}/reports/template` | Report run, summary, upload, template data/html, recipients APIs | present | Covered by enterprise report preview/output E2E. |
| live-video | `/{locale}/live` | Live cameras, stream/RTSP access, WHEP proxy, SD/HD leases, PTZ, live state APIs | present | Covered by extensive Live browser slice E2E. |

## Backend Readiness Summary

API Gateway has product route bundles for core, topology, alerts, recordings, watchlist, forensics, reports, and analytics. LPR is exposed through the analytics and LPR controllers. Drawing/calibration is exposed through topology calibration, calibration-frame, calibration-readiness, and AI rule criteria controllers. Live video is split between core live dependencies and topology live camera/state surfaces.

The matrix marks `allMajorTabsCovered=true` because each required product surface is mapped to UI routes, backend APIs, tenant/auth requirements, required data, and current E2E status. It keeps `productionReady=false` because partial E2E gaps remain for dashboard, recordings, analytics, site topology, and settings, and Forensics processor readiness is explicitly outside this UI-only phase.

## Existing E2E Coverage Findings

- Present: alerts, LPR, drawing-calibration, access-control, watchlist, forensics UI, reports, and live-video have dedicated browser specs or strong production route/workflow coverage.
- Partial: dashboard, recordings, analytics, site-topology, and settings are reachable and have route/API/unit/adjacent coverage, but still need dedicated non-mutating feature E2E workflows.
- No `none` status remains for required Phase 8H features.

## Tenant And Auth Requirements

Every mapped feature is behind tenant-scoped session/effective-access checks. Feature-specific APIs require their declared permission families, including `dashboard.*`, `alerts.*`, `recording.*`, `analytics.*`, `lpr.*`, `topology.*`, `camera.*`, `iam.*`, `watchlist.*`, `forensics.*`, `report.*`, and `camera.streams.read`.

## What Was Not Changed

No live mutation occurred. No UI implementation file was changed. No generated client was changed. No fixture seeding, production action, package metadata change, deployment change, DB mutation, IAM mutation, Kubernetes mutation, Docker build, or live E2E mutation was performed.

## Audit Criteria

Approve Phase 8H when the JSON artifact, Markdown report, checker, and checker test exist; every required feature is represented exactly once; all entries include frontend routes, components, backend APIs, required data, tenant/auth requirements, E2E status, blocker, and remediation fields; `liveMutationPerformed=false`; `allMajorTabsCovered=true`; `productionReady=false`; secret-looking fragments are absent; and the required architecture, contracts, security, and diff checks pass.
