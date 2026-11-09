# Historical runtime proof readiness

Read-only preparation, observed 2026-11-09 01:59:21 UTC. No recorder, connector,
phone, provider, browser or deployed service was contacted or changed. No new
runtime lease is created by this record. Every runtime matrix row below is
**NOT_RUN** for the qualified Recordings source and connector pair.

## Evidence and ownership recovered

- Application qualification: [bccf receipt](bccf-qualified-source-pass.json),
  source `ba38bfd937421ce23bb97e2db1fc570c281c5975`, 2,382 passed, zero failed/skipped.
- Connector qualification: [3490 receipt](3490-connector-source-pass.json),
  source `af667aef76f58f6f657b7a8625421aaa167cc194`, 110 source-fixture passes,
  zero failures/errors/skips. Neither qualification establishes installation.
- Connector source handoff and custody, in the separate managed connector worktree:
  `docs/RECORDINGS_HISTORICAL_SOURCE_HANDOFF_20261108.md` and
  `docs/recordings-historical-input-custody-20261108.json`. Installed build/config,
  recorder model/firmware/channel and available Pi capacity are explicitly UNKNOWN.
  Custody's older NOT_RUN source-test label is superseded only for the exact source
  scope of the authenticated 3490 receipt, never for hardware.
- Selected JSON properties of the existing operational ledger were inspected at
  `E:/vw/veyviz-mobile-app-v2/artifacts/veyviz-readiness-963d39125/ledger.json`:
  `handoff_r3_execution.externalWorkstreams.recordings`, `recordingsQualificationJoin`,
  `activeRuntimeOperation`, `activePhoneOperation` and relevant `leases` owner/status
  entries. No ledger changes were made. The Recordings join still names an older
  119-assertion source and `installed:false`; it is not current deployment proof.
- Sole staging effect ownership remains `/root` in that separate ledger. Its
  recorded home-only operation is terminal installed/UI-not-run. The separate
  phone operation `m1-phone-31-to32-20261109T015722Z` is
  `REVIEWED_ADMITTED_NOT_INVOKED`, with recorded completion bound
  `2026-11-09T03:27:22.607321+00:00`; provider and cluster effects are false.
  This snapshot does not renew, transfer or reuse that operation.
- Historical hardware notes identify `pi-client` and five KGF cameras, not a
  currently designated historical fixture. `docs/edge/tpc-rpi-and-streaming-runtime-readonly-proof.md`
  contains a July Pi snapshot; `docs/product-readiness/tpc-stream-proof-final.md`
  records a failed 120-second ten-publisher continuity run with 47,015 dropped
  packets and thermal/throttling history. These are historical diagnostics only.
  Their old target/configuration is not a permitted current deployment target.
- Existing external proof records in
  `E:/vw/veyviz-mobile-app-v2/artifacts/product-proof/` remain BLOCKED:
  `live-tab-sd-stream-proof.BLOCKED.json`,
  `service-client-hd-ai-stream-proof.BLOCKED.json`, and
  `simultaneous-sd-hdai-stream-proof.BLOCKED.json`. They do not prove NVR history.

## Required private fixture and finite leases

The release/device owner must bind one approved device and recovery artifact to
the tested connector/app source before any installation or fault injection. The
private fixture must name the actual Pi model/OS, canonical tenant/camera, enrolled
connector/certificate/boot, trusted recorder/channel/source/version, recorder
model/firmware, H264 track/profile, and finite retained UTC interval. Capture a
safe digest of the source mapping, never its replay URL or credentials.

`RECORDING_HISTORICAL_SOURCES_FILE` is the existing private connector configuration
entrypoint. It must map enrolled canonical cameras to pinned private recorder IPs
and `rtsp-clock-h264-v1`; current tenant/connector/boot come from enrollment. A
mapping alone is not capability proof. Require actual OPTIONS/DESCRIBE support,
finite SDP clock range, successful PLAY Range/RTP-Info and fresh signed advertised
capability. Retain old Live configuration, installed artifact/config digests and
rollback ownership. The heavily dirty original connector checkout remains intact.

