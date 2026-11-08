# Alerts media producer

New pre-ingest captures supply the canonical `camera.id` when requesting an upload.
Only an existing tenant-scoped Alert may supply that camera implicitly for late media.
Gateway machine authentication, camera admission and media policy remain required.
The owner independently reads the canonical camera, active site and fresh ACTIVE tenant
lifecycle and contends on the retained Alerts workspace fence before reserving a grant.

The configured owner binding selects GCS or S3; requests cannot choose a provider,
binding, bucket, URL, object locator or storage credentials. Native requests include
paired size and canonical base64 MD5. Each grant reserves a unique object key and one
native session. Initialization ambiguity retains that grant for recovery. The GCS
resumable bearer URL is disclosed once to the uploader and is never stored. S3 upload
IDs remain owner-private. Only non-secret descriptors and hashes are persisted.

Ingest supplies `uploadGrantId`, or the original GCS `{bucket,objectKey}` tuple that
must correlate exactly to a persisted owner grant. Native completion verifies the
session, checksum, size, MIME, creation time and version. Grant consumption and the
versioned Alert reference commit in the same owner transaction. Conflicting capture
replays and attempts to replace retained media fail closed. Human metadata carries
the persisted owner reference and actual facts to the protected media proxy. Catalog
paths do not probe storage. NAS, SSD and B2 writes are unsupported by this producer.

Modern purge requires actual terminal provider evidence, native retention clearance,
fresh authorization for this persisted Alerts purge, exact-version deletion and a
separate absence proof before metadata cleanup. S3 abort additionally requires an
actual abort receipt and separate object absence; an abort never implies absence.
The existing workspace transaction deletes confirmed grants and Alerts together.
Legacy reusable PUT grants, incomplete GCS sessions without a terminal receipt,
ambiguous initialization and uncovered historical references remain pending with
their original recovery bindings. No TTL or changed default bucket disposes of them.

Cloud-only selectors: `alert-media-upload-grant.spec.ts` (21 tests),
`alert-media-upload-grant.mongo.spec.ts` (16 actual replica-set tests),
`app.service.media-provider.spec.ts` (7), `media-owner.service.spec.ts` (3),
`incident-list-projection.spec.ts` (7, including retained provider projection).
The Mongo selector requires `ALERTS_INTEGRATION_MONGO_URI` for an isolated transactional
fixture and must not be counted as qualified when skipped. Source prepared; execution
and deployed machine-to-human media proof remain separate acceptance steps.
