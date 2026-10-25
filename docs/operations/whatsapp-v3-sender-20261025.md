# Alerts WhatsApp v3 sender

## Contract and scope

New Meta deliveries use `veyviz_alerts_v3`, language `en_US`, template ID `1127978083080981`. The verified Meta definition is approved Utility, with an IMAGE header, BODY fields Event, Camera, Area, Site, Time, footer unchanged, and a Static URL button opening `https://staging.veyviz.com/en/alerts`.

No WhatsApp message is authorized by this task. Mock provider responses prove payload construction only. A previous direct Graph acceptance is not handset-delivery evidence.

## Dynamic button: external blocker

The first configuration request was refused because Meta requires an IMAGE review example. After Astra review, the same existing review sample was uploaded through Meta's documented resumable-upload API; its SHA-256 is `70b6acca43e276d860a888c5aadaf0b9fa5e66a8eea959643e7ce2249cc78d7c` (9,987 bytes).

The corrected edit was refused with HTTP 400, code 100, subcode 2388124: an active template can be edited only once in 24 hours. The subsequent read confirmed the original Static button, APPROVED status, Utility category and unchanged nonbutton contract. Do not claim Dynamic is active or keep submitting edits during that restriction. A preparation job with an incorrect sample-host guard was cancelled before its first step; it had no provider effects.

Required future definition: `https://staging.veyviz.com/{{1}}`. After Meta accepts that edit and approves it, the sender mapping must include that exact URL definition. Its per-send text parameter is the suffix, for example `en/alerts?alertId=<id>&siteId=<site>`, not the full URL. Do not append another BODY field. Never deploy a Dynamic mapping while Meta's template is Static or awaiting approval.

Provider evidence, privately retained with immutable GCS generations:

- Live template read: `1ef2ae1d-2726-4125-af11-5d8efcce6f18`.
- Missing-example refusal: `ef4a1208-dc5f-4a2a-826d-855a05394c91`.
- Corrected request and edit-limit refusal: `faa1bfc1-7230-4cbf-9a0e-210723ea3a57`.
- Local originals: `artifacts/notification-report-readability-20261025/live-status-fix/wa-v3-cta-corrected-r2-originals/`.
- GCS: `gs://veyviz-staging-release-evidence/notification-report-readability-20261025/whatsapp-v3-cta-corrected/faa1bfc1-7230-4cbf-9a0e-210723ea3a57/read-proof/`.

## Configuration and compatibility

`services/alerts/src/notification.service.ts` reads `ALERTS_WHATSAPP_APPROVED_TEMPLATES`. The captured deployed Alerts configuration has no such override; the existing chart does not wire this setting. This release therefore uses the verified v3 default through the Alerts image only and preserves every deployed ConfigMap/value/secret.

The existing optional JSON mapping remains authoritative when supplied. Keys are operator locales (`en`, `ar`); the provider-language field is separate (`en_US`). Example after Dynamic approval:

```json
{"en":{"approved":true,"name":"veyviz_alerts_v3","version":"v3","language":"en_US","bodyParameters":["eventType","cameraName","location","siteName","timestamp"],"urlButtonIndex":"0","urlButtonUrl":"https://staging.veyviz.com/{{1}}"}}
```

With a Static URL, the sender omits send-time button parameters. With a Dynamic definition, it verifies HTTPS, same origin and matching prefix, then freezes the suffix with the queued payload. Older mappings without the URL definition retain their existing behavior. Already-queued v2 payloads retain v2/en, parameters and legacy adapter behavior. Recipient selection, image upload, outbox, retries, idempotency and callback handlers are unchanged.

## Release status

Release ownership was explicitly handed to Root by the active Alerts owner at staging revision 224. The build source preserves the deployed Alerts workspace and overlays only the two reviewed notification files. The authoritative master carries the sender change; the preserved runtime source is separately pushed as `codex/alerts-whatsapp-v3-source-r2-20261025` (`573e227eca6aaf73f0d0ed90b731c391d0a52fec`). Do not build Alerts directly from the older master Alerts tree and accidentally remove deployed workspace functionality.

Cloud qualification:

- Sender, replay, outbox and signed-callback checks: `aaaded34-b2fa-4580-bcc4-7f4aa48c9f2e`, SUCCESS, 125 passed across five suites. Five pre-existing Arabic assertions remain explicitly skipped; no Arabic acceptance is claimed.
- Exact Alerts release profile: `02f18c6a-39a0-4e6f-88d0-7ed78a6884b8`, SUCCESS, 10 passed.
- Alerts image: `d6e20a28-5162-4f39-b75f-802ed70c7c1a`, SUCCESS, `sha256:c73a12ee3278d27c3b8ec7a5ac0b63c5a182ebf185603a8a0cd23681e543e38c`.
- Full revision-224 baseline: `a235e1f4-7c52-4310-b823-87fb60942d4f`, SUCCESS, 103 retained originals.
- Canonical Alerts-only release: `c6edac32-f877-4a39-8547-eace7fe69159` (global), SUCCESS, staging revision **225**, one waited 30-minute-budget Helm dispatch. Its postproof binds the current render, controller identities and protected workloads, preserves chart semantics/settings, and records zero provider sends. The release retained 149 generation-verified originals.
- Actual ready-container proof: `4c409f71-3258-4b6c-b5e7-ceebb8b91afa`, SUCCESS. Ready Pod ownership and image digest match the qualified image. The compiled sender constructs v3/en_US, IMAGE plus five BODY parameters in the exact required order, preserves the recipient/frozen payload and omits a Static button parameter. Transport was mocked with outbound provider networking blocked after the read-only template GET; no outbox row was created and no media/message was sent. Live Meta still returned APPROVED Utility, Static.
- Existing `tools/quality/runtime-slo-security-check.mjs`: `1cc29127-349f-4c86-a355-d809536a73d0`, SUCCESS, all five checks passed. Gateway health/deep-health and login returned 200; the BFF browser request was denied with 403 and a query-token request with 400. Human sign-in/protected-route browser journeys were not rerun for this notification-only image change; Web, Gateway and authentication settings were preserved by the release guard.

Final local originals are under `artifacts/notification-report-readability-20261025/live-status-fix/{wa-v3-release-originals,wa-v3-runtime-proof-originals,wa-v3-smoke-originals}/`. Runtime proof was observed at `2026-10-25T12:28:12.808Z`. This establishes the deployed payload contract, **not handset delivery**. Fresh user authorization is required before any delivery canary; use the Alerts outbox and signed callback tracking rather than a direct Graph message.

The first source's compile failure is retained; its unreachable Meta fallback was removed without changing AiSensy's field order or queued-v2 delivery behavior. The superseded duplicate feature-check job was cancelled without provider effects.

If rollback is needed, use the same narrow Alerts-image-only flow with a fresh actual baseline and the previously qualified Alerts image `sha256:b04bdd180d4e6b52c4fceb8e4a05c2a021429866058a6abbce3f0fce63bf2c19`. Preserve the other workloads and settings; do not undo unrelated releases or change Meta category/content as a rollback substitute.

No connector-bundle changes, peer-policy restoration, Reports changes, recipient edits or message sends are included.
