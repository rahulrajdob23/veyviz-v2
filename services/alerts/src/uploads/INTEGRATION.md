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
Durable `completing` and `aborting` CAS states serialize native mutations across
workers. A timed-out request stays unknown; later attempts reconcile read-only and
never restart Complete or race it with Abort based on a local lease or expiry.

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
Before any physical preparation, fresh purge authorization commits `purgeStartedAt`
on the existing retained workspace row. New captures, enrollment and provider begin
then fail closed. The actual prepared-operation owner must drain under that same fence
before storage cleanup starts. Already admitted provider returns, explicit abort and
exact pin-release acknowledgements may settle during quiesce without dispatching new
work. The final `purgedAt` tombstone rejects all such recovery writes too. The final
metadata transaction repeats the prepared-operation drain check.
Legacy reusable PUT grants, incomplete GCS sessions without a terminal receipt,
ambiguous initialization and uncovered historical references remain pending with
their original recovery bindings. No TTL or changed default bucket disposes of them.

Cloud-only selectors: `alert-media-upload-grant.spec.ts` (21 tests),
`alert-media-upload-grant.mongo.spec.ts` (21 actual replica-set tests),
`app.service.media-provider.spec.ts` (7), `media-owner.service.spec.ts` (3),
`alert-media-storage-bridge.spec.ts` (2),
`incident-list-projection.spec.ts` (6, including retained provider projection).
`domains/alerts/alerts-media-purge.spec.ts` has five ordering/retention cases;
`configured-provider-execution.mongo.spec.ts` includes the real admitted-provider
return during quiesce and remains a required existing owner regression selector.
The Mongo selector requires `ALERTS_INTEGRATION_MONGO_URI` for an isolated transactional
fixture and must not be counted as qualified when skipped. Source prepared; execution
and deployed machine-to-human media proof remain separate acceptance steps.

## Notification attachment ports

SMTP queues only tenant/Alert/canonical-camera identity for new owner media. Its
existing adapter reads the persisted consumed grant at execution, under current
ACTIVE site/tenant/workspace authority, and attaches bounded snapshot/MP4 bytes.
The existing snapshot attachment budget applies to the combined attachments, capped
at 25 MiB. Native version, MIME, size and MD5 must match; oversized media is omitted.
Legacy queued GCS snapshot attachments remain supported.

The existing Meta adapter uploads the private JPEG bytes to its authenticated media
port and sends the returned opaque media ID through the approved image-header
template. Its existing 5 MiB JPEG restriction remains. Neither provider receives
storage coordinates, upload capabilities, private object URLs or the queue identity.
Provider-backed Alert events suppress raw payload snapshot-URL fallback.

The existing Twilio adapter accepts `messages.create({mediaUrl})`; the existing
AiSensy adapter accepts `media: {url,filename}`. This repository has no private byte
upload port for either adapter. New owner media therefore uses their existing
authenticated Alert link/text behavior, without creating a public object URL.
Meta's approved image template has no clip parameter; MP4 attachment delivery is
supported through SMTP, not an invented WhatsApp template.

Additional Cloud-only selectors: `uploads/alert-notification-media.spec.ts` (10 owner
stream/purpose/checksum/fence tests) and `notification.service.private-media.spec.ts`
(6 adapter/legacy/privacy tests). These remain NOT_RUN until Cloud qualification.
