# Windows handover: Hub investigation and repair

**Latest result — staging202:** Hub JPEG preview is deployed and actually tested. Gate displayed ten distinct fresh JPEG frames with both video routes blocked only in the test tab. All five available SD streams, Gate HD, fullscreen and return-to-SD passed. Final read-only Cloud7e93c755 SUCCESS proves all506 checker tests and complete configuration preservation after the one successful Helm effect. Connector bundle and withdrawn peer-policy changes remain untouched. Offline customer-device acceptance is still open; older preview-unproved statements below are historical and superseded by the later JPEG section.

## Scope and baseline

Human-authorized implementation of findings A/B/C in the connector team's `HANDOVER_CUSTOMER_WINDOWS_STAGING_2026-10-23.md`. The connector bundle, customer installations, withdrawn thirteen peer-policy changes and unrelated application work are excluded. Actual customer acceptance remains pending while the Lenovo equipment is offline.

Authoritative repository: `E:/vw/veyviz-mobile-app-v2`, branch `codex/customer-windows-handover-20261024`, original master `7befaef32ac7735782e4d60b8eaf69f7faee79f9`. Read-only Cloud capture `18164b35-a2cf-449e-bb89-2520dd136e8a` in **asia-south1** succeeded and independently confirms deployed staging revision **200**, 35 controllers and the preserved Web/Signaling/MQTT/controller digests. Its private originals and owner queries are retained under `artifacts/customer-windows-handover-20261024/readonly-result/label-baseline/` and the corresponding staging release-evidence bucket. No runtime changes occurred in that job.

Both supplied HAR/runtime hashes match the handover. Five historical offers failed around 7.6 seconds; five preview sockets targeted host `ws`. The separate historical 8.52-second answer is not attributed to those five sessions.

## A: startup deadline

The Web BFF, browser and outer player previously used conflicting 7.5/8/10-second limits. The player now owns one monotonic 15-second connector startup budget across preparation, negotiation, decoded progression and displayed-frame confirmation. It does not restart that budget on automatic retries. The BFF accepts a positive integer bounded duration for its own request timeout, subtracts local elapsed time and classifies cancellation, timeout and unavailability. Existing bearer/origin/target validation remains.

**Reviewed implementation-method adjustment:** Astra recommended retaining the unchanged Signaling ten-second cap and delivering a Web-only correction. Its bounded continuation after browser abandonment is distinct from the browser startup deadline; no server remaining-budget propagation is claimed. The BFF does not forward the new local allowance upstream. This avoids adding a new release profile or changing the withdrawn delivery policy. Close, cancellation, late-answer and replacement-session checks remain required.

Presentation bounds hanging `play()`, preserves the previous stream, retains cloud tracks arriving during connector presentation and closes the actual cloud peer only after confirmed connector display. Initial review identified two races in that new handover timing; both were corrected with corresponding regression cases before qualification. Existing HD soft timeout and 60-second cloud recovery remain.

## B: policy publication evidence

The historical runtime snapshot was captured at **2026-10-23T15:04:27.389Z**, with version/ACK zero. Current owner rows for all seven `lenovo-rameez-replay` cameras are version 3, enabled for SD/cloud SD, with publication records at **15:08:02–15:08:30Z**. Earlier version-2 publication records also exist. Canonical resource IDs map to source aliases such as `sm-parking`; current device ACLs include those source-alias policy topics. Demand and off-seeding flags remain false, matching the restored operating mode.

A separate read-only broker query (Cloud Build 5be525bd-58d6-469d-8928-d1bbff625e54, global) confirms all seven exact source-alias topics retain version 3 with matching owner timestamps and enabled SD/cloud-SD. It uses the broker's official retained-store inspection; it sends no customer command. This establishes current broker receipt, **not device receipt or application**. The later version-3 rows cannot be used as simultaneous evidence for the earlier snapshot. No policy, flag, customer permission, certificate or camera feed was changed to manufacture a result. Current broker receipt is retained under artifacts/customer-windows-handover-20261024/broker-result/actual.json. Controlled policy application and customer acceptance remain unproved until a suitable authorized responder or customer equipment is available. The bridge publisher identity could not subscribe to policy topics; no permissions were expanded. The successful broker inspection avoids mistaking that expected identity boundary for customer delivery failure.

