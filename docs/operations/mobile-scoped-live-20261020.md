# Scoped mobile Live: 20 October 2026

The five assigned cameras passed sequential fullscreen playback on the connected Samsung using the existing signed APK28 after the isolated Gateway fix deployed. This does not establish five simultaneous grid streams or whole-app acceptance.

## Artifact and deployed fix

- Samsung SM_E225F, serial RZ8RB02EZ6B, existing Kapil / Gated Community session.
- Installed package `ai.veyviz.mobile.v1`, versionCode28 / 0.1.0.
- Installed APK SHA256: `b8495da7d8b6c28e58e0f08b3ab592c585fe8c4f7dd6f3ff2a56674ac95510ab`.
- Original server correction `4ffd289de259790aa3a7d1aa0fddde04fa9e0b91`; focused Cloud qualification `e8a5118c-6862-474b-99dc-13cfdbef1b05` passed compilation and 236/236 tests without skips.
- Release owner isolated those two guard files on pre-label source `ac5489cfe`. Image/check jobs `95ba5adb-331c-4697-97a1-8bdee1c77870` / `ff0ccdf4-3d53-4a3e-8207-1b3317d231ac` succeeded in asia-south1.
- Sole owner reported canonical Cloud rollout `0922c616-bc39-45ea-980a-cef9816d2fd4` / global terminal SUCCESS, Helm184, both Gateway aliases ready on digest `sha256:0867dff01e7a60a4fa9e7f3998d7d7412385ba47738f288abeeffa617a6220ee`, preservation postproof passed. Private owner receipt is under `artifacts/operator-label-fixes-20261020/gateway-priority/runtime/private/0922c616-bc39-45ea-980a-cef9816d2fd4/gateway-image-update-private/`.

The guard correction permits only owner-checked scoped mobile lease/WHEP PATCH/DELETE continuation. Concrete camera access, lease ownership and stream-token checks remain. No account grants changed; no APK was built or installed in this lane.

## Actual Samsung evidence

Each camera was opened individually from the Live grid. Its opening UI identifies the camera; native WebRTC renderer logs prove decoded/rendered frames at 960x576 beyond multiple ten-second demand-renewal periods. Times below are Samsung local time (IST).

| Camera | First–last positive interval end | Positive 4s intervals | Rendered frames |
| --- | --- | ---: | ---: |
| Dubbing Studio | 16:48:22.800–16:48:58.814 | 10 | 398 |
| Floor Entrance | 16:50:17.414–16:50:57.432 | 11 | 421 |
| Gate Camera | 16:51:25.682–16:52:05.699 | 11 | 391 |
| Reception | 16:52:43.838–16:53:35.855 | 14 | 608 |
| Refresh Area | 16:54:05.373–16:54:33.386 | 8 | 363 |

Git-retained summary and raw renderer excerpts: `artifacts/mobile-scoped-live-20261020/post184-frame-summary.json` and `12-dubbing.frames.txt`, `15-floor.frames.txt`, `17-gate.frames.txt`, `19-reception.frames.txt`, `21-refresh.frames.txt`. Original private logcat captures and UI XML remain in that local artifact directory and are excluded from Git.

- Dubbing → Details displayed an access denial. Astra identified the separate `camera.registry.read` grant, absent from this stream-read account. No grant was added. Tapping Live returned the five-camera grid (local XML13/14); fullscreen Back returns were also observed (XML16/18/20).
- Initial post-deploy grid showed four Live tiles and Refresh failing. Refresh subsequently passed the isolated fullscreen test above. Five simultaneous sustained grid streams are **not proved**.
- Retained scope-negative: Astra's fresh Kapil web `POST /web-api/live/connector-access` for agent `n100-edge`, camera `replay-package` returned403 `insufficient permission`, with no credential returned. This is distinct from a Samsung negative journey and does not prove that camera's current registry availability.
- Dubbing's sustained UI dump failed to reach idle; `12-dubbing-sustained.xml` is stale and excluded as current UI evidence. Actual renderer excerpts establish the playback result.
- Original USB stay-awake setting restored to0 and independently read back0. No phone brightness setting changed.

## Separate brightness defect: source fixed, delivery pending

