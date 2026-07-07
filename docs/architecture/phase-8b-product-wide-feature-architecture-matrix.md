# Phase 8B - Product-Wide Feature Architecture Matrix

## Objective

Phase 8B creates the master product-wide feature architecture and production readiness matrix for the current Veyviz product surface. It covers dashboard, alerts, recordings, analytics, LPR, Drawing Calibration, Access Control, Site Topology, Settings, Watchlist, Forensics, Reports, Live Video, and External AI / Service-Client Ingest.

This phase is documentation and guardrail only. It does not approve production promotion, public ingress, load testing, security execution, database migration, tenant data movement, service extraction, NATS expansion, JetStream, CQRS, Sagas, or live runtime mutation.

## No Live Mutation

No live mutation was performed. No Kubernetes apply, patch, delete, rollout restart, set env, set image, live secret read, database mutation, IAM mutation, Docker push, production config change, service source change, app source change, library source change, or deploy manifest change was performed.

## Production Readiness Decision

`productionReady=false`.

The product is not production-ready because feature readiness is only partially evidenced, several services have unknown QA runtime status, and external ingest depends on multiple unproven downstream boundaries. The Phase 8A recordings blocker is preserved as audit history, but Phase 8C restored the QA `recordings-service` deployment to `1/1`; product readiness still requires recordings media, storage, tenant-negative, and ingest proof.

## Phase 8A Recordings Blocker

Phase 8A observed `recordings-service` not ready in read-only QA inspection. Phase 8C restored the QA runtime by patching only `deployment/recordings-service` in `veyviz-qa`; the deployment is now ready, the Service remains `ClusterIP`, and no recordings ingress exists.

Phase 8B still carries the blocker as an audit item because the product-wide matrix must preserve how readiness changed across the merge. It is no longer an active QA-runtime blocker, but Recordings, Live Video, Forensics source selection, media ingest, and External AI / Service-Client Ingest remain not production-ready until product behavior proof is rerun.

Required remediation:

- Re-run recordings health/readiness, media ingest, signed URL, delete, tenant-negative, and storage proof after the Phase 8C runtime fix.
- Keep recordings DB opt-in evidence current before promotion.

## API Gateway Choke Point

The API Gateway remains the primary HTTP choke point for product features. The matrix includes gateway routes for dashboard, alerts, recordings, analytics, LPR, calibration, IAM, topology, settings, watchlist, forensics, reports, live video, media ingest, heartbeats, service clients, integrations, and Redis publisher access.

Production readiness still requires proof that gateway route-group selection, auth guards, tenant context forwarding, permission resolution, media ingest guards, service-client principal guards, and internal command payloads preserve tenant boundaries for every feature.

## Alerts Choke Point

Alerts remains a major operational choke point. It owns alert CRUD/statistics/taxonomy, alert media ingest, realtime fanout, and alert-type defaults. It also participates in watchlist alert-match behavior and historical recordings/livestate/report model coupling.

The alerts service was observed ready in Phase 8A, but alert feature production readiness still requires tenant-negative coverage, realtime Redis fanout proof, media ingest proof, and alert taxonomy non-regression.

## Feature Matrix Summary

