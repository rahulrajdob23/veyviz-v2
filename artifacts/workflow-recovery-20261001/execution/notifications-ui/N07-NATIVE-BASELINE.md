# N07 native evidence baseline

Receipt `N07-evidence-native-2026-10-03T01-07-53.107Z-d73f5e40-a2cc-4f0d-8d53-4c5a139b6b8f.json`: EXIT1, 16 of 17 checks pass. One product failure is preserved: actual SMTP accepted invalid JPEG bytes as a JPEG attachment for two recipients. Native outbox/customer rows report submitted with attachmentCount1. Both native receiver MIME observations show `corruptBytesAttached:true`. All owned resources closed and 17 loaded source/dist pairs unchanged.

Actual Meta adapter/outbox cases cover missing URL, expired403, valid non-JPEG PNG, oversized advertised length, oversized actual streamed body, corrupt MIME-labeled JPEG, native media-upload500 response, and real valid JPEG. Two recipients per case: failures are rejected/retry_scheduled or retry_dead, with no provider message effect; valid JPEG uses native multipart upload and media-ID template routing, accepted/submitted only. Media-upload500 never sends a message. No delivered/read claim.

Actual SMTP cases cover missing URL and expired/oversized evidence text fallback; valid PNG/JPEG remain attached. The corrupt JPEG case violates the unchanged golden requiring text fallback or explicit failure. Native `fetchSnapshotAttachment` trusts JPEG MIME without the existing Meta byte signature check; it returns the invalid buffer to `sendEmail`, which marks snapshot attached and queues it. No fake owner response or completed row is used.

Separate fresh-process `N07-independent-cold-2026-10-03T01-10-35.418Z.json` verifies whole original 30 jobs / 30 attempts SHA `0e0992263f63a12ee69bb467e1425555fe50c9a7e9c6edfcb6dcec518aaa7b42`, including both corrupt-JPEG submitted jobs. Native customer proof equals in-process cold owner reads. Synthetic private storage marker and token are absent from captured logs; outgoing native Meta message payloads and SMTP MIME contain no raw private-storage marker. Raw retained job payload URLs are synthetic non-existent fixture inputs, not real private-storage credentials.

Minimum proposed lease: only `services/alerts/src/notification.service.ts` and adjacent spec. Put the existing Meta JPEG prefix check (FF D8 FF) in shared `fetchSnapshotAttachment` before returning a JPEG. Invalid JPEG follows existing undefined/text fallback, preserving real PNG/WebP email support, Meta JPEG-only policy, existing validation/limits, and error classification. No general media decoder or new dependency is proposed. This proves the observed malformed signature case; full arbitrary image decoding is a separate limit.

Before bytes are saved in `N07-source-before/`. Service SHA `25073e2abde10b5cfdc7c5ba66c8ebbf0b77e91c6c6a6e1c47107bd52531e51a`; spec SHA `8f94ca94aaaf97c81755ce347f36d1d4320196bcae69c31cfea7b373e4b1ef34`. No product edits yet.

Synthetic AlertEvent, evidence responses, and vendor acceptance/failure inputs are declared seams. HTTP/SMTP effects are capped loopback only (two valid Meta messages; fourteen native SMTP submissions). No real vendor sends, inbox/handset, OIDC/mTLS, source Alert creation, deployment, or family completion is claimed. Fixtures retained.

The initial independent cold reader's guessed collection names failed; its exact before copy remains. It now reads actual schema collections `notification_delivery_jobs` / `notification_delivery_attempts`, preserving whole-row golden checks.