The human reported dark fullscreen video. `FullscreenLiveScreen.tsx` placed a forced-dark `rgba(0,0,0,0.65)` absolute-fill layer over the entire picture. Samsung brightness was255 with manual mode0.

Source correction `377df8eb2d50ae2e1164026347ac1c718288ea86` removes that full-picture layer and retains dark backgrounds behind the name, location and clock. Static diff check passed. **APK28 still contains the dimming layer.** Native Cloud qualification, a packaged replacement and actual visual verification have not been performed for this correction. No APK29 build/install is authorized by this lane's closeout.

## Reopened simultaneous-grid failure: unresolved

The human subsequently reported one randomly failing card among five. Fresh authorized Samsung capture `22-grid-failure.xml` reproduced Dubbing/Floor/Gate/Reception labelled Live and Refresh labelled Unable to connect. A later capture `23-grid-now.xml` showed the first four Live and Refresh Live view paused. Bounded native excerpts `22-grid-four-renderers.frames.txt` show four distinct renderer threads producing frames concurrently at 16:59:00–16:59:24 IST. Renderer identity does not independently establish a camera-to-thread map or exact active peer/session count.

Read-only source investigation found a default grid pool limit of six, possible overlapping connector/cloud candidates, a generic startup-failure state without automatic retry, and development-only WHEP error logging. Those facts do not establish this failure's cause. No correlated failed-card HTTP status, decoder allocation error, inbound/decoded-frame comparison, or new corrective retry was obtained before the orchestrator relayed the human budget stop at23%. No new source correction, build or installation was performed. The random four-of-five grid defect remains **OPEN**; the five prior sequential fullscreen passes remain valid. Original USB stay-awake0 was restored and read back0 again at this stop. Raw private logs stay outside Git.

## Renewed allowance: discriminating recovery and source correction

The human renewed the allowance to25%, with a24% checkpoint. One fresh Home→Live attempt recovered all five cards. Android `media.resource_manager` recorded five simultaneously Running hardware `c2.mtk.avc.decoder` clients for the app PID, all960x576. Five first-frame events arrived in5757–7426ms. A fixed four-decoder limit is therefore contradicted by actual device evidence.

`25-fresh-grid.xml` and `26-grid-sustained.xml` show all five Live. `26-grid-sustained.frames.txt` and its JSON summary preserve five concurrent renderers with positive frames across48–52seconds: threads5612/5628/5644/5664/5680 rendered648/648/639/643/600 frames respectively. This establishes one successful simultaneous run, not permanent recovery.

A controlled Dubbing fullscreen→grid transition then changed the failing card: `29-slot-return-settled.xml` showed Floor Entrance Unable to connect and the other four Recovering. Subsequent native samples had four renderer threads receiving/rendering zero frames. No codec allocation error or exact failed-card HTTP response was identified. Four Gateway DELETE-WHEP401 records at11:32:37UTC correspond to old-session cleanup before the successful fresh five-stream run; they do not establish this later transition's failure cause. All-user server peer/session counts remain unmeasured.

Astra LOW reviewed the bounded evidence and source. Confirmed gaps: a retryable startup failure has no automatic recovery; the15s first-frame deadline changes UI without stopping negotiation; pool replacement can begin while a removed session's asynchronous disposal is outstanding. Teardown overlap is a source-supported possibility, not a proved runtime cause.

Codex with Ponytail correction `cbb67028b` adds one1s-backoff retry for explicitly transient failures/startup timeout, excludes401/403 and nonretryable errors, cancels recovery on inactivity/unmount/actor-pool change, and makes same-camera replacement await pending disposal. Existing regression coverage was extended for delayed teardown, bounded retry/recovery, authorization denial, stale frames, expiry and cancellation. Pool cap/grants/device rules remain unchanged.

Focused Cloud qualification `d65f0d1f-a630-4e21-a719-cf3493d20fcd` /asia-south1 **failed before typecheck or tests**. Its native source is exact APK28 baseline `d6d1ccc2b4569783ab1146c6ce74dc4cb011a8da` plus only actual brightness377 and recoverycbb patches (four changed paths). The implicit upload at generation1792496683295489 omitted the baseline `pnpm-lock.yaml` and two `.gitignore` files. The earlier missing-workspace hypothesis was retracted: actual archive readback proved workspace/root configuration was present, while the lockfile was absent. No application assertion ran or failed.