Reserve explicit exclusive windows for (1) connector install/recovery, (2) the
recorder/channel and its session capacity, (3) the browser actor/peer, (4) any phone
action, (5) five-SD-plus-history load, and (6) disconnect/crash/certificate or
permission revocation. Record fixed durations, stop conditions and restoration
checks. Do not stop a shared connector or revoke a shared certificate as an
unreserved experiment. The UTC reference must independently identify known
recorded events/frames and recorder clock offset; an on-screen wall-clock timer,
requested seek time or reader ACK is insufficient.

Controller-only presence checks found no inherited
`RECORDING_HISTORICAL_SOURCES_FILE`, `VEYVIZ_SERVICE_CLIENT_CERT_PATH`,
`VEYVIZ_SERVICE_CLIENT_KEY_PATH` or `VEYVIZ_RECORDING_MEDIA_FILE`, and no local
SSH config/`pi-client` alias. These observations establish only this process's
configuration, not absence of private device custody or other authentication.
No secret value or private URL was read into this record.

## Minimum actual-device matrix

| Gate | Concrete action and required observable result |
| --- | --- |
| Identity/build and idle | Join installed app/image and connector artifact/source digest, active enrollment/cert and trusted source/version. Hash actual running MediaMTX executable and actual path profile. Recognized engine/version/config must match the contract allowlist. Browse/scroll/select/deep-link while observing zero new recorder readers, peers and SD/HD leases before explicit Play. Older/unknown capability remains unavailable. |
| Direct playback | Explicit Play on the finite authorized source/window; actual nominated ICE candidate pair is non-relay. Record a decoded/rendered historical frame, original source binding and exactly one upstream reader. No Live/cloud fallback. Include wrong tenant/camera/user, expired grant and altered source/SDP proof denials. Route echoes and ICE connected alone do not pass. |
| Forced TURN | Reserve a controlled direct-unavailable network condition; prove the actual nominated pair uses relay candidates and relay-only policy. Decode/render the same authorized history with one upstream reader. Record relay protocol, credential deadline, restoration and no credential values. A TURN URL or admitted `route:turn` is insufficient. |
| Presented-frame UTC | On Web, join owner-approved source-signed epoch, actual engine profile, exact current command/route/peer/answer and rVFC `rtpTimestamp` to an independently known recorded frame/event. Verify mapped UTC within the authorized interval and measured recorder offset. Missing map/metadata or identity change remains unverified. Native has no supported presented-RTP hook: keep its frame-clock capability off; do not award native UTC from decoded-frame/ACK observations. |
| Seek/pause/resume/rate | Seek forward and backward across known recorded events: old source socket closes before fresh PLAY; publisher remains stable; buffered old frames cannot acquire the new UTC epoch. Pause only if actual OPTIONS/PAUSE succeeds; resume requires new actual PLAY Range/RTP-Info and epoch. Observe bounded pause expiry. Current connector rates are `[1]`; hide/deny unsupported speeds rather than claiming speed support. |
| Renewal and source isolation | Continue beyond multiple 30-second lease cycles and an actual short TURN credential boundary. New current grant/SDP/peer/ICE must render fresh frames while preserving the same upstream reader/session and appropriate epoch. Test stale offers/controls/ACKs, source-version/boot replacement and current permission/cert revocation; no old answer or frame map may be disclosed. |
| Exit/disconnect/crash | For separately reserved browser exit/background, network/control-plane loss, reader fault and connector process restart/crash, observe watchdog/lease stop, socket and dedicated process/peer release, durable pending state until authenticated current close proof, and eventual actual slot release. Unknown physical disposition remains pending. Verify recovery does not kill/reuse a foreign Live process; reconnect does not duplicate readers. |
| Pi five SD + one history | Measure before/during/after the existing five SD streams plus one admitted history session on the designated Pi 3B+ or explicitly recorded substitute. Record per-source/peer counts, displayed continuity/drop/reconnect data, CPU, memory/swap, network, temperature/throttling and cleanup. Preserve existing limits and Live priority; excess admission is refused with actual resource classification. Prior ten-path failure supplies no spare-capacity proof. Freeze duration/continuity limits in the actual lease before starting. |
| Tenant purge ordering | On a designated disposable tenant/source only, prove current authenticated reader closure before source/cert/IAM deletion. Inject close failure and retain source/cert/slot/pending receipt; retry completes only after actual disposition. No current shared tenant/device is a disposable fixture. |

