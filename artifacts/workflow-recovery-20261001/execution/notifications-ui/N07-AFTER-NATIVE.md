# N07 native evidence repair proof

Actual after execution EXIT0: all 17 original checks pass. Receipt `N07-evidence-after-native-2026-10-03T01-20-18.093Z-aff7d6c5-5d27-488f-9a3c-6388eac4b085.json` SHA256 `d3293e57c7bd6a8ab4ee97b324a819d04aa7746493d3d5f8a09b90f6cc9521f9`. UUID database `n07_evidence_aff7d6c55d27488f9a3c6388eac4b085` retained. All owned resources closed.

Missing, expired403, non-JPEG PNG, oversized advertised/streamed evidence, malformed claimed-JPEG signature, upload500 failure, and valid JPEG traverse the actual Meta adapter, multipart protocol, outbox, and Mongo. Two recipients each: bad evidence yields explicit rejected retry/terminal states; provider upload500 never sends a message; valid JPEG produces two accepted/submitted messages using returned media IDs. No delivered/read claim.

Native SMTP sends two text-only submissions for missing, expired, oversized, and malformed JPEG evidence. Real receiver MIME proves both malformed JPEG recipients have `attachment:false`, `corruptBytesAttached:false`, `text:true`; original baseline had both corruption flags true. Valid PNG/JPEG attachments remain present. All fourteen SMTP submissions are capped local protocol acceptance inputs, not real deliveries.

Separate fresh-process receipt `N07-after-independent-cold-2026-10-03T01-20-33.337Z.json` SHA256 `752bbb4cea72b473d25a5be2bff823d868114f39cdc4b5a05f67a4ff7f6dfb67` verifies whole exact 30 native jobs / 30 attempts SHA `6b31854eed13aec20031d4a2c7b441e98ee3f047352d2771f3d150ce1ed4ffde`. Both malformed JPEG SMTP jobs retain accepted/submitted text fallback with attachmentCount0. In-process independent cold native customer views match every per-recipient outcome.

Captured native log output contains neither the synthetic token nor private storage marker. Combined stdout/stderr runtime log was separately checked for marker absence. Native outgoing Meta messages and SMTP MIME contain no raw private-storage marker; provider URLs/media inputs are process-only synthetic protocol seams, not real private storage access.

Product repair: only NotificationService/spec, adding the existing Meta FF D8 FF signature rule to shared snapshot fetch before attachment return. Existing fallback, Meta error classification, limits, and PNG/WebP email support are preserved. Notification42 + replay4 focused checks pass; root canonical Alerts build passes. Current 17 loaded source/dist pairs stay fresh and byte-stable; only the reviewed NotificationService source/dist pair advances from baseline.

The first after-run kept SMTP jobs queued at attempt0 because the finite fixture omitted the Nest poller lifecycle. Its receipt, driver, and pins remain immutable. The corrected fixture explicitly invokes actual supported `processDueJobs()` while idle, without fake completion or clock changes. This proves evidence behavior, not autonomous scheduling/cadence.

After driver SHA `c38fa765b32409a71188b25aa06208f6319bc7700923fa0f5e881a307bebacce`; manifest SHA `12b5f1a1f6fd83d1fcd6e81c3d34e94bfe28cf11f1dc8a2f15a6d5d28a91b8c5`. Product service/spec remain frozen at `130fda99bfd742c331ad1c633bd8852a407b836ce49471999479908341577330` / `22225ad1e0183115ac8c12753757176d9bb3b5654cb1c508cc2729e4003b44f2`.

Signature validation is not full arbitrary image decoding. No real vendor, inbox/handset, source Alert creation, live OIDC/mTLS, autonomous retry, deployment, or external send is claimed. Original failure receipts and before bytes remain retained.

Commands:

`rtk proxy node artifacts/workflow-recovery-20261001/execution/notifications-ui/N07-evidence-after-native.cjs`

`rtk proxy node artifacts/workflow-recovery-20261001/execution/notifications-ui/N07-after-independent-cold.cjs N07-evidence-after-native-2026-10-03T01-20-18.093Z-aff7d6c5-5d27-488f-9a3c-6388eac4b085.json`
