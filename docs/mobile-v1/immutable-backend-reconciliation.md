# Mobile V1 Additive-Backend Reconciliation

Status: `NO_GO` for deployment, canary, pilot, production, and store submission.

Reconciled on 2026-07-13 against branch `codex/mobile-v1-reconciliation`. The user authorization recorded on 2026-07-13 at 11:19 Asia/Calcutta explicitly allowed additive mobile backend work and superseded the earlier client-only restriction.

## Authority

The recovered client-only baseline remains useful provenance, but it is no longer the implementation boundary. The authorized branch may add narrowly scoped mobile contracts, owner commands, a disabled-by-default mobile experience owner, thin API Gateway adapters, and required Helm/bootstrap wiring. It may not weaken existing tenant, role, camera/site, media, audit, legal-acceptance, provider-secret, or deployment controls.

This document records source and local proof only. It does not authorize deployment or distribution.

## Current Source Facts

- The recovered Expo/React Native client and 47 hash-bound Stitch screens live under `apps/mobile`.
- Additive `/api/mobile/v1` Gateway source is present.
- The disabled-by-default mobile BFF composition path and native WHEP session path have focused local contract/build proof; neither has live runtime proof.
- Typed Alerts detail/acknowledge and Recordings export owner commands are present with focused local tests.
- Mobile API, tenant, and capability gates are designed to fail closed and remain disabled by default.
- Signed Keycloak token-response verification, HTTPS-only native API/WHEP policy, query-free MediaMTX credentials, bounded WHEP bodies, and actor-bound acknowledge replay behavior have focused local proof.
- Disabled-by-default `mobile-experience` deployment source and the Gateway one-hop integration are present with local contract, build, Helm, image-inventory, and Compose-parse proof. No environment has been deployed.
- Recording export owner/worker/private-object source and authenticated Gateway byte streaming are present with local range, HEAD, tenant, principal, camera-scope, download, and share contract proof. No live object-store flow has been exercised.
- Galaxy F22 debug launch proof passed on Samsung SM-E225F / Android 13. This proves debug packaging and launch, not authenticated workflow or store readiness.

## Required Remaining Evidence

- credentialed KGF and Pukalakkatt UAT remain pending;
- iOS, store, and push evidence remain pending; iOS/store are unproven, while push device/token authority, provider fanout, retries, tap/revoke behavior, and the end-to-end chain remain unimplemented;
- two-tenant negative and live evidence remain pending;
- authenticated Galaxy F22 login, live playback, recording playback, export download/share, offline, accessibility, and security proof remain pending;
- live Keycloak posture, default-off bootstrap apply proof, owner rollout, runtime observability, canary, rollback, and production proof remain pending.

## Evidence Classes

| Class | Meaning |
| --- | --- |
| `SOURCE_PRESENT` | Source exists in this branch. No runtime claim. |
| `LOCAL_CONTRACT_PASS` | A deterministic local test passed. No deployment or device claim. |
| `DEVICE_DEBUG_PASS` | A named physical device launched a debug build. No authenticated/live/store claim. |
| `DEVICE_PASS` | The exact candidate passed the complete named-device acceptance lane. |
| `LIVE_PASS` | The deployed default-off/allowlisted system and real dependencies passed same-window proof. |
| `BLOCKED` | Required implementation, environment, approval, or evidence is absent. |

`SOURCE_PRESENT`, `LOCAL_CONTRACT_PASS`, and `DEVICE_DEBUG_PASS` never imply `LIVE_PASS` or release readiness.

## Additive Scope Guard

`node tools/mobile/verify-release-evidence.mjs` verifies:

1. the additive Gateway and mobile-experience source roots exist;
2. this NO_GO record retains every current blocker;
3. every change since the reconciliation base belongs to the intentional additive-mobile path set.

The guard must fail when blocker language is erased or an unrelated product path appears. It does not certify the security, correctness, deployment, or release of allowed files.

## Release Decision

Keep every mobile feature flag off and do not deploy or distribute this branch. Re-evaluate only after default-off identity/bootstrap apply proof, two-tenant denial/live evidence, credentialed KGF/Pukalakkatt UAT, Galaxy F22 authenticated media/export proof, iOS/store proof, end-to-end push implementation and proof, consolidated gates, and rollback evidence all pass in one controlled release window.