Astra LOW approved an explicit archive preserving all579 expected members, unchanged baseline configuration/lockfile, and the four authorized deltas. Corrected archive SHA256 `09f4f7d6c44b4f393fcb8c59aa83c0eeabba92db74f4c86d8c1d0c4ca38662dc` was uploaded to `gs://veyviz-staging_cloudbuild/source/mobile-grid-brightness-v30-r2-09f4f7d6c44b4f393fcb8c59aa83c0eeabba92db74f4c86d8c1d0c4ca38662dc.tgz`, generation1792496912474054. Original upload-difference proof and prepared gate/native controls remain under `artifacts/mobile-scoped-live-20261020/native30/`; private signing inputs were not disclosed.

The actual25% ceiling was reached before corrected-gate submission. Work stopped: **no corrected Cloud gate or native build was submitted; APK30 was not built or installed**. Remaining steps are generation readback verification, corrected frozen-install/full-mobile-typecheck/two-complete-Jest qualification with no skips, signed version30 build, exact artifact installation/hash proof, and sustained five-grid/fullscreen-return/brightness verification. They require renewed allowance. The installed APK28 and prior proofs remain unchanged; random grid recovery and brightness delivery are not accepted as complete. USB stay-awake was restored/read back0; no further phone test is running.

## Direct human resumption:25% to26%

The human explicitly authorized up to one more percentage point for corrected Cloud qualification, signed APK30 build/install, five-camera grid and fullscreen-brightness verification. Fresh meter was25%; hard stop is26%. The existing sole native delivery worker resumed the already-prepared explicit archive workflow; no duplicate jobs or new build path. Samsung was freshly connected/authorized, Veyviz foreground, Android keyguardfalse.

The human clarified that this account is intentionally permitted to view only the selected five live cameras. Home, registry details and other workflows are outside its intended permission set; their access denials are not grounds to add grants. This does not change the outstanding grid/brightness acceptance requirements.

Corrected Cloud job `8881eee0-8112-4c85-aeca-84ea018b2e94` /asia-south1 used the readback-verified579-member archive with its original lockfile. Frozen dependency installation passed. The shared-library prerequisite build then failed `TS5058: The specified path does not exist: 'tsconfig.build.json'` under `libs/shared`. Whole-mobile typecheck and Jest suites did not run; no application acceptance passed. Exact provider/log observations are retained under `artifacts/mobile-scoped-live-20261020/native30/checks.r2.root-observation.json` and `checks.r2.root-build.log.private.txt`.

Astra LOW approved a future correction using the complete original d6 Git archive plus only the four authorized changed paths, instead of adding missing baseline files one by one. Baseline submodule/LFS materialization, complete input hashes and immutable upload would need verification. **Actual usage reached26% before this correction could be prepared or submitted. Work stopped; no third qualification job, APK30 build or installation was performed.** APK28 remains installed. Recovery and brightness source changes remain unqualified and unverified on the phone. Original USB stay-awake0 was restored/read back0 at closeout.

## Complete-source resumption and29% stop

The human again authorized one additional percentage point to finish APK30 using complete APK28 source. Fresh shared-account usage was already28%, rather than the previous26%; the measured run budget28→29 was stated to the human and orchestrator.

The complete original d6 Git archive was validated against its baseline inventory. Only the four authorized paths differ after actual patches377/cbb and compiler correction `2a8c63da0485bec3da5da56f6043061c795eba28`. The latter normalizes the disposal promise result and removes iterator spread, addressing actual strict-compiler errors reported by existing Cloud7a90a766 without weakening settings.

Actual source validation:29,767 baseline file hashes,29,768 archive members including manifest, no submodules or LFS pointers, SHA256 `5cfaa5a67f1750c0db871db3733fa98d9dea0127472a7c9388d75570b71e0e71`. The361,328,340-byte archive was uploaded and fully read back at immutable generation1792500250438645. Both check/native input requests bind that same generation. Public receipt: `artifacts/mobile-scoped-live-20261020/native30/full-r3.validation-receipt.json`. Signer/protection/ABI checks in this receipt concern prepared inputs, not a newly built artifact.

