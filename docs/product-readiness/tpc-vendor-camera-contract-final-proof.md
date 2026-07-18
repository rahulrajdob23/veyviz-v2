# TPC Vendor Camera Contract Final Proof

Date: 2026-07-09

## Scope

Wave 1 Vendor Contract + Camera Identity lane after recovery commit `a92c2e56`.

This proof covers:

- vendor/service-client camera identity contract docs and checklist guardrails;
- alert ingest camera identity enforcement for bare short camera ids;
- recording upload-url short camera id guardrail verification;
- Watchlist match binding behavior when a stable person id is omitted.

No deployment, Terraform, Helm, Cloud Build, kubectl mutation, Docker build/push, DNS, Secret Manager, or runtime configuration change was performed.

## Changes Proven

- Vendor docs now state the authoritative preferred camera identity: `camera.id = topology.cameras[].id`.
- Short `camera.id`/`cameraId` fallback is documented and enforced only with floor/agent context.
- Wrong-tenant camera ids are explicitly denied in the vendor contract.
- Stream and analytics payload docs require `tenant_id`, `agent_id`, and `camera_id`.
- Calibration readiness and AI-rule measurement docs require `registryId`, `cameraId`, `calibrationVersion`, and relevant `geometryId`/`ruleId` identifiers.
- KGF and Pukalakkatt examples use the recovered canonical shapes:
  - KGF: `full-screen-cinemas-ground-cam-03`, short `cam-03` with floor/agent `full-screen-cinemas-ground`.
  - Pukalakkatt: `pukalakkatt-builders-edappally-cam-01`, short `cam-01` with floor/agent `pukalakkatt-builders-edappally`.
- `watchlist_match` without a stable Watchlist person id is unlinked alert evidence only and is not counted as a Watchlist person match.
- Alert local camera cache lookup no longer resolves a bare short `cameraId` alias without `agentId`/`floorId`.

## Focused Verification

Passed:

- `node --test tools\quality\vendor-bible-contract.test.mjs` (`15/15`)
- `node --test tools\quality\vendor-return-checklist.test.mjs` (`13/13`)
- `services/alerts`: `.\node_modules\.bin\jest.cmd --runInBand alert-idempotency.spec.ts` (`19/19`)
- `services/watchlist`: `.\node_modules\.bin\jest.cmd --runInBand watchlist.store.spec.ts` (`20/20`)
- `services/api-gateway`: `.\node_modules\.bin\jest.cmd --runInBand media.service.spec.ts -t "recording upload|short camera id"` (`3` selected tests passed)

Local prerequisites built to satisfy direct workspace Jest module resolution:

- `libs/shared`: `.\node_modules\.bin\tsc.cmd -p tsconfig.build.json`
- `libs/contracts`: `.\node_modules\.bin\tsc.cmd -p tsconfig.build.json`
- `libs/internal-rpc`: `.\node_modules\.bin\tsc.cmd -p tsconfig.build.json`

Notes:

- The direct Jest runs emit existing `ts-jest` warnings about compiling linked workspace `dist/*.js` files while `allowJs` is disabled.
- An initial `pnpm --filter @veyviz/alerts test ...` attempt was blocked by pnpm ignored-build approval policy before tests ran; the accidental `allowBuilds` stub it wrote was removed and is not in the final diff.

## Impact

Runtime impact is limited to alert ingest camera resolution: canonical camera ids still match by `cameras.id`; short `cameraId` alias matching now requires explicit agent/floor context.

Deployment impact: none. Source/docs/tests only. No live rollout was performed.

Rollback impact: revert this lane commit to restore prior bare short-id local-cache behavior and previous vendor prose.