## C: preview URL

The shared URL helper now normalizes blank/whitespace configuration through its existing fallback path, preventing `/` plus `/ws/sd` from becoming hostname `ws`. Helper regressions cover browser/SSR, protocols, relative and absolute paths and the shared alerts fallback. The existing component suite checks the actual WebSocket constructor, camera/agent/surface parameters and ticket-only subprotocol. Runtime environment edits alone do not repair compiled Web assets.

## Qualification and release status

Application source `799c73607125580f751aaa8a6d3fc9d48fe15e8d` contains nine Web files only. Test-only follow-up `77d00cfd1eb2d513fb65edfca4e3379f3b8fe014` fixes an intentional partial Response fixture's TypeScript cast. Native and adversarial source reviews found no remaining introduced defect after the two handover corrections; adversarial test inspection was summary-only. External Claude review returned an expired OAuth error, so outside review coverage is unavailable, not passed.

Image source is assembled on the exact deployed Web source parent `87794f8bb72269acbe0d2213a3cfc150b89889d7`; every changed file's original blob matches the authoritative baseline. The image source excludes unrelated consolidated application changes and all connector changes. Private source bindings identify every selected path and patch hash.

| Evidence | Status and scope |
|---|---|
| First Web image `29ca1b22-01f0-4dec-9bd9-4a2a2aafe190` | SUCCESS; image build is not acceptance |
| First checks `0368ba51-09a3-4647-b4bb-33afc716892c`, `3ecf94b4-af48-4a0d-ba51-6060cbfda4d2` | FAILURE before tests: new test stub cast TS2352; originals preserved |
| Final image source | 3aef1384ee4469196de1a9b9081a4f297a4eb2c5, based on deployed Web parent 87794f8bb72269acbe0d2213a3cfc150b89889d7 |
| Second original regressions c72faf52-5ef8-4096-97d1-a673bb83e914 | FAILURE: pinned jsdom 20 lacks timeout/UUID APIs used by the four new cases; test-only scoped fixtures corrected, application code unchanged |
| Final original regressions a5f230d7-9cfc-437c-aa61-cfae54d4450a | SUCCESS: 53/53 assertions, three suites, none skipped |
| Focused mechanisms 17314957-168d-4b9b-a792-aa6659ab88ea | SUCCESS: 65/65 assertions, three suites, none skipped. These suite and application bytes match final image source; later change touched only the other suite fixture |
| Final Web image 82d4967a-91b7-4cc3-87e8-15265a8a7f09 | SUCCESS: sha256:c8761b2af1d5959a57966eedbb855e76015366411a2e8aeceea314849126c434 |
| Staging repair release d7f37377-9037-4068-80bd-dc7b23005c94 | SUCCESS: actual revision 201 deployed, one Web image dispatch, all protected image/controller/chart/settings checks passed |
| Controlled one/seven-source integration and customer acceptance | Not yet established |


All connected-repository image/check builds are in asia-south1; storage-source release and read-only broker/metric jobs are global. A global submission was rejected before job creation because the connected repository is regional; the original successful baseline receipt independently identifies asia-south1. Do not infer build region from an old note. The native build receipt is authoritative.

## Completion and preservation gates

Require all focused assertions and original regressions to pass before release. Reuse the established Web-only canonical Cloud Build/Helm route, actual baseline values/chart/manifest/hooks and unchanged settings. Preserve the existing HD image as rollback. Do not rerun Helm if only a post-check fails: inspect actual revision and exact differences first. Actual browser destination, advancing frames and HD-to-SD recovery are required after convergence. Customer-specific acceptance and any unavailable controlled variant remain explicitly open.

## Actual staging verification (24 October)

Revision 201 is verified by the native runtime proof and effect ledger. Web alone restarted; Signaling, MQTT bridge, runtime-config-controller, Gateway and other images remain bound to the actual revision-200 baseline. No DNS, secrets, customer permissions or connector files changed.

