# V04 actual before-fix reproduction

Immutable native receipt: `v04-native-2026-10-02T20-46-49.584Z-6e18db7f-b9db-4bbb-83de-d0f1e1c7195a.json`; matching `-browser.json`. Native execution exited1 with `failed-browser-oracle`, then closed owned runtime and released3100/3001. Compiled Web BUILD_ID `48f2KkSWM-nEEIJr7ygqm`. V03 accepted files were not edited.

| Actual case | Original failure | Supported recovery | Result |
| --- | --- | --- | --- |
| Pending native index ID | Actual native metadata404, visible unavailable/Retry, no drawer | Actual native ingest, Retry reads exact200 and decodes20frames at1.055s,1280×720 | Pass |
| Missing object | Installed SDK404 → actual BFF404; MediaError4/readyState0; no visible unavailable message | Owned external object restored; same intended Refresh decodes19frames at1.019s | Honest error oracle fails |
| Corrupt object | Actual206 corrupt MP4 bytes; MediaError4/readyState0; no visible unavailable message | Owned bytes restored; Refresh produces no new clip request and times out at20s awaiting readyState2 | Honest error and recovery fail |
| Storage outage | External SDK503 → actual Gateway/BFF500; MediaError4/readyState0; no visible unavailable message | Owned transport restored; same intended Refresh decodes19frames at1.052s | Honest error oracle fails |

Actual native summary retains partial index3,60000ms union/60000ms gap, confirmed1/missing1/unknown1, and unavailable playback evidence. Independent cold native read preserves the three original rows exactly and one supported pending ingest. Original-row before/after SHA256 both `9149707db5c197d2593a702bda9db069aeb463e6c5c60a7bdc969f558c96026c`.25 direct/169 loaded pairs and recorded Web hashes remain stable. No browser page errors or fabricated product responses.

Source trace finds one private RecordingDrawer caller. The drawer's `urlError` handles only permission/offline, and its video has no error callback. Both Copy and Refresh were guarded by export permission, while native playback uses `recording.files.read`. Existing refresh increments a React key then calls the current video ref's `load()`.

Root granted a precise source lease for RecordingDrawer and adjacent e2e coverage. Minimum fix wires the video error to existing localized unavailable text and an accessible alert, and shows Refresh to playback-authorized readers; Copy remains export-authorized. Existing reload logic remains unchanged until actual after-fix corrupt recovery is measured. Source-before snapshot `v04-recordings-page-before.tsx`; unchanged before drivers `v04-native-before-drawer-error-fix.cjs` and `v04-browser-before-drawer-error-fix.cjs`.

Source-after page SHA256 `0bf78905ba5a72d2f0a07a17cbbc9fb4b3baba0d8c4cd922c90314ce0b1203ef`; new focused reader retry spec SHA256 `fee6263058830834d45ad0e7c36aab447b3bda66043b09d6b21d84ae6739dabe`. Diff-check passes. Shared build and actual after-fix native browser proof are still required; this note claims no V04 completion.
