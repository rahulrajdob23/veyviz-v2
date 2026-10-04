# N05 raw callback association proof and rejected-batch gap

Saved matrix N05: bad signature, body tamper, wrong phone identity and cross-tenant provider ID must reject without state change; validate raw request bytes and keep secret/body private data out of logs.

Actual native execution EXIT1: `N05-meta-callback-connected-owner-2026-10-02T23-54-42.851Z-079a5d8b-4773-4f0d-a2be-133e48bcecda.json`, SHA256 `702b9bd1fba4ff0c0b35ecbe4c550b6b742725858e6bb2e1415335eaa54af738`. Six core groups passed; the final mixed-association batch failed the unchanged-state oracle. Fifty-six actual loaded native source/dist pairs remain identical between start and finish. All native owners, Mongo connections and capped loopback sink closed. UUID fixtures are retained.

Original `meta-callback-connected-owner.cjs` is unchanged. The new clone adapts only fixtures/oracles, uses dynamic ports, and seals native service/shared files actually loaded; no LPR product source is loaded or globally repinned. Process-only random HMAC/verify/provider credentials and body canary are never written. Normal native Gateway/Alerts logging is captured in memory rather than disabled; proof records only booleans, count and digest.

Run from repository root:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/notifications-ui/N05-meta-callback-connected-owner.cjs
```

Exact frozen clone SHA256 `25e4c61535a01b8e94ad78271ebf30ac7c0a731292204dc7f6d22037f81f2615`; pins SHA256 `2e55f5db8fa0f31990c36e91180813e78aec2c74d8f58a568f3045b219877b75`. Native Mongo replica set at51469 required; no build or other runtime startup. Ninety-second watchdog, five-second HTTP request deadline. Native Meta template/image/multipart handling is retained; only external storage/Meta fetch targets are redirected to capped loopback transport. There are exactly two message submissions, two media uploads and two snapshot reads. No external vendor request, WhatsApp/email, staging mutation or deployment.

## Actual contract and tenant oracle

Gateway `api/alerts/meta-webhook.controller.ts` checks bounded raw Buffer/signature, then forwards base64 raw bytes plus signature through native internal contract/TCP. Alerts `services/meta-delivery-callback.ts` verifies HMAC over those exact bytes, validates schema/timestamps and the configured global phone ID. The callback has no trusted tenant field. `DeliveryOutboxService.recordMetaProviderCallback` resolves a unique stored Meta/WhatsApp message ID plus recipient hash, excluding dry-run jobs; zero/multiple matching rows503 rather than fabricated acceptance. Existing callback forward-state/CAS rules remain authoritative.

Both actual native jobs use the same configured provider phone but different tenant recipients. Globally signed B-message/B-recipient callback is legitimately B-owned, not an attack. Malicious mixes B-message/A-recipient and A-message/B-recipient have no exact stored association and must refuse. No caller body-tenant rule was invented.

## Observed controls

- Bad HMAC, signed-byte tamper and wrong configured phone each403: all two-tenant jobs/attempts exact unchanged.
- Both malicious cross-tenant mixes, unknown message and unknown recipient each503: all jobs/attempts exact unchanged.
- Absent raw bytes, signed malformed JSON and missing signature each400: all jobs/attempts exact unchanged.
- Valid global own-B then own-A callbacks200 update only their exact native job; exact replay200 leaves the whole snapshot unchanged.
- Independent fresh native Mongo/outbox owner reads exact two jobs/two attempts and each tenant delivered state; no extra send.
- Fifteen normal native log records through those controls contain no HMAC secret, verify token, provider token, raw-body private canary or full private recipient. Each absence boolean is true; raw logs and secret values were not persisted.

## Actual rejected-batch partial write

Last signed body has two statuses: valid A read first, then B message ID with A recipient. Raw signature/phone/schema verification succeeds. Native controller applies the first status, then the second association fails503. The request is rejected while A advanced delivered→read; B remains delivered. This is a partial valid-sibling write in a rejected request, not arbitrary unauthorized mutation of tenant B.

Whole before digest `f8d76d0e9e3b361527fa4d06836769c13379a0b7ffb747b294b5c472311032b2`; after digest `57ae62803edf6226134742ccd4185001d5660dc16acd7d43892a960c1e8a2a03`. The fixture captures that observation before asserting unchanged, then freezes failure. Product source was not edited.

Independent postfailure read EXIT0: `N05-meta-callback-postfailure-cold-2026-10-02T23-56-35.126Z.json`. Recreated native owner returns A read/B delivered; all two jobs/two attempts match the failed receipt's exact after digest. Read-only operation leaves those raw records unchanged and invokes no callback/provider. Runnable `N05-meta-callback-cold-read.cjs` is restricted to that dedicated retained UUID database.

## Minimum proposed lease and uncertainty

Requested only `services/alerts/src/domains/meta-delivery-callback.controller.ts` and adjacent spec, plus `services/alerts/src/services/delivery-outbox.service.ts` and adjacent spec. Controller should validate the entire verified batch's stored association/ambiguity before the existing apply loop. Outbox validation must reuse the exact native provider/channel/message/recipient/dry-run predicates; legitimate globally signed own-B/A and empty accepted0 remain unchanged. No model, shared schema, Gateway, provider or across-provider transaction rewrite is proposed.

Read-only prevalidation suffices for the captured static malicious-association batch. It cannot guarantee atomicity under an association-changing race: supported `retryForTenant`204–240 and `resendForTenant`312–375 clear providerMessageId; provider-failure recovery also clears it. A later association can therefore disappear after prevalidation but after an earlier sibling commit. If the same whole-request unchanged oracle includes that race, a Meta-only Mongo transaction around batch reads/current CAS writes is required. Otherwise record that uncertainty rather than claim full atomicity. Recommended next native barrier uses supported owner retry, never a fabricated association/result. Await root contract/lease choice before source edits.

Direct named Jev advisory selected batch_atomicity0.67, insufficient0.23, complete0.10, cross_tenant_write0; confidence0.56. It does not waive the actual failure or decide acceptance. The source controller's per-status loop and independent native data establish the observed gap.

Frozen source anchors: controller `2ab2b1a513aafcf8a3f77971ced734ee871390af7cd7a3df9a348ae8b515c228`; controller spec `62b9880dc92a329b000b7f0e506cef5cd6d2cfb47e6991920c65c9122b6926d2`; outbox `7c8f455b8c333a01ccec51087d6b450942efa031f2e1e3dd26c0f1865fb688a8`; outbox spec `df2256f89529d5754010a3df67e67a994a09379275682e5de97a9fddf618b9a8`. No source/build changes in this lane.