The gated-community Admin signed in after the Web restart. At 04:05:11–04:05:19Z all five Pi Box SD videos were 960x576, readyState 4, unpaused and advancing. Gate HD was 2960x1664 and advanced from 5.101 to 35.566 seconds at 04:05:51–04:06:22Z while the other four SD videos continued. Fullscreen HD and its SD companion both played; closing fullscreen returned the grid to SD. Exact samples are retained in the postdeploy SD/HD/fullscreen JSON receipts. /api/healthz returned ok:true at 04:07:18Z. Actual LPR SDPreviewCanvas connected to wss://staging.veyviz.com/ws/sd with HTTP101, correct camera/agent/surface/priority/fps query, and no ticket in the URL. Temporary tab-only offer/WHEP blocking produced inspector-blocked failures, isolating preview from established WebRTC. No JPEG arrived and canvas remained0x0; normal networking and service-worker behavior were restored. This qualifies the URL repair, not fresh-image playback.

Rollback baseline: Web sha256:3dd3877309449f37924dbf940039bfda6d8a50d3e876ba510d7080565c24319b, revision 200. A rollback must reuse the canonical narrow Web-only route with a fresh actual baseline; do not reset unrelated settings or reapply withdrawn policy changes.

## Preview ingress boundary and remaining work

Read-only Cloud Build 579043e8-88b7-482e-bb86-99305da85713 SUCCESS sampled the only ready MQTT bridge at 04:14:07 and 04:14:20Z during the actual preview connection. Both samples show one /ws/sd client, one fallback-demand client/camera, zero received MQTT frames, zero sent WebSocket frames and zero backpressure drops. Demand publications increased23→25. The bounded correlated log extraction returned no relevant failure events; that absence does not prove every upstream component healthy. Private originals and allowlisted results are retained under artifacts/customer-windows-handover-20261024/preview-inspection.actual.json and the corresponding release-evidence prefix.

**Fresh JPEG acceptance remains open:** no JPEG reached the Hub bridge during the test. WebRTC working does not prove JPEG publication. These aggregate counters locate the unproved source/broker-to-bridge boundary; they do not identify whether the publisher, broker topic/ACL/subscription or another upstream leg is responsible. Do not attribute this to connector code without evidence, alter its bundle, flip global flags or make another speculative Web release.

The first tab-scoped blocking attempt did not establish blocked requests and receives no fallback-test credit. After bounded Astra advice, a separate existing product LPR view with no surviving video peer established actual inspector blocking and an authenticated preview connection. No test-only public API or product fixture framework was added.

Full automated auth-entry/protected-route matrices, controlled seven-source startup, applied policy ACK, unattended operation and offline customer playback were not completed by this repair. Actual Admin login/protected Live/LPR access, Cloud authorization/lifecycle regressions and five available real-camera SD plus Gate HD are the stated scope. Customer equipment remains offline. Existing source-only policy tests were located but not rerun or counted as current staging acceptance.

## Review and preservation

### Later JPEG worker repair and actual preview result

The Hub JPEG worker was disabled and absent. Its processor role lacked fallback-demand READ, its RTSP capture lacked the signed-reader contract, and its existing service account lacked access to its credentials. The repair enables the existing worker, adds the exact demand subscription, obtains a fresh demand-scoped signed SD reader ticket per capture, and uses a dedicated five-key CSI provider with five existing-secret IAM grants. Background refresh remains off and the AI endpoint remains blank. No connector bundle operation or withdrawn peer-policy implementation was used.

Native Terraform95790f7b applied exactly five grants and replanned with zero remaining targeted changes. The earlier readonly provider-lock failure was repaired by verifying the original archive hashes and adding only two same-version Linux h1 hashes; native07a350d9 proves readonly initialization/validation. No secret payload was changed.

All three affected images are built from4585582394485b2ec0800df0f26c89cb20f26fd6: Gatewayf85d38e0/b27a7974, controller3950ecfb/93abc4a5, processor9f727c7a/23653e22. Nativec0513cc4 passed187 Gateway,192 controller/runtime,178 Python and485 finite release-control assertions. Whole-source equivalence binds the check-only changes to unchanged image inputs. The unrelated existing ai-sync.mock-e2e integration remains explicitly omitted because its Topology dependency does not compile; no pass is assigned to it.

