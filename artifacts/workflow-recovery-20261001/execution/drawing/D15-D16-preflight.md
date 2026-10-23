# D15/D16 preflight — 2026-10-03

Matrix: D15 requires edit during in-flight save, response, then navigation/reload with dirty edits protected; D16 requires distinct before-commit and after-commit connection loss, stable retry, owner readback and no duplicate active rules.

Current source: `apps/web/components/drawing/VideoCanvasOverlay.tsx:1465-1478` captures camera epoch, request ID and edit generation; `:3495-3534` applies save response only for current request and clears dirty only if generation is unchanged. `:2472-2502` installs native `beforeunload` plus capture-phase same-tab `a[href]` confirmation. It does not show a Next router transition hook. `apps/web/lib/calibration/camera-calibration-client.ts:23-40` persists pending publication only; draft save is direct PUT at `:65-75`, with no saved draft recovery cache found.

Reuse accepted D14 receipt `execution/drawing/drawing-d14-2026-10-03T07-14-55.709Z-c3df8470-62b0-4896-a56a-dc636c852c74.json` and helper `apps/web/tests/e2e/drawing-d14-delayed-owner-response-connected-owner.spec.ts:45-60,112-129`: arm/wait/release actual owner save, cold-read before reply, then verify UI/dirty state and owner. Extend with same-camera edit and actual Next-Link/reload guard for D15; D16 needs separate precommit drop and postcommit lost-response/retry/readback gates. Neither family is proved by D14.
