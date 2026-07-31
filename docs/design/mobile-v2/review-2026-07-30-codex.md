No blocker found. I found four major issues and several minor correctness/test gaps.

## Major findings

1. **A stale lease renewal can stop a newer live session.**

`renewCompatibilityLease()` verifies that its `active` object is current only before awaiting the PATCH. After the await, a third failure calls the unscoped `stopLiveSession()`. If session A’s third renewal is in flight while A is replaced by session B, A’s response can tear down B. The generation counter protects negotiation only; renewal never checks it. [mobileWhepSessionRuntime.ts:454](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/services/mobileWhepSessionRuntime.ts:454), [mobileWhepSessionRuntime.ts:479](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/services/mobileWhepSessionRuntime.ts:479), [mobileWhepSessionRuntime.ts:335](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/services/mobileWhepSessionRuntime.ts:335)

The timer overwrite does not create a normal infinite loop: the fired timer is already finished, success resets the counter, and failures stop after three. However, stopping during an awaited PATCH can be followed by one orphan reschedule because the post-await path does not re-check `this.active`; that timer later returns at the initial guard. A permanently hung PATCH also leaves renewal stalled indefinitely.

All non-2xx responses are treated as transient. That includes 401/403/404/410, even though renewal reauthorizes camera access and can therefore report revocation or a released lease. The client continues playback through the 2- and 4-second retries. The server lease itself remains bounded by its 90-second TTL, so this is not an unbounded server lease, but explicit revocation is retried as though it were packet loss. [live-sd-transcode-lease.service.ts:34](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/services/api-gateway/src/api/live/live-sd-transcode-lease.service.ts:34), [mobile-live.service.ts:201](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/services/api-gateway/src/api/mobile/mobile-live.service.ts:201)

2. **`meta.total === 1` can select the wrong camera.**

The comment says `total === 1` proves the server applied the filter. It does not. If a compatibility server ignores `cameraId` and the principal has exactly one authorized camera, a request for any nonexistent ID returns that unrelated camera. [veyvizPorts.ts:646](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/services/veyvizPorts.ts:646)

Cases:

- Current server, unique match: safe. It filters against registry and source IDs, then reports the filtered total. [mobile-experience.service.ts:933](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/services/mobile-experience/src/mobile-experience.service.ts:933), [mobile-experience.service.ts:1155](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/services/mobile-experience/src/mobile-experience.service.ts:1155)
- Server honors the filter but has duplicate source IDs: `total` is 2, so the fallback refuses and the original false 404 remains.
- Server has duplicate registry IDs: the direct match returns the first ambiguous row.
- Server ignores the filter and returns more than one row: normally 404.
- Server ignores it and has exactly one authorized row: wrong camera is displayed.

This remains tenant-bound by the server’s tenant and allowed-camera filtering, so I found no cross-tenant path. It is still a wrong-resource result.

The underlying root cause is supported: the server matches both identities but projects only the registry ID. [projection.ts:63](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/services/mobile-experience/src/projection.ts:63) Also, the resulting UI was the 404-driven `unavailable` state, not the 403 `denied` state; calling it “capability-denied” is technically incorrect. [resourceState.ts:40](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/state/resourceState.ts:40)

3. **The camera-scoped screens usually cannot state which camera they show.**

Live routes with `camera.cameraId`, which is the source ID. [LiveNavigator.tsx:289](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/live/LiveNavigator.tsx:289), [liveProjection.ts:154](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/live/liveProjection.ts:154)

The shared camera-name map is keyed only by `getCameras()` row IDs, and the actual server projection exposes the registry ID. [RedesignV2App.tsx:75](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/RedesignV2App.tsx:75), [RedesignV2App.tsx:312](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/RedesignV2App.tsx:312)

Consequently, production commonly renders “Showing alerts/recordings from one camera only,” not the camera’s name. [AlertsNavigator.tsx:136](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/alerts/AlertsNavigator.tsx:136), [RecordingsScreen.tsx:35](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/RecordingsScreen.tsx:35)

The generic wording correctly obeys the rule against rendering an internal ID. But the commit message’s factual assertion that each screen states which camera is false.

4. **Opening the unfolded Live tab does start streams that previously never started.**

Previously, collapsed sites contributed no tile rows. Now `collapsed` starts empty, tile rows exist immediately, and visible/measured tiles call `livePool.start()`. [LiveGridScreen.tsx:173](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:173), [LiveGridScreen.tsx:473](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:473), [useLiveVideoSession.ts:43](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/live/useLiveVideoSession.ts:43)

Viewport gating bounds the work; it does not make the cost equivalent to collapsed-by-default. The file itself admits that more than six visible tiles can exceed the pool and show “Unable to connect right now.” [LiveGridScreen.tsx:245](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:245)

The product decision to open everything is implemented. The commit’s “starts no stream that was not going to start anyway” statement is unsupported and factually wrong.

## Minor findings

