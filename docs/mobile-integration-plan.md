# Veyviz Mobile App V1 Integration Plan

Status: active implementation plan; release remains `NO_GO`.

The initial client-only recovery restriction was superseded by explicit additive backend authorization on 2026-07-13 at 11:19 Asia/Calcutta. The implementation target is this canonical monorepo and branch `codex/mobile-v1-reconciliation`.

## Product Shape

Phase 1 covers operator review, monitoring, triage, and export:

- native OIDC/PKCE sign-in, MFA, tenant/site selection, and session controls;
- situation dashboard, sites, cameras, live SD monitoring;
- alerts list/detail and replay-safe acknowledge;
- recordings playback and private export/download/share;
- LPR review/triage;
- notification/device flows when push is enabled;
- settings/account and honest offline/error/permission/maintenance/storage states.

The exact recovered Stitch assets remain the visual source of truth. Native code hosts/navigates them and supplies secure data/action bridges; it must not silently redesign their visible layout or copy.

## Target Architecture

```text
apps/mobile
  -> HTTPS /api/mobile/v1
services/api-gateway
  -> one-hop mobile-experience adapter for composed reads/policy
services/mobile-experience
  -> typed calls to Product owners
Product owners
  -> durable state, mutations, audit, media/export authority
```

Rules:

- Gateway authenticates/translates/routes; it does not own mobile composition, stream policy, export state, or durable records.
- Mobile-experience owns mobile projection/composition only; it does not duplicate owner databases.
- Alerts owns alert detail/acknowledge behavior.
- Recordings owns export lifecycle, private object authority, and authenticated stream source.
- Signaling/live owner owns stream authorization/session policy; MediaMTX details never reach the client.
- Shared contracts/catalogs define every internal command.
- All mobile capabilities and allowed tenants are disabled/empty by default.

## Current Completion

- Recovered Expo client and 47 hash-bound Stitch screens are present.
- Local client contracts, secure-state policy, PKCE foundation, HTTPS-only requests, and media/export handoff candidates are present.
- Typed Alerts detail/acknowledge and Recordings export owner commands are present.
- Default-off mobile API/tenant/capability guards and scope-aware permission routing are present.
- Signed Keycloak token-response checks and bounded/query-free WHEP controls have focused local proof.
- Mobile-experience source exists disabled by default.
- Recordings export owner/worker/private-object source exists.
- Galaxy F22 debug APK install and launch passed on Samsung SM-E225F / Android 13.

## Continuation Plan

1. Complete mobile-experience one-hop Gateway integration and default-off Helm/network/bootstrap contract.
2. Complete authenticated Product-owned recording-export stream through Gateway to the native download/share runtime.
3. Move any remaining live grant/policy behavior to its owner and keep Gateway transport thin.
4. Wire real native live/export handoffs only after owner contracts stabilize.
5. Run focused contracts, owner/Gateway builds, architecture recurrence checks, Helm render/default-off checks, mobile tests/typecheck, verifier, and diff check.
6. Build a final Android candidate and rerun Galaxy F22 credentialed auth/live/export/offline/accessibility/security/performance lanes.
7. Run two-tenant KGF/Pukalakkatt admin/viewer positive and negative UAT with audit references.
8. Produce iOS, FCM/APNs, signed-store, observability, canary, rollback, legal, and console evidence.

## Promotion Rules

Do not deploy, enable flags, distribute builds, or use operator credentials while local/security gates are red or the decision is `NO_GO`. Production mutations, when separately approved by a GO review, use Cloud Build, Terraform, and digest-pinned Helm only.

No source file, local test count, debug launch, or proposed contract is runtime or release evidence by itself.
