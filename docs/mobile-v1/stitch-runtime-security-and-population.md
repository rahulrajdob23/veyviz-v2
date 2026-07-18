# Stitch Runtime Security And BFF Population

Historical client/design record only. It does not prove BFF population because the immutable backend has no Mobile BFF implementation.

Status: locally implemented and verified; real tenant/device evidence remains pending.

## RCA

The first Android proof showed the exact Stitch layouts, but it did not prove real mobile data population. `MobileScreenStateRuntime` fetched and sanitized `/api/mobile/v1` responses, while `buildScreenStateBridgeScript` only published an event and global object. The exported HTML had no consumer for either one, so its placeholder text remained visible.

The original host also loaded executable HTML from a configurable HTTP origin, exposed the entire recursively scrubbed BFF object to that JavaScript realm, derived actions from visible text, trusted all WebView origins, and allowed a late screen request to replace current selection state.

## Implemented Boundary

- Original files under `apps/web/public/mobile-preview/stitch` remain unchanged and hash-manifested.
- `tools/mobile/generate-sanitized-stitch-runtime.mjs` derives 22 bundled runtime HTML assets with compiled Tailwind CSS, no source scripts, no inline handlers, neutralized links, and a restrictive CSP.
- Native HTML screens use the generated in-bundle runtime map. They do not fetch executable Stitch HTML from the preview server.
- The native host converts BFF state into bounded, screen-specific display bindings. The WebView receives only those display strings plus non-sensitive status metadata, never the original BFF object, tokens, request id, media/storage references, or arbitrary unknown fields.
- Bindings update fixed native-owned selectors or exact static anchors using `textContent`; they do not add, remove, or reorder body content.
- Navigation actions are tagged with stable `data-veyviz-action` identities before any dynamic text is applied. Click handling does not derive an action from hydrated text.
- WebView top-level navigation is restricted to the current exact asset; wildcard origins, mixed content, file access, DOM storage, popups, and JavaScript-created windows are disabled.
- Ordered camera, recording, alert, and LNPR selections are held natively and bound to monotonic screen generations. Late generations and resource/context confusion fail closed.

## Mobile Population Order

- Dashboard: critical alerts, offline/degraded counts, incidents, quick live labels, and masked LNPR hits.
- Live: backend-provided Needs Attention/pinned/recent shortcuts in the first existing rail, followed by the stable site/floor/zone camera order.
- Alerts: bounded severity counts and three existing alert slots.
- LNPR: bounded visit slots with masked plates and backend authority state.
- Recordings: bounded recording slots with camera, scope, time, and export/playback state.

No client-side business priority is invented. The host preserves the BFF order and only projects it into the fixed Stitch slots.

## Verification

```text
pnpm run check:mobile-v1:stitch-runtime
pnpm --filter @veyviz/mobile test
pnpm run check:mobile-v1:native-screen-bridge
node tools/mobile/capture-stitch-bff-population.mjs
```

The capture harness compares key source and bundled-runtime geometry before writing the final screenshots. Current proof reports 19 Dashboard bindings, 10 Live bindings, 16 Alert bindings, 13 LNPR bindings, and 13 Recording bindings with equivalent body/header/main/bottom-nav/section/article structure.

Proof screenshots: `artifacts/screens/stitch-bff-populated/`.

The hardened embedded Android proof also passed `assembleRelease`, installed on `emulator-5554`, and launched A02 from the bundled runtime. The proof APK is `artifacts/mobile-v1/native-device/run/veyviz-mobile-v1-hardened-embedded-release-proof-20260710.apk` (SHA-256 `800ae9ed7da067d10d29949b413deea7597d1907c672b302b2093f9aa7ac8372`). It is debug-signed for local proof, not production store signing.

## Remaining Live Proof

Real OIDC users, devices, camera/WHEP playback, push providers, private export storage, pilot-volume load, UAT, canary, and rollback evidence remain release blockers. The representative BFF data used by the screenshot harness is test evidence only and is not compiled into production app state.
