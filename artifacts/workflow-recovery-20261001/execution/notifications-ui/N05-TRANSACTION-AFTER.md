# N05 native rejected-batch recovery

The original native baseline remains immutable. A globally signed batch with valid A/read followed by B-message/A-recipient returned 503 after A changed. Its before/after raw-row hashes differed; the separate baseline cold reader confirmed the committed partial write. A legitimate B-message/B-recipient callback remains accepted: tenant association comes from stored provider-message and recipient identity, not an invented body tenant.

The four-file repair keeps singleton processing unchanged. Verified batches with two or more statuses run existing association reads and existing rank/CAS writes in one Mongo transaction. Every lookup and write receives the session. Missing, ambiguous or not-ready members abort. Transaction failure returns a sanitized retryable 503 without a nonatomic fallback. No new inbox/model/schema/provider/Gateway contract was added.

Focused controller/outbox/verifier checks: **3 suites / 47 checks passed** in `N05-transaction-focused.log`. Root canonical Alerts build exited 0 in `N05-transaction-alerts-runtime-build.log`. Exact before bytes are in `N05-source-before/`; the narrow before-relative patch is `N05-transaction-source.patch` (SHA256 `5eb0c45a4f271ada1bfb54e78aefb41dbcc7e337fa5b8de2905b0f8ffbe23ece`). Frozen source/spec hashes are in `N05-source-frozen.json`.

Actual runtime: **EXIT0, eleven groups passed**. Receipt `N05-meta-callback-transaction-after-2026-10-03T00-14-11.985Z-f7596c70-a6c5-4ff3-960a-8e7c41d34d7c.json` (SHA256 `a731ec9c3b663b7bf59489d62cc78ac8f0ac55a0c69ff07a43938f2e7a4b4c70`). Database `n05_tx_f7596c70a6c54ff3960a8e7c41d34d7c` is retained. All 56 native source/dist pairs remained fresh and byte-identical before/final. Only the reviewed controller/outbox pairs advanced from the original manifest; preparation rejects other pin changes.

- Original signature/tamper/phone/association/raw-body/own-tenant/replay/cold/private-log controls passed unchanged.
- Static rejected mixed batch returned 503 with whole rows exactly unchanged (`033dc4ce36a5f1cf5cce96cd9d9a1d0def2fe63d4f805fc9bde9596988cbafec`).
- A timing-only barrier after actual first CAS invoked supported `retryForTenant` through an independent native owner/connection for a later failed job. Retry modified one row and cleared its provider association. Native Mongo retried the write conflict (first actual CAS executed twice); the callback then returned 503. Whole rows equaled the independent **retry-only** snapshot (`2fa5f04e95bcf147502209908ccb2bca25c2e9ff09c0664853088190ff8b1433`). Callback A remained unchanged.
- A valid A/B global batch committed both read states. Identical replay and regressive batch produced no row changes; exact cold jobs/attempts remained three each.
- Physically closing only the owned writer MongoClient caused batch 503 without any durable fallback. Independent cold rows remained exact (`6e7ab0c7b42a0ded62b604595f9618aa058ba2f5d1a0ca3c1a096fa81f7a642d`).
- Eighteen normal native Gateway/Alerts processing logs contained no process-only secret, verify token, provider token, private body marker or full recipient canary. Only absence booleans/log digest were persisted.

Separate fresh-process readonly cold verification **EXIT0**: `N05-transaction-independent-cold-2026-10-03T00-15-36.797Z.json`. Native delivery reads returned A/read, B/read, retry/queued; the queued row retained retry payload and lacked old providerMessageId. All three jobs/attempts exactly matched the final raw digest before and after native reads. All resources closed; fixtures retained.

Runnable commands from repository root:

```powershell
rtk proxy node artifacts/workflow-recovery-20261001/execution/notifications-ui/N05-meta-callback-transaction-after.cjs
rtk proxy node artifacts/workflow-recovery-20261001/execution/notifications-ui/N05-transaction-independent-cold.cjs
```

After driver SHA256 `4369b508264df4f4047535925faa748a13452a6f0ce2ea6aa879ad3cf75ed40a`; pins SHA256 `4722b6914f139ad47b01c7ad4bd9860a2586663bd448e2bc6a1d653656ae59e5`. These are retained execution receipts, not instructions to rerun unchanged evidence.

Limits: provider acceptance/callback bodies are protocol input fixtures. Native Meta image validation/multipart/template parsing and owner HTTP/RPC/Mongo behavior are actual; only exact external provider/storage fetches redirect to capped loopback sinks (three messages/media/snapshots). No real WhatsApp/email, handset delivery, deployment, human login or mTLS claim. The transaction fault is an owned closed-client startup outage, not replica-set failover. No durable callback inbox/retention expansion is claimed.
