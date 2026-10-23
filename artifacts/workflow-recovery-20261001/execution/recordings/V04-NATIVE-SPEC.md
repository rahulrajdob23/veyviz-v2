# V04 connected native failure/retry oracle

New V04 launcher/browser clone the frozen V03 native pattern. V03 accepted runner/browser/receipt are untouched. Current reviewed Web is `48f2KkSWM-nEEIJr7ygqm`;25 direct and169 loaded native source/dist pairs are fresh.

Native dynamic-only execution passed in `v04-native-2026-10-02T20-42-16.692Z-b85417d8-178f-41cf-8911-0fbd78ae07f5.json`. Actual native Recordings summary retains partial index3, union60seconds and gap60seconds, missing1, unknown1, unavailable decoded-playback evidence. Actual native Media Gateway receives installed Google SDK metadata/media transport: missing object404; corrupt actual32-byte Range206; external storage503 maps to current Gateway500. Initial three native recording rows remain unchanged. Earlier unsupported Gateway503 expectation and its failure receipt are retained.

Browser execution requires root lease3001/3100 (`V04_PORT_LEASE=granted`). Native-only mode uses `V04_OWNER_ONLY=1` and dynamic Gateway/owner/object ports, without launching Web or a browser.

Four UI cases run actual product requests without interception:

1. Pending index: intended exact ID is absent from the actual native owner. Linked metadata404 must produce visible unavailable message with Retry and no drawer/loading loop. A controlled isolated input then invokes actual native ingest for that exact ID; Retry must open/decode it.
2. Missing object: exact native recording metadata exists; actual installed SDK object metadata404 must terminate playback with visible unavailable state. Restore only the owned external object input, then Refresh link must retry/decode the same exact asset.
3. Corrupt object: native metadata and actual streamed corrupt MP4 bytes reach the browser decoder. Real MediaError must produce visible unavailable state. Restore owned real synthetic clip bytes, then Refresh link must decode the same exact asset.
4. Storage network failure: actual SDK503/native Gateway500 terminates the media read. Visible unavailable state is required. Restore the owned object transport, then Refresh link must decode the same exact asset.

Each recovery requires finite duration, advancing time >=1second, decoded frames>=2, nonzero dimensions, video error cleared, exact intended src/recordingId and unchanged camera/from/to scope. Passive response/video-error observations and screenshots remain in immutable UUID receipts. New native cold connection must retain all original three rows exactly and exactly one pending ingest row.

The capped loopback external object transport supplies only owned synthetic object bytes/faults through the installed Google SDK. It never supplies successful product metadata. Ephemeral RSA keys remain memory-only. Real native Recordings/Gateway storage policies, scope/role/permission guards and native persistence stay in the path. Human JWE and IAM authority inputs remain controlled seams. Synthetic owned source clip SHA256 `bfd684df43fb5997bc52dbcdfb9706578048cf6e252f8bcce6bc3a48b6290f5f`; no GCS/staging authorization, expiry or notification claim.

Current source trace shows RecordingDrawer has no media `onError` callback; only permission/offline sets `urlError`. No product edit is authorized until the actual browser reproduces the failure and root grants a precise source lease.
