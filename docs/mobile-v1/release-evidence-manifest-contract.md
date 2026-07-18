# Veyviz Mobile v1 Release Evidence Manifest Contract

Status: contract-only; not release-ready until a real manifest passes the finalizer.

This is the operator-facing contract for `artifacts/mobile-v1/release-final/manifest.json`. It mirrors `tools/quality/mobile-v1-release-evidence-finalizer.mjs` so live proof can be prepared without guessing field names or safe-reference rules.

## Top-Level Fields

| Field | Required value |
| --- | --- |
| `suite` | `mobile-v1-release-evidence-final` |
| `runId` | Non-empty release run id, for example `mobile-v1-final-YYYYMMDD-HHMM` |
| `environment` | `staging` or `production` |
| `status` | `passed` |
| `decision` | `hold`, `advance`, or `rollback` |
| `window.startedAt` | ISO-8601 timestamp |
| `window.endedAt` | ISO-8601 timestamp |

## Required Evidence Areas

Every area must be present in `evidenceRefs` and must match the exact final bundle artifact reference shown below. Generic `ticket://mobile-v1/` or `evidence://mobile-v1/` references are allowed only inside supporting `dodRows[].evidenceRefs`, not as replacements for these final bundle summaries:

| Evidence area | Required final `evidenceRefs` value | Expected proof |
| --- | --- | --- |
| `endpointEvidence` | `artifact:artifacts/mobile-v1/endpoint-evidence/run/summary.json` | Data-backed `/api/mobile/v1` endpoint, denial, tenant, and audit readback proof |
| `loadEvidence` | `artifact:artifacts/mobile-v1/load-evidence/run/summary.json` | Pilot-volume dashboard, live, alerts, recordings, LNPR, notifications, occupancy, and operations load proof |
| `uatEvidence` | `artifact:artifacts/mobile-v1/uat-evidence/run/summary.json` | Guard, security operator, manager, admin, and viewer UAT proof |
| `observabilityEvidence` | `artifact:artifacts/mobile-v1/observability-evidence/run/summary.json` | Logs, dashboards, request-id correlation, audit readback, and no-go monitor proof |
| `canaryEvidence` | `artifact:artifacts/mobile-v1/canary-evidence/run/summary.json` | Phase 0-4 canary proof with feature-flag snapshots |
| `webRegressionEvidence` | `artifact:artifacts/mobile-v1/web-regression/run/summary.json` | Same-window web build/smoke/regression proof |
| `nativeDeviceEvidence` | `artifact:artifacts/mobile-v1/native-device/run/summary.json` | Real Android and iOS auth/offline/session/device proof |
| `mediaEvidence` | `artifact:artifacts/mobile-v1/media/run/summary.json` | Real WHEP, recording playback, export, download, and share proof |
| `pushEvidence` | `artifact:artifacts/mobile-v1/push/run/summary.json` | FCM/APNs fanout, tap, unregister, revoked-device, and permission-recheck proof |
| `storageExportEvidence` | `artifact:artifacts/mobile-v1/storage-export/run/summary.json` | Private storage, allowlist, range-read, cleanup, and no-signed-URL proof |
| `rollbackEvidence` | `artifact:artifacts/mobile-v1/rollback/run/summary.json` | Reversible flag rollback, session/device cleanup, web smoke, and owner decision proof |

## Release Definition Of Done Rows

`dodRows` must contain all rows `1` through `13`. Every row must have `status: "passed"` and at least one safe evidence reference. Safe references must include a concrete non-empty suffix and must not contain embedded URL schemes, path traversal, Windows separators, or forbidden evidence content.

Rows must be unique. For a real manifest, every row must include a repo-contained `artifact:` reference whose JSON has the matching row `id`, manifest `runId`, `environment`, exact window, passed status/result, and non-empty `approvedBy`.

Every exact final bundle reference is dereferenced for a real manifest. Its JSON must match the manifest `runId`, `environment`, and exact window; report `result: "passed"`; include a non-empty `owner` and `approvedBy`; and contain the minimum summary fields documented in `release-evidence-bundle-index.md`. Missing, oversized, malformed, cross-window, unapproved, or forbidden-content artifacts fail validation.

| Row | Requirement |
| --- | --- |
| 1 | `/api/mobile/v1` endpoints complete, versioned, documented, and feature-flagged |
| 2 | Existing web APIs and web UI pass regression tests |
| 3 | Mobile APIs enforce auth, tenant, site, floor, zone, camera, recording, LNPR, and role permissions |
| 4 | Dashboard and live APIs are bounded, paginated or summarized, and performance-tested |
| 5 | Stream token uses short-lived opaque token/proxy handoff and never exposes permanent stream credentials |
| 6 | Recording export is async, idempotent, permissioned, audited, rate-limited, and watermarked when required |
| 7 | Alert acknowledge is idempotent and audited |
| 8 | LNPR data is masked/permissioned according to role and tenant policy |
| 9 | Notification inbox and device token lifecycle are safe |
| 10 | Native app handles auth refresh, logout, cache clearing, offline states, slow networks, and media playback safely |
| 11 | UAT scripts exist for guard, operator, manager, admin, and viewer roles |
| 12 | Canary rollout and rollback plan exist |
| 13 | Production mobile feature flags are off by default until explicitly enabled |

## Required Checks

All final checks must be `true`:

- `allDodRowsPassed`
- `sameWindowEvidence`
- `webRegressionPassed`
- `tenantIsolationPassed`
- `auditReadbackPassed`
- `loadPassed`
- `uatPassed`
- `canaryRollbackReady`
- `secretsRedacted`
- `noGoConditionsAbsent`

## Safe References

Allowed reference prefixes:

- `artifact:artifacts/mobile-v1/`
- `evidence://mobile-v1/`
- `ticket://mobile-v1/`

Never place secret-bearing evidence directly in the manifest. Store redacted evidence in the approved artifact system and link only the safe reference.

## Forbidden Manifest Content

The manifest and all nested strings must not include bearer tokens, refresh tokens, stream tokens, push tokens, RTSP, MediaMTX, signed URLs, bucket/object keys, `file://`, raw plate text, private media, provider payloads, raw production payload dumps, `/web-api`, `/api/media`, secrets, or passwords.

## Validation Commands

```bash
pnpm run check:mobile-v1:release-manifest-template
pnpm run check:mobile-v1:release-evidence-manifest-contract
pnpm run check:mobile-v1:release-evidence-finalizer
node tools/quality/mobile-v1-release-evidence-finalizer.mjs --manifest artifacts/mobile-v1/release-final/manifest.json
```

## Release Rule

`tools/quality/mobile-v1-release-manifest-template.mjs` may generate `artifacts/mobile-v1/release-final/manifest.template.json` as a held scaffold only. Passing this contract check only proves the manifest shape is documented. Mobile v1 remains not release-ready until the real same-window manifest passes `tools/quality/mobile-v1-release-evidence-finalizer.mjs` and every referenced evidence artifact is approved.
