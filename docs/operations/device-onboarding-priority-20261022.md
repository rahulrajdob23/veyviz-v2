# Priority: topology, device enrollment and streams

Human priority, 22 October 2026: complete the product journey below before unrelated audit, labels, Reports or mobile work. Preserve those assignments; do not discard their source. **Do not inspect or modify the separate Linux/Windows connector bundle or its implementation.**

Latest human steering: the human will test the real camera/connector after fixes are implemented. Do not wait for an RTSP address to qualify and deploy the independent product fixes. Do not substitute a fake source or claim actual stream playback from setup proof. The current camera draft remains unsaved; real-source handoff/testing belongs to the human once the product is ready.

## Ownership and scope

- Root: Inventory camera identity/save semantics, final integration and this checklist.
- Authorization worker: zone creation/update permission contract through Gateway, IAM and Topology, including source/destination authorization and transactional race protection.
- Devices worker: Hub Devices mapping-result contract and accurate mapping/enrollment guidance.
- Existing release owner (`01a15881-dc63-78f1-8073-dab9219753f1`): sole Cloud/Helm/runtime mutation and initial site/header/timezone browser custody. Root must obtain custody before browser authentication or effects. No duplicate jobs.
- Astra: bounded product-only plan and consequential alternatives. No acceptance awards from planning.

Use only `veyviz-staging`. Server checks/builds run in Cloud Build; product UI tests run directly in staging. Never change working camera permissions, certificates, provider routing or feeds to manufacture a disposable test.

## Product identities

- Site contains floors. A floor is the existing Topology Agent entity.
- Zone references floor ID. Camera references floor `agentId`, site and optional zone.
- Camera registry `id` stays stable on edit. Its source `cameraId` is a separate identifier.
- Device is a separately enrolled machine identity. Device ID need not equal floor ID.
- Camera publish mapping uses source `cameraId` **and** floor `agentId`. A floor-only mapping does not authorize camera publication.
- Human HD viewing and AI `hd_ai` access are separate authenticated consumers. The AI consumer must be an authorized service client; a human session or publishing device is not a substitute.

## Product assertions, in execution order

| Step | Actual action and completion proof | Current state |
|---|---|---|
| 1 | Create disposable site through `POST /web-api/sites`; reload exact returned ID, name and reporting timezone/day-start. Verify wrong-tenant/unauthorized denial. | Backend deployed192. Release owner created setup-proof-20261022 / Device Setup Proof / Europe/London07:00 and refreshed it; root independently observed the saved values in a new browser tab. Negative cases remain unproved. |
| 2 | Create floor through `POST /web-api/agents/register`, bound to that site; cold read shows exact site and floor. | Root created setup-floor-20261022 / Device Setup Floor through the actual staging form; returned floor card shows Device Setup Proof. Cold-read qualification still to retain. |
| 3 | Create zone through `POST /web-api/zones` with floor ID; reload parent. Authorized scoped writer succeeds; wrong-parent/foreign/revoked access denies. | Root created Setup Zone and observed 1 registered, correct floor and bounds0.1/0.1/0.2/0.2. New scoped-authorization code reviewed, not yet Cloud-qualified/deployed. |
| 4 | Register camera through `POST /web-api/cameras/register`; reload registry/source IDs and site/floor/zone. Rename preserves registry ID. Omitted flags/labels preserve values; explicit Unassigned persists; valid intentional assignment succeeds. | Root correction underway; no Cloud/runtime pass yet. |
| 5 | Create disposable Device through `POST /web-api/device/enroll`; select that returned device. Optional creation site/camera metadata is not a mapping. | Existing implementation traced; UI guidance correction underway. |
| 6 | Save floor mapping through `POST /web-api/device/:deviceId/mappings/agents` (`agentIds:[floorId]`), and camera mapping through `/mappings/cameras` (`cameras:[{cameraId:sourceCameraId,agentId:floorId,siteId}]`). GET mappings confirms exact pairs. Wrong-floor/foreign camera rejects without changing stored mappings. | Actual fixture IDs/readback not yet delivered. |
| 7 | `GET /web-api/device/mappings/resolve?agentId=…&cameraId=…` displays owner-returned `{data:[{deviceId,status}]}`. Empty, error and inactive states remain distinct; a mapping result is not publish authorization. | Confirmed UI response mismatch; correction underway. |
| 8 | Request `POST /web-api/device/bootstrap-token` for the disposable active mapped device, then download the returned enrollment JSON. Privately verify selected identity, mapping and expiry metadata. Do not log token/private contents. | New-device fixture/readiness required. No connector implementation inspection. |
| 8a | In Inventory → Cameras, explicitly enable this new camera's **AI HD** switch when disabled. Read back the owner policy/version, publication and runtime application. Preserve the existing delivery mode; do not switch working service clients or SD modes. | New-camera AI HD defaults off; device mapping alone does not enable it. |
| 9 | Existing external connector consumes that file, activates its identity and publishes the mapped camera. Confirm actual arrival against exact mapping. | External runtime/host prerequisite, not proved by setup or a downloaded file. |
| 10 | Authorized Live user opens HD; prove decoded moving frames, dimensions/frame progression, renewal and reopen recovery. | Requires actual publisher and accessible camera source. |
| 11 | Authorized AI service client obtains `hd_ai` access through existing AI-session/read-access flow; prove actual decoded frames, renewal/recovery and unauthorized denial. | Requires actual publisher and authorized AI consumer. Preserve parallel authorized use. |

## Readiness packet before dependent execution

Record actual staging actor/tenant, granted permission, returned site/floor/zone/camera/device IDs, accessible camera source, original state, expected result and evidence location. Never fabricate IDs or count an assignment as delivered readiness. `topology.device_identity.configure` is required for device administration; topology write permission alone is insufficient.

Initial enrollment issuance requires an active device, no active certificate, at least one valid floor/camera mapping, and floor identity in every camera mapping. Generate the short-lived file near external handoff. Do not revoke a working device certificate for this test.

Proof artifacts belong under `artifacts/product-audit-fixes-20261022/device-onboarding/`; private enrollment files stay outside Git. Preserve existing release/acceptance receipts and distinguish source-fixed, Cloud-qualified, deployed and staging-proved. No whole acceptance-family award follows from this sampled journey alone.

Viewer HD uses Live's HD control and `/web-api/live/hd-leases` with `camera.streams.read`; it does not require AI HD policy. The separate Inventory AI HD switch requires admin plus `camera.registry.write` and PATCHes `/web-api/cameras/:registryId/stream-policy`. New-camera policy defaults `aiHdEnabled:false`; after enabling, saved/published/awaiting application and applied are different states. The existing cloud delivery mode uses the `hd_ai` path; direct delivery has its own authorized AI-client configuration and must not be silently selected.

Camera RTSP source is currently required by the form, Gateway and persisted model. Correct the misleading optional label to match that contract. Allowing registration without any source would be a separate draft-camera product decision, not an implicit change made during this fix.

## Release discipline

Finish the already-qualified site correction first. Do not block it on unrelated label work. Then qualify the complete topology/device source closure in Cloud, review it, and release only affected images via the existing canonical route. Respect the held Topology archive exclusion when preparing isolated release source. One failed correction requires a bounded Astra alternative; no unchanged resubmission.
