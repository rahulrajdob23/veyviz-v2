# Mobile Release Readiness

Status: `NO_GO`.

Canonical authority: `docs/mobile-v1/immutable-backend-reconciliation.md` and `docs/mobile-v1/capability-matrix.md`.

## Current Release Fact

This branch recovers an Expo/React Native client, exact Stitch assets, and local client contract tests onto canonical backend base `1ddd79aa4d2a7edcf0238b20004f2c5253bd95d1`. The immutable backend has no tracked `services/api-gateway/src/api/mobile/**` implementation and the root package has none of the legacy `check:mobile-v1:*` gates.

Absence of `/api/mobile/v1` does not make every data feature unsupported. Existing canonical APIs for IAM sessions, sites, zones, cameras, bounded dashboard snapshots, alert reads/media, recordings/authenticated media, LPR visits/detail/decision, and administrator audit are `CLIENT_ADAPTABLE`. The recovered app is still not releasable because those adapters and their device/live proof are incomplete. Native OIDC client registration, WHEP, alert acknowledge, export jobs, notification inbox, and push remain externally blocked.

## What Can Be Verified Locally

- TypeScript compilation.
- Mobile client contract tests.
- Mobile-only evidence-tool tests.
- Request path restrictions and local state redaction represented by those tests.
- Exact Stitch asset/source presence.
- Documentation consistency and Git ownership boundaries.

Use `docs/mobile-v1/verification-lanes.md` for exact commands. The final wide local gate is:

```powershell
pnpm --filter @veyviz/mobile test
node --test tools/mobile/mobile-native-device-proof.test.mjs tools/mobile/verify-release-evidence.test.mjs
node tools/mobile/verify-release-evidence.mjs
git diff --check
```

Passing is only `LOCAL_CONTRACT_PASS`; release remains `NO_GO`.

## Hard Blockers

- Approved adapters for client-adaptable canonical APIs, plus separately authorized product implementation for external capabilities.
- Real OIDC/session, authorization, tenant/resource denial, and audit readback.
- Galaxy F22 physical-device acceptance and accessibility proof.
- macOS/Xcode, iOS device matrix, signing, TestFlight, VoiceOver, and App Store proof.
- Live camera/media, private recording/export, provider push, and revoked-device proof.
- Security assessment, UAT signoff, pilot-volume performance, monitored canary, rollback rehearsal, privacy/legal, and store approvals.

No production rollout is part of this documentation reconciliation.
