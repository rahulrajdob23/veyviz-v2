# R04/R06/R07/R08 native owner fixture packet

Prepared only. Root owns input approval, Cloud submission, source effects, Admin decisions and Reports generation. No family acceptance follows from preparation. Entry files are `artifacts/reports-acceptance-20261020/source/remaining-native/{run.py,gateway.cjs,alerts-zero.cjs,cloudbuild.yaml}`. Included `source-remaining.REQUIRED.json` is immediately executable read-only admission: it derives actual Cloud UTC fixed7day cut and O2base now-minus10minutes and captures runtime image pins itself. Effects remain off. Never put credentials in that JSON.

Target is fixed to veyviz-staging, cluster veyviz-staging-gke-asia-south1, zone asia-south1-b, namespace veyviz-staging. Existing staging-admin-55 Cloud identity, pinned kubectl/SDK builders and retention-before-final-gate are reused. The packet selects one ready exact container per service and verifies its current imageID against Root-supplied pins. It reads mounted internal credentials only inside the existing Gateway process environment; no bootstrap, migration, DB write, settings/grant change or Reports generation is included.

## Required input

```json
{
  "phase":"admit",
  "expiresAt":"ROOT_SUPPLIED_UNEXPIRED_UTC",
  "expectedImages":{"api-gateway-core":"EXACT_KUBERNETES_IMAGE_ID","alerts-service":"EXACT_KUBERNETES_IMAGE_ID","recordings-service":"EXACT_KUBERNETES_IMAGE_ID"},
  "window":{"from":0,"to":100000},
  "base":1792500000000,
  "prefix":"reports-source-20261020-remaining-r01",
  "quietCameraIds":["stg133-20261010-r01-a1-camera01","stg133-20261010-r01-a1-camera02"],
  "missingCameraId":"ACTUAL_OWNED_A2_CAMERA_FROM_ADMISSION",
  "acknowledgeOrdinaryFixtureWrites":false,
  "seedLpr":false,
  "media40":{"gsUri":"ROOT_APPROVED_40_SECOND_MP4_GCS_URI","sha256":"EXACT_SHA256","bytes":0},
  "media20":{"gsUri":"ROOT_APPROVED_20_SECOND_MP4_GCS_URI","sha256":"EXACT_SHA256","bytes":0}
}
```

`window` is the fixed R08 independent-audit/report cut; replace with actual intended bounds. `base` is the fixed O2 start, chosen outside other owned recordings; its window is [base,base+100000). Original O2 receipt: `artifacts/workflow-recovery-20261001/execution/reports/recording-coverage-admission-real-owner-2026-10-02T17-12-27.535Z-799aaec2-f539-42aa-96fe-6cdaa10366df.json`. Local historical receipt is an oracle only, not staging evidence.

## Serialized phases

1. **admit**: read prior uncertain LPR visit `http-lpr:6c4cddccd88ecf77ae072bd4806be32770c5db3a58f4be6ef082ccf7be6338d4`; only explicit404 means absent. Retain read state and never resend that event. Read owned topology, current synthetic visit candidates and normal health state. Independently audit Alerts current rows/v2 cursor/journal in a read-only snapshot. No business writes. Output actual topology/visit IDs and counts. Missing media does not block this phase.
2. **initial**: requires Root write acknowledgement, pinned media40/media20, quiet camera list, and an actual registered missing camera on a2. Repeats admission before writes. Optional `seedLpr` creates two new explicitly synthetic recognition identities through `lpr.recognitions.ingest`, never retries uncertain old ingress and never impersonates a human decision. Root performs the six decisions using normal Admin UI. Creates O2 A1[0,40000), A2[20000,60000), A3[80000,120000)missing and B1[10000,30000)playable; foreign-site same-window clip on a2; wrong-site request must be rejected. Upload uses normal reservation and signed PUT; the missing object is a normally reserved but never uploaded new owned object. No existing objects are deleted. Native summary is compared against independent per-camera unions: A indexed80000/playable60000; B indexed20000/playable20000. Root freezes initial report before gap-fill.
3. **aged**: read-only. Root invokes after the observed Analytics freshness threshold has elapsed while cameras stay quiet. It does not sleep, rewrite timestamps or assert Reports applies Analytics freshness rules. Reports reads retained states separately; its own dated snapshot must be compared through the normal report.
4. **gapfill**: requires acknowledged writes and Root-saved initial-report evidence. Upload/ingest owned A4[60000,80000)playable; expected A indexed100000/playable80000. B unchanged. Root checks old frozen report unchanged and explicit new report updated.

R07 initial state writes cameraA online with actual current lastFrameAt, cameraB degraded without inventing missing old timestamps; missing camera is never written. Natural ageing uses real server-updatedAt. Root captures current, mixed/partial, missing and aged reports; Cloud contracts supplement rejected invalid envelopes. No automatic pass is awarded from Analytics live.cameras because Reports summarizeLiveStates does not apply the same threshold.

R04 decision enum order: denied_entry, authorized_once, authorized_by_manager, false_read, escalated, resolved. Root must establish escalation no-send safety before the Admin escalation action. Use returned timestamps to choose [from,to), including exact recorded to-boundary. Capture actual principals/receipt IDs, per-decision counts, distinct visits, policy inventory/evaluation separately; freeze EN/AR then verify immutability.

R08 reader never invokes Alerts readPage/readSnapshot: those methods may certify/invalidate history. It uses existing Mongo authority with autoCreate/autoIndex disabled and snapshot reads only. It emits scoped zero/nonzero counts, cursor coverage metadata, contiguous v2 revision audit and complete-baseline linkage checks. Root compares the same fixed cut against actual Reports completeness/zero; current zero alone is insufficient. No84-day gate, fresh tenant or new certification mechanism.

## Exact current material gap

N100 media is unnecessary. Selected historical `native-media/recording-effect-capsule-r02.prepared.json` documents explicit synthetic testsrc2 MP4 but is preparation only, not a completed Cloud-media receipt. Separate optional `prepare-static-media.py` streams20s/40s blue-color MP4s from the existing exact pinned recordings container's installed ffmpeg into Cloud workspace, with request/byte/SHA originals. It is not invoked by admission and never creates owner rows or changes configuration. Root can retain those fixtures in the existing evidence bucket, populate media locators/pins, and use normal upload/ingest. The generator's durations are fixture construction parameters; they do not create a new acceptance requirement beyond original O2. Existing runner decode checks must not be interpreted as family acceptance or substitute for normal product playback. No local product execution.

No cleanup/delete, IAM change, alerts/provider sends, owner recovery, or release is present. Stop on first failed owner request; preserve results before final failure. Unknown write commit requires readback, not automatic retry. The packet is not an event correction/R10 implementation.
