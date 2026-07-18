# Native LPR Authority Live Proof

## Result

Native LPR is the deployed production authority in Helm revision 236. The fallback to Analytics is disabled.

The repaired AI-rule LPR path now:

- requires tenant, site, agent/floor, canonical camera, rule, geometry, and calibration identity;
- validates that the camera belongs to that tenant/site/agent combination;
- sends the recognition to native LPR before reporting success;
- requires native LPR to return `materialized=true`;
- keeps an Analytics recognition projection but does not create a competing Analytics visit session;
- exposes the materialized visit through the existing browser/API compatibility routes.

## Deployment

- Source commit: `60295648`
- Analytics Cloud Build: `8358cea5-0c13-41b1-9f40-3e00b2d29d7c`
- Analytics digest: `sha256:e562d49518a808e3362e5d1e135e6112635f9d37efe57cde528a005feb260299`
- Helm release: `vevyiz-tenants`
- Helm revision: `236`
- Runtime flag: `LPR_SERVICE_AUTHORITY_ENABLED=true`
- Compatibility fallback: disabled

## Live Proof

The focused Playwright current-path canary passed for both `kgf-studio` and `pukalakkatt-builders`.

Each run proved:

- scoped service-client mTLS ingest;
- missing-client-certificate denial;
- queue, dwell, restricted-zone, count-zone, and LPR gate measurement acceptance;
- Alerts and Analytics readback;
- queue-breach readback;
- Operations Ledger event readback;
- native LPR visit and rule-provenance readback;
- Alerts UI and LPR UI proof.

## RCA

The previous cutover switched reads to native LPR but left the AI-rule LPR producer writing visit sessions into Analytics. The write succeeded in a database the product no longer read, making the visit appear to vanish. The live test also caught an incorrect explicit plaintext setting for Analytics-to-Topology RPC; Topology is TLS-by-default, so the socket was closed until Helm was corrected to `topology-service-tls-enabled=true`.

## Rollback Rehearsal

The controlled rollback gate passed on 2026-07-11.

- Helm revision `322` set native authority off and Analytics compatibility on.
- Authenticated KGF LPR summary, purposes, stats, visit-session, and vehicle-policy reads all returned `200`.
- Helm revision `323` restored native authority on and compatibility fallback off.
- The same authenticated route matrix passed after restoration.

Production is currently restored to `LPR_SERVICE_AUTHORITY_ENABLED=true` and
`LPR_SERVICE_AUTHORITY_FALLBACK_TO_ANALYTICS=false`.