Cloud `11fea5df-803b-4d4e-af29-23d993c4ccc3` /asia-south1 failed after frozen installation and contracts build passed: the explicit shared build reported `TS2307` for missing `zod` and absent shared node_modules. The install command selected root/mobile/contracts while separately building shared. **Complete source was validated; complete execution dependency selection was not.** Whole-mobile typecheck and both Jest suites still did not run. No application acceptance is claimed.

Astra LOW approved the next configuration-only correction: ensure every explicitly built workspace and its dependencies are selected in both frozen installs, including `--filter @veyviz/shared...`, after confirming the baseline manifest/lock entry. No dependency upgrade, lockfile rewrite or new app source is needed. The29% ceiling was reached before a corrected submission. Worker stopped; no fourth gate, native build or APK30 installation occurred. APK28 remains installed, grants unchanged, brightness/grid source fixes unqualified. Phone USB stay-awake0 restored/read back0. Signed APK30 path and final Samsung verification are unavailable.
## Complete input correction and APK30 qualification

The complete APK28 Git source is validated against all 29,767 baseline files; only the four approved brightness/recovery app and test paths differ. Both qualification and native compilation bind immutable source generation1792500250438645, archive SHA2565cfaa5a67f1750c0db871db3733fa98d9dea0127472a7c9388d75570b71e0e71. The corrected frozen install explicitly includes every built workspace and its dependencies, including shared; no lockfile or dependency versions changed.

Cloud qualification `1cdcda8b-9435-41e9-a445-e293ed0f14de` /asia-south1 SUCCESS: whole-mobile typecheck and both complete Jest suites,32/32 assertions, zero failed/pending/todo/skips. Actual raw results: `artifacts/mobile-scoped-live-20261020/native30/checks.r4.mobile.original.json`. Audited dispatch review and actual source/check binding are in `audit-r4.review.json` and `native.r4.dispatch-guard.actual.json` in that directory.

Native APK30 job `4bf86196-3124-4b5e-b3e2-fce6fd6fbcc3` was submitted before the31% stop and left running. An initial request exceeded the provider argument-length limit and created no job; gzip transport preserved the exact reviewed helper bytes. The human orchestrator subsequently authorized continuing this existing job and Samsung verification within32%. Observed status WORKING; SDK, frozen dependency installation and contracts/shared prerequisites passed. No replacement build was submitted. APK28 remains installed until the new signed artifact is actually available; APK30 installation, sustained five-camera grid, fullscreen-return recovery and visible brightness acceptance are pending.

At13:25:19UTC the shared-account meter reached the human hard32% limit. Existing native4bf was last observed WORKING and is left running with automatic artifact retention; no further polling/build submission or phone testing is authorized within this exhausted allowance. APK30 has not been retrieved or installed. Samsung stayed on the existing APK28; no device settings changed in this resumption. Final grid/recovery/brightness checks and the signed APK30 path remain unavailable. Human separately requested an eight-minute idle-phone maintenance schedule; heartbeat `keep-samsung-active-during-mobile-verification` is active with unlocked/foreground/safe-page restrictions and no builds or tests.

## Existing APK30 build terminal check

Human requested status only, no rebuilds, and removal of the idle-phone scheduler. Scheduler `keep-samsung-active-during-mobile-verification` was deleted successfully. Existing native build4bf86196-3124-4b5e-b3e2-fce6fd6fbcc3 finished FAILURE at2026-10-20T13:27:00Z (18:57IST). The retained Gradle log identifies `:react-native-screens:configureCMakeRelWithDebInfo[arm64-v8a]` failure: FileNotFoundException for a carried-over Windows CMake build directory, `C:/secure/veyviz-android-release-20261013/cxx17/react-native-screens/RelWithDebInfo/1u5qz233/hash_key.txt`, unavailable on the Linux Cloud worker. Exact log retained locally as `artifacts/mobile-scoped-live-20261020/native30/native.r4.gradle.private.log`. No APK30 artifact was published, retrieved or installed. No rebuild was started. Pending: correct the Windows-specific native build-directory input for Cloud, successful signed APK compilation, exact-file installation/hash verification, all-five simultaneous grids and fullscreen-return recovery plus visual brightness verification. Prior full typecheck/32 tests remain passed; they do not prove native build or device acceptance.

