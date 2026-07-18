# Veyviz Mobile v1 Release Evidence Bundle Index

Status: bundle-shape only; not release-ready until real evidence is supplied and the final manifest passes.

This index defines where redacted live proof artifacts must land before `artifacts/mobile-v1/release-final/manifest.json` is created. It sits between `docs/mobile-v1/operator-proof-request.md` and `docs/mobile-v1/release-evidence-manifest-contract.md`: operators provide safe references, then the release owner assembles this bundle, then the finalizer validates the manifest.

## Bundle Root

All release evidence references must stay under:

```text
artifact:artifacts/mobile-v1/
```

External tracker references may use:

```text
ticket://mobile-v1/
evidence://mobile-v1/
```

## Required Bundle Entries

| Manifest field | Bundle path | Required summary |
| --- | --- | --- |
| `endpointEvidence` | `artifact:artifacts/mobile-v1/endpoint-evidence/run/summary.json` | Endpoint-by-endpoint HTTP/e2e proof, tenant denial, resource-scope denial, audit readback, request IDs |
| `loadEvidence` | `artifact:artifacts/mobile-v1/load-evidence/run/summary.json` | Pilot-volume dashboard, live groups, alerts, recordings, LNPR, notifications, occupancy, operations, p50/p95/p99 |
| `uatEvidence` | `artifact:artifacts/mobile-v1/uat-evidence/run/summary.json` | Guard, security operator, manager, admin, viewer workflow proof and signoff refs |
| `observabilityEvidence` | `artifact:artifacts/mobile-v1/observability-evidence/run/summary.json` | Monitor snapshots, log queries, audit correlation, web smoke refs, rollback signals |
| `canaryEvidence` | `artifact:artifacts/mobile-v1/canary-evidence/run/summary.json` | Phase 0-4 flag snapshots, internal tenant, pilot tenant, owner decisions, no-go status |
| `webRegressionEvidence` | `artifact:artifacts/mobile-v1/web-regression/run/summary.json` | Same-window web build, auth-entry smoke, protected-route matrix, mobile-preview isolation |
| `nativeDeviceEvidence` | `artifact:artifacts/mobile-v1/native-device/run/summary.json` | Android low/mid/high, recent iPhone, older supported iPhone, auth/offline/session/cache proof |
| `mediaEvidence` | `artifact:artifacts/mobile-v1/media/run/summary.json` | WHEP, recording playback, export status, download, share, token expiry, cleanup proof |
| `pushEvidence` | `artifact:artifacts/mobile-v1/push/run/summary.json` | FCM/APNs fanout, push tap, unregister, revoked-device denial, permission recheck proof |
| `storageExportEvidence` | `artifact:artifacts/mobile-v1/storage-export/run/summary.json` | Private bucket allowlist, range-read, lifecycle, completed export cleanup, no signed URL proof |
| `rollbackEvidence` | `artifact:artifacts/mobile-v1/rollback/run/summary.json` | Feature-flag rollback, session/device revocation when needed, web smoke after rollback, owner decision |

## Required DoD Row Entries

Each release Definition of Done row must have a matching summary:

```text
artifact:artifacts/mobile-v1/release-final/dod-1.json
artifact:artifacts/mobile-v1/release-final/dod-2.json
artifact:artifacts/mobile-v1/release-final/dod-3.json
artifact:artifacts/mobile-v1/release-final/dod-4.json
artifact:artifacts/mobile-v1/release-final/dod-5.json
artifact:artifacts/mobile-v1/release-final/dod-6.json
artifact:artifacts/mobile-v1/release-final/dod-7.json
artifact:artifacts/mobile-v1/release-final/dod-8.json
artifact:artifacts/mobile-v1/release-final/dod-9.json
artifact:artifacts/mobile-v1/release-final/dod-10.json
artifact:artifacts/mobile-v1/release-final/dod-11.json
artifact:artifacts/mobile-v1/release-final/dod-12.json
artifact:artifacts/mobile-v1/release-final/dod-13.json
```

## Minimum Summary Fields

Every bundle summary should include:

- `runId`
- `environment`
- `window.startedAt`
- `window.endedAt`
- `tenantAlias`
- `roles`
- `devices`
- `requestIds`
- `auditIds`
- `result`
- `redactions`
- `owner`
- `approvedBy`

## Redaction Contract

Bundle summaries may contain tenant aliases, role names, device models, OS versions, app build ids, request IDs, audit IDs, redacted screenshots/videos, metric summaries, and pass/fail decisions.

Bundle summaries must not contain bearer tokens, refresh tokens, stream tokens, push tokens, RTSP, MediaMTX, signed URLs, bucket/object keys, `file://`, raw plate text, private media, provider payloads, raw production payload dumps, `/web-api`, `/api/media`, secrets, passwords, certificates, direct database credentials, direct storage credentials, Redis credentials, Mongo credentials, or unredacted tenant/user PII.

## Assembly Order

1. Collect safe operator references from `docs/mobile-v1/operator-proof-request.md`.
2. Generate or attach redacted summary artifacts for all 11 required evidence areas.
3. Generate one DoD row artifact for each row `1` through `13`.
4. Confirm all summaries share the same release window or explicitly reference the same-window aggregator.
5. Generate `artifacts/mobile-v1/release-final/manifest.template.json` with `tools/quality/mobile-v1-release-manifest-template.mjs` if a scaffold is needed.
6. Build `artifacts/mobile-v1/release-final/manifest.json`.
7. Run the finalizer.

## Validation Commands

```bash
pnpm run check:mobile-v1:release-evidence-bundle-index
pnpm run check:mobile-v1:release-manifest-template
pnpm run check:mobile-v1:release-evidence-manifest-contract
pnpm run check:mobile-v1:release-evidence-finalizer
node tools/quality/mobile-v1-release-evidence-finalizer.mjs --manifest artifacts/mobile-v1/release-final/manifest.json
```

## Release Rule

Passing this bundle-index check only proves the handoff structure is documented. Mobile v1 remains not release-ready until every referenced artifact exists, is redacted, is approved, belongs to the same release window, and the real final manifest passes the finalizer.
