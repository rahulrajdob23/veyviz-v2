# Veyviz Mobile v1 Release Evidence Finalization

Status: blocked until live evidence artifacts are supplied.

Use `docs/mobile-v1/release-evidence-bundle-index.md` to assemble redacted evidence artifacts, use `tools/quality/mobile-v1-release-manifest-template.mjs` to generate a held template, then use `docs/mobile-v1/release-evidence-manifest-contract.md` to prepare the final manifest, then run `tools/quality/mobile-v1-release-evidence-finalizer.mjs` after endpoint, load, UAT, observability, canary, media, push, storage/export, web regression, and rollback evidence has been produced. The finalizer is the last local gate before changing release status.

## Commands

Self-test the manifest contract and validator:

```bash
pnpm run check:mobile-v1:release-evidence-bundle-index
pnpm run check:mobile-v1:release-manifest-template
pnpm run check:mobile-v1:release-evidence-manifest-contract
pnpm run check:mobile-v1:release-evidence-finalizer
```

Generate the held template if needed:

```bash
node tools/quality/mobile-v1-release-manifest-template.mjs --output artifacts/mobile-v1/release-final/manifest.template.json
```

Validate a real release evidence manifest:

```bash
node tools/quality/mobile-v1-release-evidence-finalizer.mjs --manifest artifacts/mobile-v1/release-final/manifest.json
```

Authorize a mobile-only promotion after the real manifest decision is `advance`:

```bash
pnpm run release:mobile-v1:promote:check -- --manifest artifacts/mobile-v1/release-final/manifest.json
```

This promotion command is intentionally separate from ordinary web deployment. It fails when the manifest path is missing, the manifest is still held, the template warning remains, any referenced artifact is absent, or any artifact validation fails.

## Manifest Template

```json
{
  "suite": "mobile-v1-release-evidence-final",
  "runId": "mobile-v1-final-YYYYMMDD-HHMM",
  "environment": "staging",
  "status": "passed",
  "decision": "hold",
  "window": {
    "startedAt": "ISO-8601",
    "endedAt": "ISO-8601"
  },
  "evidenceRefs": {
    "endpointEvidence": "artifact:artifacts/mobile-v1/endpoint-evidence/run/summary.json",
    "loadEvidence": "artifact:artifacts/mobile-v1/load-evidence/run/summary.json",
    "uatEvidence": "artifact:artifacts/mobile-v1/uat-evidence/run/summary.json",
    "observabilityEvidence": "artifact:artifacts/mobile-v1/observability-evidence/run/summary.json",
    "canaryEvidence": "artifact:artifacts/mobile-v1/canary-evidence/run/summary.json",
    "webRegressionEvidence": "artifact:artifacts/mobile-v1/web-regression/run/summary.json",
    "nativeDeviceEvidence": "artifact:artifacts/mobile-v1/native-device/run/summary.json",
    "mediaEvidence": "artifact:artifacts/mobile-v1/media/run/summary.json",
    "pushEvidence": "artifact:artifacts/mobile-v1/push/run/summary.json",
    "storageExportEvidence": "artifact:artifacts/mobile-v1/storage-export/run/summary.json",
    "rollbackEvidence": "artifact:artifacts/mobile-v1/rollback/run/summary.json"
  },
  "dodRows": [
    { "id": 1, "status": "passed", "evidenceRefs": ["artifact:artifacts/mobile-v1/release-final/dod-1.json"] }
  ],
  "checks": {
    "allDodRowsPassed": true,
    "sameWindowEvidence": true,
    "webRegressionPassed": true,
    "tenantIsolationPassed": true,
    "auditReadbackPassed": true,
    "loadPassed": true,
    "uatPassed": true,
    "canaryRollbackReady": true,
    "secretsRedacted": true,
    "noGoConditionsAbsent": true
  }
}
```

## Referenced Artifact Contract

The real-manifest path dereferences all 11 exact bundle summaries and all 13 DoD artifact rows inside the repository. Every artifact must be valid JSON, at most 1 MiB, match the manifest `runId`, `environment`, and exact window, report a passed result, and include `approvedBy`. Bundle summaries must also include `tenantAlias`, `roles`, `devices`, `requestIds`, `auditIds`, `redactions`, and `owner`. DoD rows must be unique and their artifact `id` must match the manifest row.

The held template uses structural-only validation and cannot authorize promotion.

## No-Go Conditions

The finalizer rejects missing evidence areas, missing referenced files, invalid or reversed timestamps, cross-run/environment/window evidence, duplicate or contradictory DoD rows, missing approvals, unsafe refs, and artifacts that include bearer tokens, refresh tokens, stream tokens, push tokens, RTSP, MediaMTX, signed URLs, bucket/object keys, local `file://`, raw plate text, private media, provider payloads, raw production payload dumps, `/web-api`, `/api/media`, secrets, or passwords.

Do not mark mobile v1 ready unless the finalizer passes against the real manifest and every referenced evidence artifact is safe, same-window, and approved.