## Existing execution seams, not substitute proof

- Human Gateway: `services/api-gateway/src/api/recordings/historical/historical-sessions.controller.ts`:
  `GET /api/recordings/historical/sources`, `POST .../capability`, `POST .../sessions`,
  `GET .../sessions/:sessionId`, `POST .../control`, `POST .../sessions/:sessionId/close`,
  and the broker's human-scoped `POST .../sessions/:sessionId/transport-result`.
- Enrolled machine Gateway:
  `services/api-gateway/src/api/recordings/historical/historical-device-sessions.controller.ts`:
  `/api/device/recording-historical/{capabilities,acknowledgements,commands}`.
- Web: `apps/web/components/recordings/historical-recording-player.tsx`,
  `historical-client.ts`, `historical-frame-clock.ts`; existing authenticated BFF
  `/web-api/recordings/historical-transport/{offer,session,ice}` forwards to the
  existing `/signaling/historical/{offer,session,ice}`. Use the actual product UI
  and scoped actor. No separate real-NVR acceptance runner was found.
- Connector: `app.py` MQTT registration; `historical_runtime.py`,
  `historical_rtsp.py`, `historical_media.py`, `historical_clock.py` and
  `historical_device.py`. `HistoricalMedia.frame_clock_profile` and
  `HistoricalRuntime._transport_frame_clock` gate actual build/profile evidence.
- Existing source oracles: six `tests/test_historical_*.py` modules in connector;
  application historical service/Mongo/purge-sequence/enrolled-adapter suites;
  Web historical-client/frame-clock/player suites and signaling transport suites.
  Their qualified fixtures do not run the device matrix above.
- `tools/k8s/media-proof/check-turn-signaling.mjs` inspects manifest/source contracts;
  it is not nominated-pair proof. Connector `scripts/measure_mediamtx_webrtc.py`
  launches synthetic MediaMTX/FFmpeg sessions; it is neither a real-recorder test
  nor an authorized laptop product harness. Neither is a replacement for the UI
  and actual device/recorder/lease joins above.

## Provider boundary

`tools/external-service/service_client_lpr_recording_live_proof.mjs` and
`tools/external-service/alert_media_upload_live_proof.mjs` are existing controlled
producer entrypoints; `native-media-upload.mjs` uses actual bytes/size/MD5 and the
returned native method/headers before owner ingest. They require separately
designated mTLS actor, canonical camera, disposable media and exact registered
binding/provider fixture, with a provider-effect lease. No credential availability,
bucket policy, native versioning or endpoint behavior is inferred here.
The Recording producer also writes LPR; it cannot be run unchanged under a
media-only provider-effect lease. The provider readiness worker independently
found no reserved GCS/S3 fixture receipt in its inspected configuration and is
preparing that separate safe handoff; default bindings remain empty. Existing
visibility proof has an older signed-URL/default-host oracle and must not be
treated as compatible private-HTTP acceptance without review.

GCS resumable and S3 single-part multipart must each prove native terminal
completion/version/hash, private range/HEAD/cancellation, current holds/retention,
exact-version deletion and uncertain completion/abort recovery under their actual
endpoint. Do not award S3 from GCS, or B2 from S3. B2 native writes/hold inspection
and NAS/SSD immutable delete/export remain unsupported; supported read paths need
their own configured endpoint/volume evidence. Legacy/unknown in-flight PUTs stay
held. Provider effects and DB-server restart/crash proof remain separate owner
gates; this readiness record performs none of them.
