# Mobile V1 Release Evidence Index

Status: `NO_GO`.

## Reconciliation Release Pack

The concise operator-facing ledger is split into these documents:

- `docs/mobile-v1/mobile-v1-release-uat-evidence.md` - current evidence ledger and KGF/Pukalakkatt admin/viewer UAT matrix.
- `docs/mobile-v1/mobile-v1-security-tenant-matrix.md` - positive, denial, audit, WHEP, push, and export crossing tests.
- `docs/mobile-v1/mobile-v1-performance-canary-gates.md` - performance budgets, canary phases, stop conditions, and rollback proof.
- `docs/mobile-v1/mobile-v1-store-gates.md` - Android, iOS, privacy, signing, and store-console gates.
- `docs/mobile-v1/mobile-v1-readiness-checklist.md` - human-readable code-complete versus external-blocker checklist.

## Accepted Current Evidence

| Evidence | Authority | Limit |
| --- | --- | --- |
| Recovery provenance | `apps/mobile/RECOVERY_PROVENANCE.md` | Establishes source origin only |
| Additive-backend reconciliation | `docs/mobile-v1/immutable-backend-reconciliation.md` | Separates locally implemented BFF/WHEP/export facts from missing live/release proof |
| Capability matrix | `docs/mobile-v1/capability-matrix.md` | Records unsupported and blocked capabilities |
| Verification lanes | `docs/mobile-v1/verification-lanes.md` | Defines exact commands and acceptance evidence |
| Local integration record | Commit `aef85de3` and `context/CURRENT_TASK.md` | Records focused local tests/builds for mobile, mobile-experience, Gateway, Recordings, deployment wiring, and the evidence guard; no live claim |
| Local verifier | `tools/mobile/verify-release-evidence.mjs` | Checks required blocker language and intentional additive paths only; not security, device, live, or release certification |
| Galaxy F22 debug evidence | `docs/mobile-v1/verification-lanes.md` | Exact APK hash/install/launch and crash-scan evidence only; not authenticated device acceptance or store proof |

## Missing Release Evidence

Focused local evidence exists for the mobile BFF, auth/tenant guards, WHEP path, actor-bound alert acknowledge, and recording export generation/stream/download/share path. None of that is deployed or live-proven. Push remains unimplemented end to end. No accepted release evidence currently exists for credentialed canonical API/OIDC behavior, real-camera WHEP, live export storage/device behavior, FCM/APNs push, iOS, accessibility, live security/audit, UAT, pilot performance, canary, rollback, production-signed Android/iOS artifacts, privacy/legal completion, or store approval.

Legacy plans, templates, test counts, emulator screenshots, and cited-but-absent root scripts cannot fill these rows. Evidence must be redacted, linked to the exact build/backend revision, captured in one release window, and independently reviewed.