Canonical release988b7048 dispatched one Helm upgrade, returning success for202at06:45:20Z. Its aggregate result remains FAILURE: new-processor template postproof compared Kubernetes termination-message defaults inconsistently. Original effect ledger/error remain immutable. Source correctionfb9adcb94 clones both templates and fills only absent documented defaults, preserving explicit nondefaults. The first read-only proof exposed the same defaulting class in ConfigMap-volume mode420; the complete captured template was then compared in one pass and embedded as a regression fixture. A later check exposed phase-specific processor/ACL messages incorrectly treated as permanent configuration. Exact source-writer transitions and bound hashes are now validated, while grace duration, state, conditions, generations, references and security settings remain enforced. All177 captured existing protected objects had no unexplained differences. Final source53a5b3a01 passed506 finite cases and all10 strict read-only proof groups in native7e93c755-b298-4571-b1ae-7362db15d208 SUCCESS, with36controllers/all35originalUIDs, actual202deployed, exact chart/values/manifests/hooks, image pins, ACL/CSI/network policy, workload readiness, owner registries/authority/key and no-send flags preserved. Original failed jobs remain failed; no second Helm or image rebuild occurred.

Actual Gate preview is verified: authenticated /ws/sd returned101 with no URL ticket, both video-offer routes were inspector-blocked only in the owned browser tab, ten distinct binary JPEG frames arrived and displayed on400x240canvas, while the video element remained0x0. Private screenshot and sanitized receipt are at artifacts/customer-windows-handover-20261024/jpeg/browser/gate-fallback.actual.*. This proves actual images, not only a socket handshake.

Active observationc4538f57 SUCCESS: four received MQTT frames and four sent WebSocket frames between samples, zero drops, no sampled processor errors. Native runtime smoke passed all five checks: health, deep health, login, unauthenticated browser API denial and query-token rejection. After closing the preview, idle8bf4370e SUCCESS shows zero socket/fallback clients/cameras and no new frames across two samples. Internal decode-attempt stability is not instrumented; that stronger claim remains unproved. All tab-only blocking and service-worker bypass were restored.

All five available Pi Box SD videos advanced at960x576 between06:55:16.826–06:55:25.710Z. Gate HD advanced at2960x1664 with the other four SD videos continuing; fullscreen HD and SD companion advanced between06:56:49.554–06:57:10.508Z. Closing returned the grid to five960x576SD streams, all advancing between06:57:50.826–06:58:47.797Z. Named cameras were Gate Camera, Floor Entrance, Reception, Dubbing Studio and Refresh Area. Detailed timestamped samples are saved under jpeg/browser/. The temporary test tab was closed after restoring its networking; no test video session is intentionally left running. These are bounded actual checks, not unattended endurance or offline customer-device acceptance.

Rollback baseline for the JPEG repair is actual201: restore that stored chart and values through the canonical Cloud Build/Helm entry point, including the three previous image pins and disabled processor. Do not redeploy consolidated unrelated code, touch the connector, alter DNS or delete secrets. The five narrowly scoped IAM grants can be revoked separately only through a reviewed Terraform plan after the worker is disabled. No rollback was performed. The worker, both Gateway aliases and configuration controller were deployed; the broker rolled for its ACL hash, and the unchanged MQTT bridge recovered after broker reconnect/restarts. Existing Web image was preserved.

Full automated auth-entry/protected-route matrices, all-camera/role combinations, offline Lenovo receipt/application, decode-attempt stability and unattended endurance were not rerun or established. Actual authorized Admin login, LPR/Live journeys, bounded JPEG/SD/HD tests and native runtime/security smoke are the verified scope. The temporary test tab is closed; no fault-injection setting is intentionally left active.

### Earlier Web-only review (revision201)

Native code/Ponytail and adversarial reviews completed with no remaining finding after the two presentation races were fixed; the adversarial test review was summary-only. Astra reviewed the deadline/release approach and both preview alternatives. External Claude review was unavailable due expired OAuth; no outside-review pass or reusable final full-tree review binding is claimed. Developer-experience inspection used actual browser login, Live, LPR and classified transport outcomes; no broad SDK/community audit or fabricated score is claimed.

All application changes stay in the nine Web paths; documentation and current task state are the only additional tracked changes. The original master baseline already contains the peer-policy withdrawals; no peer-policy runtime or connector changes were added. Only the authoritative repository and retained mobile worktree exist. Useful code and image-source commits are pushed to their named branches; final result documentation is saved in the concluding evidence commit. Raw HAR, credentials, enrollment files, private Cloud output and CCTV screenshots stay outside Git.