- **Biometric root-cause timing is misstated.** The ordinary session store is cleared at biometric enrollment itself, then again whenever the app becomes inactive/backgrounded. A separate protected refresh record remains. Therefore `loadSession()` can already be empty on the first visit to Tabs—not only after the first background trip. [biometricStore.ts:103](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/auth/biometricStore.ts:103), [useAuthController.ts:487](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/auth/useAuthController.ts:487)

  I found no other mounted v2 consumer broken the same way. The remaining production reads are [nativeMediaCoordinator.ts:214](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/native/media/nativeMediaCoordinator.ts:214), [mobileMediaHandoffRuntime.ts:544](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/services/mobileMediaHandoffRuntime.ts:544), [mobileNotificationTapRuntime.ts:169](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/services/mobileNotificationTapRuntime.ts:169), and [mobileScreenState.ts:124](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/services/mobileScreenState.ts:124). They are legacy/uninstantiated in v2. `NativeApp` is an alternative legacy shell, not a second v2 consumer.

- **The render-time ref writes are impure.** Both shells publish the next session to an externally callable getter before React commits that render. A pool callback can therefore observe a token from an abandoned/in-progress render. [RedesignV2App.tsx:285](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/RedesignV2App.tsx:285), [NativeApp.tsx:376](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/native/NativeApp.tsx:376) In current v2, authority changes unmount `AuthenticatedApp`, reducing the tenant risk; token refresh is same-authority. The dropped `controller.sessions` memo dependency is correct because the memo no longer reads it. [RedesignV2App.tsx:287](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/RedesignV2App.tsx:287)

- **Search/filter does not override collapsed state.** After an owner folds a branch, searching or filtering for a camera inside it produces only the ancestor heading; the matching tile remains hidden and the list is nonempty, so no “no matches” message appears. The inversion itself is correct, but this interaction remains defective and is untested. [LiveGridScreen.tsx:185](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:185), [LiveGridScreen.tsx:491](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/live/LiveGridScreen.tsx:491)

- **`recordingsCapped` now means “camera page is full,” which is better, but still not “more exists.”** An exact final page of 50 produces `capped: true` and “more not loaded.” The port actually preserves the server’s `meta.total`, contrary to the hook’s “no total” comment. [useCameraDetail.ts:45](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/live/useCameraDetail.ts:45), [useRecordings.ts:45](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/useRecordings.ts:45), [veyvizPorts.ts:1107](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/services/veyvizPorts.ts:1107) Commit `77b076d8` therefore overstates that the hook “reports whether more exists.”

- **The new Recordings error path uses the wrong retry.** “Show older” makes page-two failures reachable, but `ResourceBoundary` receives `state.reload`, which clears pages and restarts at page one. The hook deliberately exposes `state.retry` to retry the failed page. [RecordingsScreen.tsx:64](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/RecordingsScreen.tsx:64), [useRecordings.ts:85](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/more/useRecordings.ts:85)

- **Unsupported numbers violate the repository’s factual-number rule.** The new comments assert “536 rows” and “409 High,” but neither value is available at those call sites. [LiveNavigator.tsx:293](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/live/LiveNavigator.tsx:293), [useAlerts.ts:158](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/redesign-v2/alerts/useAlerts.ts:158) I found no added hardcoded colors or numeric font sizes, and unknown camera names correctly withhold IDs.

## Changed-test assessment

- `mobileWhepSessionRuntime.contract.test.mjs`: current-token coverage is legitimate, and the timer-loader change is legitimate. But the test calls a 503 “dropped” and intentionally keeps playback after two 410 responses, encoding the terminal-status problem. It does not cover replacement-session races, stop-during-PATCH, orphan timers, or hung PATCHes. [test:455](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/services/mobileWhepSessionRuntime.contract.test.mjs:455)

- `veyvizPorts.contract.test.mjs`: the source-ID fixture is a legitimate improvement and accurately strips the source ID from the wire row. The missing-camera assertion does not prove its comment: its fake server honors the filter and returns zero rows. It never tests an ignored filter returning one arbitrary row. [test:909](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/src/services/veyvizPorts.contract.test.mjs:909)

- `alerts-camera-scope.render.test.tsx`: new coverage, not weakened, but production’s identity mismatch is masked by using `camera-1` for both route and name-map key. The aggregate mock ignores arguments, so no assertion proves that camera scope reaches the alert rails. [test:52](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/tests/render/v2/alerts-camera-scope.render.test.tsx:52) It also manually seeds the Alerts route; no test proves the Live button supplies the nested route param, and Recordings has no corresponding screen-level test.

- `use-recordings-paging.render.test.tsx`: adding the camera argument and camera-scope reset test is legitimate and strengthens the hook. It does not exercise the Recordings screen’s wrong `onRetry` wiring. [test:116](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/tests/render/v2/use-recordings-paging.render.test.tsx:116)

- `live-grid.render.test.tsx`: inversion of the default-state assertions is a legitimate product update. However, `getByText('1 camera')` became `getAllByText(...).length > 0`, which proves less than before and does not assert the expected two occurrences. [test:330](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/tests/render/v2/live-grid.render.test.tsx:330)

- `live-navigator.render.test.tsx`: replacing expansion helpers with “wait for camera” matches the new default, but removes repeated end-to-end coverage that collapsed sites/zones can be reopened. The new grid test proves folding, not reopening. Therefore the commit message’s “Nothing was weakened” statement is false. [test:120](/E:/Quadbridge/Veyviz/Veyviz_mobile_app/worktrees/mobile-brainstorm-v1/apps/mobile/tests/render/v2/live-navigator.render.test.tsx:120)

Verification: the two changed contract files passed directly—14/14 WHEP and 13/13 ports—and mobile TypeScript typecheck passed. The four Jest render files could not run because the read-only environment denied Jest’s temp haste-map write (`EPERM`); their assertions were reviewed from source.
