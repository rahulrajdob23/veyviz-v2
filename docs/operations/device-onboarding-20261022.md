# Device onboarding — 22 October 2026

Scope: staging site → floor → zone → camera → device mappings → enrollment download. The connector bundle is excluded. Real camera playback is the operator's next test, not an observed result here.

## Observed staging results

- Tenant `realmtesting`, authorized Admin, `https://staging.veyviz.com`.
- Site `setup-proof-20261022` / Device Setup Proof persisted after refresh and a separate read. Reporting timezone `Europe/London`, reporting day start 07:00. Header displays `realmtesting`; timezone examples include UK/London and UAE/Dubai.
- Floor `setup-floor-20261022` / Device Setup Floor and Setup Zone saved under the test site.
- Camera `TEST — NO REAL CAMERA`, source ID `setup-cam-01`, saved and reloaded under that floor/zone. Source `rtsp://camera-fixture.invalid/test` is deliberately nonfunctional and contains no credentials. AI_HD is disabled; card correctly awaits a connector.
- Approved device `setup-device-20261022` is Active. Floor mapping persisted. Exact source-camera mapping persisted across a fresh sign-in. Combined floor+camera lookup returned that device with status active.
- Actual browser enrollment download was 2,192 bytes. Parsed file contained tenant `realmtesting`, the exact device, mapped agent `setup-floor-20261022`, and camera `{cameraId: setup-cam-01, agentId: setup-floor-20261022, siteId: setup-proof-20261022}`. Token and CA certificate were present. TTL 10 minutes; expires `2026-10-22T08:43:45.947Z`. This file is an expiring test artifact, not a reusable credential.
- Download SHA-256 `b56641a0d30bf2dfe3d64244c4c127076b6f38a4a00b10fc489b336ee0e2b7c8`. Raw enrollment JSON remains outside Git. Redacted actual proof and screenshots: `artifacts/product-audit-fixes-20261022/device-onboarding/`.

The initial observations above preceded the final three-image release. The post-release results below supersede the earlier pending release status. Neither set proves a real camera stream, HD/AI_HD playback, connector consumption, broader authorization variants, all eleven audit findings or any complete acceptance family.

## Release custody

- Main source: `E:/vw/veyviz-mobile-app-v2`, branch `codex/staging-acceptance-20261011`.
- Deployed IAM revision196: canonical Cloud Build `3bcbf0df-286b-4d99-8888-5d332b388437`, SUCCESS.
- Final Topology image: isolated source `740536f5a66ea037b800c2683d56697033ba894a`; build `b65c7fc7-ca2d-4411-bd89-bbe92cb9ed0f`; digest `sha256:8cccd496e11a28bb82b55a41d42039b6566363ff36caadd8d708bc1e6bc694d1`. The held archive changes are excluded.
- Final Gateway image: source `4bafc5ee2e9571a9fb33e83b9648b53437b80e42`; build `548c8efa-982a-49a4-8d4e-97ab2ad1c789`; digest `sha256:fb066a5f68c75173d50d12427affb1725c93110ae3af60f8d588965da675fee5`.
- Final Web image: same source4baf; build `3952e27f-eb0b-4f77-90b2-0014073368d6`; digest `sha256:bbf884952d0d5aa39af4861c39f38172abf8b4b7c837489369f3c54b577c3f77`.
- Fixed three-image release control source `0d38deabe43ee768a7b9e91e37353e0a0742c5e6` pushed. Native Cloud qualification `dedc783a-c992-4b05-a5c4-c3b9e018bec6` SUCCESS; all120 Python tests and435 Node fixtures passed.
- Read-only Cloud capture `b945deae-ebab-43da-8b86-74868cd44802` SUCCESS: revision196 deployed, all35 controller identities retained, values/manifest/hooks identical to post196. The only changed controller-template annotation is VerneMQ's `runtime.veyviz.com/expected-acl-hash`, owned by `runtime-config-controller`, updated08:26:52Z following approved camera mapping. Original and refreshed snapshots retained separately.
- Canonical combined job `54720af5-36a8-48c5-9273-e546e1688b8c` SUCCESS. Actual Helm197 deployed; exactly one upgrade,30-minute waited timeout with rollback. Helm returned08:53:23Z; postproof passed08:54:28Z. The full35-controller/chart/render/settings/protected-object/no-send proof passed, including the Topology Drawing capability and endpoints.

Private release inputs and original provider receipts: `artifacts/operator-label-fixes-20261020/resume-20261022/priority-setup-runtime/three-image-bundle/`. Previous196 images/chart remain the narrow rollback references; use the canonical Cloud/Helm route and a fresh actual baseline for another release.

## Final post-release checks

- Actual ready/updated replicas on intended digests: Topology2/2, Gateway core1/1, Gateway alerts1/1, Web1/1. IAM's deployed196 image remains unchanged. Safe convergence record: `proof/deployment-convergence.safe.json` in the release evidence directory.
- Real browser sign-in to `realmtesting` completed through the deployed Web/Gateway. Sites, floor, zone and camera were read back. Site timezone/client name remained correct.
- Exact floor+source-camera lookup returned `setup-device-20261022`, active. Device floor and camera grants persisted.
- A fresh enrollment file was generated and actually downloaded after197. Exact tenant/device/single floor/single source-camera/site were independently parsed from disk; token and CA certificate present.2,192bytes; SHA-256 `e4be566390faf9f856b5ad1068ea9ad6f347fc391d77a0f316b66258d5eda862`; expires `2026-10-22T09:08:03.578Z` (14:38:03 IST). This is a short-lived synthetic test package, not the operator's real-camera enrollment.
- Saved the test camera through the deployed edit path and reloaded it. Source camera ID, floor, site, zone and source address remained identical. AI_HD remains disabled/published and SD awaits a connector, as expected for the invalid test address. Before/after browser observations retained under `device-onboarding/revision197-camera-edit.*`; screenshot `revision197-camera-persisted.png`.
- Cloud `0626add8-c1da-41a1-8610-5fc23feebf1a` SUCCESS: existing `node tools/quality/runtime-slo-security-check.mjs --json` passed5/5 against staging. Health200/214ms; deep health200/151ms; login200/67ms; unauthenticated browser registry403/15ms; query-token rejection400/92ms. All three steps passed and original result JSON retained. One earlier smoke request was rejected before job creation for an unused substitution; its original rejection remains preserved separately.

The product setup/mapping/enrollment path is ready for the operator's real-camera test. Enter the real source address, map its source ID and floor to the intended device, and generate a fresh package when ready to use it. The connector bundle was neither inspected nor modified. Actual SD/HD/AI_HD streaming remains the real-hardware test; no result is claimed for those streams here. Full auth-entry/protected-route matrices and broader audit/acceptance programme remain outside this bounded handoff.