## Narrow Linux signing-init correction

Orchestrator committed canonical control fix4ab256333: build writes its own private Cloud-only signing init, instead of importing historical local init with Windows drive/native/Metro path workarounds. Per direct human authorization relayed by the orchestrator, this same init block and Gradle argument were applied to a copy of the audited r4 helper. All APK-only, four-ABI, signer, version, packaged FLAG_SECURE and composite-source checks remain unchanged. Historical r4 proofs are preserved. Preparation invariants verified reversing only the inserted block/argument reproduces the previous helper.

Prepared helper `native-r5-helper.cjs` SHA256ac5c2987a8763dab33bc6810a3b027e261fb50f9c2f5f2e292bb9fd066a4a9d2; source/check generation and app files unchanged. `audit-r5.review.json` and `submit-cloud-r5.py` bind the new helper/request to the actual successful1cdc qualification and prior full archive. Gzip transport inflates to exact helper bytes, maximum command5866 characters. No signing credentials are embedded in the generated init; values remain inherited from private build environment.

One corrected native build `25f47099-e42c-4fac-81ba-3aa7b0f3a2ef` /asia-south1 was submittedQUEUED after the guard verified actual qualification success and source identity. No duplicate qualification/job, dependency upgrade, app change or new agent. Build completion, signed artifact installation and Samsung grid/fullscreen-return/brightness verification remain pending. The previously requested idle maintenance automation is deleted.

## APK30 signed artifact and Samsung acceptance

Corrected Cloud build `25f47099-e42c-4fac-81ba-3aa7b0f3a2ef` SUCCESS at2026-10-20T15:05:19Z (20:35IST). Exact signed APK: `E:/vw/veyviz-mobile-app-v2/artifacts/mobile-scoped-live-20261020/native30/Veyviz-Mobile-live-fixed-v30.apk`,111,465,372bytes, SHA256 `181afc6769b98a288684a634c9749cd96cf49ffcc063f155ac544f0994e7ba75`. Same APK28 signing certificate7e137dec183946c830aaafe8f214a24cf58dd861ff9d8e025c0ad6cfb45a1000; versionCode30/packageai.veyviz.mobile.v1/target36. Actual packaged four ABIs and FLAG_SECURE passed. Safe Cloud artifact summary: `native-build-receipt.summary.json`; full manifest-bearing original retained locally, omitted from public Git.

`adb install -r` returnedSuccess on SamsungRZ8RB02EZ6B. Actual installed base.apk SHA256 equals the downloaded signed file; package version30 confirmed. Human approved fingerprint and Home opened for Kapil/Gated Community. This account is intentionally live-only for the selected five cameras; Home denial is expected and no grants changed.

Grid: Dubbing Studio, Floor Entrance, Gate Camera, Reception, Refresh Area all displayedLive/Streaming. Five independent native renderers sustained80–100seconds,21–26four-second samples each, every sample positive; totals1098/1145/1076/982/954frames. Evidence: `v30-grid-initial.xml`, `v30-grid-sustained.xml`, `v30-grid-sustained.frames.json` and exact filtered `.frames.txt`.

Dubbing fullscreen: new native renderer9708 produced sustained moving frames (16samples captured). Human explicitly answered **Moving and normally bright**. FLAG_SECURE stayed enabled; no protected screenshot was used as visual proof. The later UIAutomator idle failure produced a stale XML, explicitly markedINVALID and excluded from acceptance.

Controlled fullscreenExit to grid: all five returnedLive/Streaming. Five new independent renderers sustained56–72seconds,15–19four-second samples each, every sample positive; totals866/876/879/542/578frames. Evidence: `v30-return-initial.xml`, `v30-return-sustained.xml`, `v30-return-sustained.frames.json` and exact `.frames.txt`. No additional retry/build cycle after this pass.

Installed-file/runtime/physical brightness acceptance for these named journeys passed. This does not complete the deferred full all-site audit or FCM programme. Original USB stay-awake0 restored/read back0, temporary logcat client stopped, idle scheduler remainsdeleted. Safe exact-file/device summary: `installed.exact-file.json`. No new Hub rollout was performed by this APK build.