| Feature                             | Frontend Surface                                                 | Gateway / Internal Boundary                                                              | Owning Services                                                 | Readiness                                                                     |
| ----------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Dashboard                           | `/dashboard`, dashboard workspace, dashboard events route        | `api/dashboard/*`, `dashboard.snapshot`, `dashboard.history`, `dashboard.events`         | api-gateway, topology                                           | Not ready; feature-specific QA and tenant proof missing                       |
| Alerts                              | `/alerts`, alert-types web routes, alert stream connector        | `api/alerts`, `api/alert-types`, `alerts.*`, `alert-types.*`                             | api-gateway, alerts                                             | Not ready; alerts-service ready but feature proof incomplete                  |
| Recordings                          | `/recordings`, media ingest, forensics recording source          | `api/recordings`, `api/media/recordings`, `recordings.*`                                 | api-gateway, recordings                                         | QA runtime restored by Phase 8C; product proof incomplete                     |
| Analytics                           | `/analytics`, analytics store, camera analytics panel            | `api/analytics/*`, `analytics.*`                                                         | api-gateway, analytics                                          | Not ready; analytics runtime readiness unknown                                |
| LPR                                 | `/lnpr`, LNPR hooks/libs, production ingest tests                | `api/lpr/*`, analytics LPR/LNPR commands                                                 | api-gateway, analytics                                          | Not ready; analytics runtime and ingest proof missing                         |
| Drawing Calibration                 | drawing admin tool, calibration web routes, AI rule UI           | topology calibration routes and AI measurement commands                                  | api-gateway, topology, analytics                                | Not ready; topology partial, analytics measurement proof missing              |
| Access Control                      | effective access provider, IAM manager, access matrix tests      | `api/iam/*`, IAM resolver commands                                                       | api-gateway, topology                                           | Not ready; product-wide permission regression required                        |
| Site Topology                       | settings topology flows, service-client setup, device flows      | sites, zones, polygons, cameras, topology sync, device, service-client commands          | api-gateway, topology                                           | Not ready; topology ready but sync/device proof incomplete                    |
| Settings                            | settings page, service-client setup, report template settings    | reports settings, service clients, IAM, feature toggles                                  | api-gateway, topology, reports                                  | Not ready; composite feature proof required                                   |
| Watchlist                           | `/watchlist`, watchlist workspace, service-client watchlist sync | `api/watchlist`, `watchlist.*`                                                           | api-gateway, watchlist, alerts                                  | Not ready; watchlist runtime readiness unknown                                |
| Forensics                           | `/forensics`, forensics workspace, forensics tests               | `api/forensics/*`, `forensics.*`                                                         | api-gateway, forensics                                          | Not ready; forensics runtime and callback proof missing                       |
| Reports                             | `/reports`, report template, report web-api routes               | `api/reports/*`, `reports.*`, `report-settings.*`                                        | api-gateway, reports                                            | Not ready; reports ready but production evidence still required               |
| Live Video                          | `/live`, live grid, WHEP/RTSP routes, transcoder routes          | `api/live/*`, live lease stores, `live.*` commands                                       | api-gateway, topology, signaling, live-transcoder               | Not ready; live end-to-end runtime proof missing                              |
| External AI / Service-Client Ingest | service-client setup, ingest tests, media/LPR/AI routes          | media, LPR, AI measurements, heartbeats, integrations, service clients, Redis publishers | api-gateway, topology, watchlist, recordings, alerts, analytics | Not ready; recordings runtime restored but external contracts remain unproven |

## Data Ownership

Reports and recordings are the only services with approved DB opt-in tracks from earlier phases, and both still retain legacy shared Mongo fallback paths in source. Alerts, analytics, topology, and watchlist continue to use shared Mongo defaults. Forensics owns a separate PostgreSQL path, but runtime readiness was not proven in Phase 8A.

DB expansion remains held beyond reports and recordings. Phase 8B does not move tenant data, seed data, delete data, export data, or change database authority.

## Redis and NATS Dependencies

Redis dependencies exist in alert realtime fanout, alerts watchlist cache, gateway websocket tickets, gateway live HD/SD lease stores, gateway rate limiting, topology/analytics realtime wiring, and Redis publisher access handoff.

NATS remains limited to the retained QA Core NATS reports pilot. Phase 8B does not approve NATS expansion, JetStream, CQRS, Sagas, or read-model expansion.

## External Contracts

External AI / Service-Client Ingest remains stable and unmodified. Future production readiness must preserve service-client identity, tenant context, scoped resource identifiers, criteria hashes, mTLS proof, media ingest contracts, LPR/LNPR ingest contracts, AI rule measurement ingest contracts, watchlist sync, topology sync, and Redis publisher handoff metadata.

## Required Remediation

- Preserve the Phase 8A recordings blocker as audit history and rerun product behavior proof after the Phase 8C QA runtime fix.
- Add or prove health/readiness for analytics, watchlist, forensics, live-transcoder, and other runtime surfaces not covered by Phase 8A.
- Run tenant-negative and permission regression tests across every feature.
- Prove external AI/service-client ingest non-regression.
- Prove Redis-dependent realtime, ticket, lease, cache, and publisher paths under production candidate configuration.
- Keep reports and recordings DB opt-in evidence current while holding DB expansion elsewhere.
- Keep QA Core NATS reports pilot non-expanding until separately approved.
- Produce load, security, backup/restore, DR, observability, cost-control, and rollback evidence before any production promotion.

## Audit Criteria

Approve Phase 8B when the JSON artifact, Markdown report, checker, checker test, architecture inventory regeneration, architecture guardrails, contract checks, secret hygiene, Docker build context check, and diff checks all pass; all required features are covered in exact order; the API Gateway choke point, Alerts choke point, Phase 8A recordings blocker history, and Phase 8C runtime resolution are included; and the committed artifacts show `liveMutationPerformed=false` and `productionReady=false`.
