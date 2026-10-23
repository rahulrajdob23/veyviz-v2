# V01 retained-evidence lifecycle audit

Read-only source/receipt audit. No runtime, credentials, staging changes, source edits or ledger update.

## Recommendation

Accept V01's supported synchronous upload -> owner index -> exact camera/time -> playable object path, qualified to the retained staging revision, after root reviews this evidence composition. Do not claim a Processing -> Ready state transition: the recording ingest/list contract has no such lifecycle enum. No additional upload, certificate replacement or range rerun is needed for this path. If the literal matrix is intended to require a new explicit asynchronous processing UI, that is an uncovered product requirement, not a failed existing state transition; retain V01 open with precisely that reason rather than inventing a state or test.

## Existing contract

- `services/recordings/src/services/recordings.service.ts:124`: ingest validates owner policy, tenant/canonical camera/time/media coordinates and awaits a Mongo upsert before returning the recording ID. No queued transcoding/processing state is returned.
- Same file `toListItem` around line601: `hasMedia` means a tenant-scoped stored object key exists. It is not proof the object opens or decodes.
- `services/recordings/src/dto/recordings.dto.ts:9` and `libs/shared/src/domain/recording.ts:5`: recording metadata plus optional `hasMedia`; no Processing/Ready enum.
- `apps/web/app/[locale]/recordings/page.tsx`: timeline media decoration follows `hasMedia`; RecordingDrawer uses the authenticated clip route, native video playback, permission/offline/error handling and reload. No ingest-processing state is mapped.
- Local git diff in RecordingsService adds only report-summary aggregation; ingest and list mapping are unchanged against HEAD. This is a source inspection, not a verified mapping of current local source to a deployed image.

## Retained runtime evidence

1. `../owners/staging-machine-recording.json`, SHA256 `314c14053383643053cd9c3a50e0de193d04920f40d99a7f426a01a687e8a050`: actual owned machine upload URL/ingest201, upload200; 4,392,489 uploaded bytes and whole-object authenticated readback share SHA256 `bfd684df43fb5997bc52dbcdfb9706578048cf6e252f8bcce6bc3a48b6290f5f`. Actual decoding observed26 then34 frames and seek position8.313162s.
2. `../owners/staging-recording-browser.json`, SHA256 `04f8cc4008da87fabed5048c9aa8f52cf1d49244d8a07c0a13dff47f2c116174`: recording `workflow-owner-20261002-fde507d6-recording`, exact owned camera; interval1790906336156..1790906352623 and hasMedia=true. Read-only browser decoded26frames at1.509626s; near-end decoded56frames at15.667194s. Metadata alone was not used as playback proof.
3. `V01-V06-staging-cold-index-2026-10-03T01-37-57.371Z.json`, SHA256 `506619ee75245cf8ac0a8df853b7b3220bbf0982da7b413cd6331dc399ccb779`: exactly one matching ID in exact camera/time list; fresh authenticated API context compares ID/camera/tStart/tEnd/hasMedia/durationSeconds/sizeBytes; whole original object size/hash equality; beginning/middle/end1024byte ranges equal original slices. These four checks passed before a distinct unsatisfiable-range assertion failed400 vs416. The receipt's completed=false remains unchanged; do not promote V06 from this receipt.

Cold metadata proof is selected-field equality, not a whole raw Mongo document comparison. Whole-object byte identity is proven. The fresh API context reuses authorized operator cookies; it is not a new identity or authentication ceremony.

## Revision limits

`V01-V06-staging-image-revision.txt` captures recordings image digest `4f9d3fe477026729ecfe7b8e352d3bb120025fd521fb781d7fb65dbf2de5146c`, Gateway `7ad037fc2615bd099c87af9698324aa65b4fbe4170fd1ee6704b169facd8974c`, and Web `a3471d637f4a2b2d0c261b9228760321fbc627eb29d682f561a97d7cc53cf754`. This is retained observation, not a fresh assertion of current running images. Original upload/browser receipts lack their own exact image maps; later cold proof explicitly rebinds the original asset/hash to this recorded revision. Dirty local repairs are not deployed evidence.

No missing supported processing transition was found. No cross-entrypoint, expiry, tenant-denial, native-device or whole-stack claim is added by this audit.
