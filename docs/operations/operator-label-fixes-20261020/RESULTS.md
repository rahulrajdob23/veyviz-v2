# Operator label repairs — 20 October 2026

All L01–L26 from [the audit](../operator-label-audit-20261020.md) remain required. Source changes, Cloud checks, deployment and actual runtime proof are distinct states in checklist.json. No finding is accepted from a build or sampled surface alone.

## Decisions

- Machine identities remain stable; configured labels are exact, built-ins localized in English/Arabic, missing labels truthful and localized. No separator-derived labels.
- Technical codes appear only in deliberately opened, server-authorized admin Troubleshooting details.
- TEST REPLAY stays visible independently of labels through all output paths; structured provenance and existing explicit markers are retained.
- Current screens resolve current authorized names. Deliveries capture immutable presentation before enqueue; new reports snapshot names at generation. Existing sent messages and saved artifacts stay unchanged.
- Root alone owns Cloud Build, deployment, browser, phone and external delivery effects. Approved sends: bounded TEST REPLAY cases only to existing Operator WhatsApp and configured test email, never historical resend/bulk delivery. Mobile provider no-send stays unchanged.

## Current state

Implementation snapshot `03c86d4f4edd0719c92107a5b9147c871b9eac57` is pushed. Cloud qualification `36457dc1-cb63-4088-9f71-ff4c029c9200` failed; original receipt and full log are retained under `artifacts/operator-label-fixes-20261020/checks-36457dc1/`. All six corrected product groups passed in Cloud `ff43d93f-5bf3-418c-a176-63e46b3d6adf`; that overall build failed release-fixture setup. Complete guard checks passed separately in `a9325d67-0924-4386-afb8-778a1889e18f`. No label deployment or runtime acceptance is claimed.

- Latest human direction: verify English only. Retain Arabic implementation support, but Arabic tests and actual delivery verification are excluded and must not be reported as passes.
- Use the existing registered **Operator** WhatsApp route and current template pipeline. Do not access WhatsApp Manager or Meta administration, or change provider/template configuration. The current five-parameter v2 template has no alert-link field; L06 stays open pending an allowed way to deliver the required link. L07 remains unverified under the English-only scope.
- Before deployment, coordinate with orchestrator chat `01a135f9-7b5e-7112-99ff-beba6389f179`. Coordination acknowledged: this root remains sole release operator. The human-directed Gateway hold was released. Prioritize the isolated scoped-Live Gateway fix, then the isolated Web preview-warning fix, before the label release. Preserve concurrent Reports and live Gateway edits.
- Actual read-only Cloud baseline `a093474c-17ba-46a5-b1d3-4233c31c1b96` captured Helm revision 183 and 35 controllers. No release occurred.

| Source owner | Findings |
|---|---|
| root | Shared contract; L08, L09, L26; integration and release |
| notification_labels | L01–L07 |
| mobile_labels | L10–L12 |
| resource_ui_labels | L13–L19; L25 LPR |
| report_labels | L20–L21 |
| admin_ui_labels | L22–L25 |

## Review limitations

Native CEO, design, developer-interface and engineering plan reviews completed. External Claude review failed authentication; Jev returned expired-key 401. These are not external approvals. Archex/QMD query tools did not provide usable current retrieval; bounded exact source searches are the fallback. RTK and Ponytail full are available. ADHD output skill 0.4.1 was read; no profile configuration changed.


### Web alert labels — L08, L09, L26 (source handoff)

Owner: alert_web_labels. Root retains all Cloud Build, staging, browser and release effects.

- L08: `apps/web/lib/alert-taxonomy.ts::alertTagDisplayLabel` maps only reserved system tags through the shared English/Arabic terms. Alert list/detail chips and filter choices reuse it; custom authored tags remain exact. Replay tags are projected first so the three-chip limit cannot hide the marker. Explicit TEST REPLAY also survives current camera-name substitution in historical/live rows and dashboard cards/detail.
- L09: dashboard computes `typeLabel` through `resolveAlertTypeDisplayLabel` with its current tenant taxonomy and locale. The helper delegates to the shared operator presentation boundary; configured renamed built-ins/custom labels (including code-like names) take precedence, unchanged built-ins translate, missing unknown types show localized unavailable copy. Dashboard list/card/detail use that projected label.
- L26: all existing list/detail/dashboard detection-count translation calls retain the numeric count; root owns the ICU English/Arabic dictionary repair for singular and Arabic plural categories.
- Upstream resource projection: `use-mock-data.ts` no longer substitutes camera, floor or zone IDs into name arguments. Agents/zones/snapshot preserve exact configured names and use truthful unavailable labels, localized where those hooks project fallbacks. `location-label.ts` no longer maps specific IDs to fake names, title-cases slugs, corrects authored spelling, or invents a camera identity from context. Alerts resource filters and list rows no longer fall back to raw resource IDs.
- Troubleshooting: `IncidentSummaryDetails` requires effective admin role plus `alerts.alerts.read` before rendering provenance, and retains a closed `details` disclosure. Normal measurements remain readable. This UI gate depends on root's API Gateway non-admin redaction for data protection; UI hiding alone is not acceptance.
- Added/updated regression sources: `apps/web/lib/alert-taxonomy.spec.ts` (reserved/custom tags, renamed/custom taxonomy, safe unknown and Arabic labels), `apps/web/lib/location-label.spec.ts` (exact authored names, absent names, removal of fabricated mappings/context naming), `apps/web/components/alerts/incident-summary-details.spec.tsx` (viewer/admin/no-read-access disclosure).
- Source review: bounded caller search and `git diff --check` on owned sources completed. No tests, app builds, staging/browser assertions, runtime effects or commits ran in this worker. Required Cloud Build tests and original actor/site/tenant/English/Arabic/replay variants remain root acceptance work; no family completion claimed.
- Cross-owner caller search: recordings had ID-as-name arguments; root delegated those to the resource-surface owner. Root owns shared isTestReplay legacy incidentSummary support and ICU troubleshooting/count labels.

Web handoff final source review: removed the Alerts primary-summary fallback to formatAiRuleAlertSummary because it concatenated technical rule IDs/hash into operator copy; readable owner summary or taxonomy type now supplies primary copy. Snapshot fallback also no longer invents workspace/site identities from dashboard config.

## Coordinated isolated Live fixes — 20 October, 11:10 UTC

Gateway canonical Cloud job `0922c616-bc39-45ea-980a-cef9816d2fd4` was submitted from frozen controller `6dd07d87d088f73ca4a2ef2b253f152879f7407e`, targeting Helm183 to184 and only Gateway digest `0867dff01e7a60a4fa9e7f3998d7d7412385ba47738f288abeeffa617a6220ee`. Isolated application source `ac5489cfee761947067db6dde1de274de3ce0957` excludes label changes. Image95ba5adb, strict Gateway checksff0ccdf4 and guardchecksa9325d67 passed; runtime job is WORKING, convergence is not yet claimed. Original receipts and capsule: artifacts/operator-label-fixes-20261020/gateway-priority/. The orchestrator received the actual job ID.

Isolated Web source `db09d37fd506d50c9a21dceea7dc45d005062be3` applies only b7e0bd5 behavior and 2f6bb93 locked test dependency over that base. Web image Cloud `53752273-2aa9-435d-ac69-6c146a3fe135` passed with digest `f38345cf9b00460f843c52b06e1a9eb3c21b75ece4b3e6c133839e1ad6c803e9`; exact focused checks `0b4256a2-b2c5-4ab3-ab55-e92836670aec` passed42/42 tests,3/3 suites,zero skips. Complete Web guard qualification `e2aafa28-17ca-4393-b4c3-ad8e910dc827` passed. Canonical Web-only Helm Cloud `b905a317-2463-437c-ae2d-1217a2926419` was submitted from frozen controllerc81e16aa9 against fresh actual184, targeting185 and preserving Gateway0867. APK28 owner retains the phone through the orchestrator. Native29 build215edacf was canceled to prioritize these fixes and remains deferred. These Live releases do not close L01–L26 findings.

Gateway Cloud0922c616 subsequently completed SUCCESS. Actual Helm184 is deployed; core generation190 and alerts generation112 are observed, ready/available/updated1/1 with digest0867dff. Runtime proof confirms one Helm dispatch, full35controller/render/chart/settings/HPA/protected-image preservation, unchanged authority marker/key metadata and mobile no-send. Exact readiness handoff sent through the orchestrator. Postchecks90185ad6 retained runtime5/5 and auth-entry10/10 passes; protected-route helper refused `demo` before login because that realm is absent from the deployed catalog. No account or configuration changed. Corrected postchecks7cbf5024 use configured `sparemate` and wait for Web Cloud SUCCESS before testing.

Web attempt `b905a317-2463-437c-ae2d-1217a2926419` failed at baseline capture with **zero Helm dispatches**. Root had incorrectly retained revision183's full chart fingerprint after the successful Gateway upgrade. The guard expected390decf but read903c5fa from actual revision184. Original outcomes, metadata and error are retained under artifacts/operator-label-fixes-20261020/web-priority/runtime/failure/.

Astra LOW independently computed the entire actual184 stored-chart hash, confirmed the same mismatch and recommended correcting evidence inputs without a code change, image rebuild or weakened guard. Root reconstructed the chart archive using the existing `writeChart` function from the same actual184 stored release; values, manifest, hooks, metadata and runtime snapshot are from that capture. Corrected full chart SHA is `903c5fa9304e99d84f54478bc6873c839ee6a420317c8a934691c5bdf0b76845`; archive SHA is `19acb529c1e71a64a072025400d75e14b514b0dc833bdbd24dc6389581a89cf7`. These are distinct checks. Future baseline assembly must derive both from the actual target revision, even when semantic chart preservation passes.

The single reviewed corrected Web canonical request is Cloud `6e849bee-405a-4609-98ae-3578cc969a0d`, targeting185. Existing qualified Web digest and checks remain unchanged. Postchecks `1ddcdf76-b378-4fa4-b2b3-1e93b813a4bf` wait for that exact job's SUCCESS; prior7cbf5024 is retained as dependency-stopped, not a product test failure. Actual185 convergence is still pending.

## Current state after coordinated Live releases

Corrected Web Cloud6e849bee completed SUCCESS at actual Helm185. Web generation544 is observed and ready/updated1/1 at digestf38345cf; Gateway0867 remains ready (alerts112 at1/1, core191 at2/2). Full35controller/render/chart/settings/HPA/marker/key/no-send preservation passed. Proof: artifacts/operator-label-fixes-20261020/web-priority/runtime-corrected/proof/.

Post185 Cloud1ddcdf76 failed its final status gate: runtime smoke5/5 passed; auth-entry10 passed with one retry; Admin and Viewer matrix attempts failed at callback session bootstrap before protected-route traversal, while the signed-out case passed. Full original output retained under web-priority/postchecks-corrected/private/. No unchanged retry or protected-route acceptance is claimed. Orchestrator separately retained actual Kapil five decoded streams and foreign403, with backup-fault/Admin browser assertions still unobserved, then handed back the release window. Its budget applies to its separate work; the original label scope remains authorized here. Mobile APK30 recovery/brightness stays separately owned; no phone or native artifact interference.

Label source review found a missing authoritative batch contract for current rule and detection-area names. Added a tenant-scoped Topology read over at most100 registry IDs, preserving names and omitting foreign/missing records. Regression sources cover tenant ID collisions, renames, deletion, permissions and lookup count. Alerts consumes the batch, keeps detection areas separate from inventory zones, and freezes delivery names. Missing referenced detection areas show unavailable copy. Web normal detail views expose authorized names to operators; raw provenance remains admin-only. Exact configured whitespace and code-like labels are preserved.

Reports source review confirmed rule/geometry fields are not rendered by current email, HTML, PDF or template paths; no unnecessary drawing lookup was added. Existing generation-time name freezing remains. The full release now has six affected images, adding Topology as an owner before consumers, and eleven Cloud check steps with seven product groups. These latest changes still require Cloud qualification and deployment; **0/26 findings have full runtime acceptance**.

Rollback for the active English Meta v2 path retains identical flat five-parameter payload fields alongside the snapshot; the previous sender reads those fields without re-rendering. SMTP subject/text/HTML are also captured flat. Added explicit legacy-wire parity regression. A previous sender must not be assumed compatible with future language/template/link contracts; retain the qualified snapshot sender if such jobs exist. No provider configuration or template administration changed.


## Corrected seven-group qualification   source240e8a2d3

Cloud7a90a766 FAILURE: Alerts243 tests, Gateway231, selected Mobile Experience6 and selected Reports assertions passed; release guard fixtures and guards passed. Topology could not compile the reintroduced held Recordings barrier imports; Web Dashboard lacked presentation typing; Mobile separately owned pool had strict baseline type errors. This is not a seven-group pass. Originals retained under artifacts/operator-label-fixes-20261020/checks-9eec954a2/.

Root corrected Dashboard typing and the historical tombstoned-rule name case in0708f744a. Mobile owner supplied2a8c63da0 (included as an ancestor). In the isolated label checkout only, e46d57273 reapplies the existing held-feature exclusion65c7868e, without Contracts/Recordings changes or loss of Drawing code. Read-only actual staging proof28710771 confirms the deployed Topology compiled site service has no Recordings barrier and retains runtime camera withdrawal and applied-generation checks. Removed barrier tests are not described as equivalent coverage. Main checkout's held feature remains untouched.

Final source240e8a2d34ef8ee0b33d5010659aefdf4685a975 is pushed on codex/operator-label-qualified-20261020. Cloud220d74c8-8c7d-422c-a6a8-4136a8f3737d is running the full11steps/7productgroups plus existing SitesService unit contracts. No images are built from failed9eec. Build only the six affected images from the same corrected source after qualification passes. No label deployment or provider send occurred;0/26 runtime acceptance. Existing Operator WhatsApp pipeline only, no Arabic testing or Meta administration; L06 link and L07 language gaps remain explicit.


## Superseding source and release order

Cloud220d74c8 completed FAILURE with six product groups passing (Alerts, Gateway, Mobile Experience, Reports, Web, Mobile) and guards passing. Topology implementation compiled; its new fluent-query mock required an explicit type. That test-only fix713d6c031 and related L24/L25 Drawing/Dashboard/Forensics bypass corrections5948c3b84 are retained in final application sourcee612b99053d1d36b7734bee2edc9bd1cd200ea63. Full Cloud39e98c4b-5351-4e95-a8ab-8ad82a97a420 is queued. Its Web group adds two English-only Drawing suites. Earlier failures remain failed; no images built yet.

Actual read-only baseline635faa78 SUCCESS captured revision185, full35 controllers, exact12 affected image slots and all six prior digests. Fresh entire stored-chart SHA1e2c1fa482cfbb388d9bb45aea5dcc4e018b551921c996836f32e38540e3f951 and chart archive SHA bd5036a651d6bf9c0142a1663f15b63269fbd79bdfab6bcce8b73dce4a7a391d come from that same actual capture. Originals: artifacts/operator-label-fixes-20261020/baseline185-capture/.

Astra independently identified the simultaneous Topology+Alerts owner phase as unsafe for immutable notification presentation: an old Topology pod lacks the new RPC and an unavailable result would be frozen even after recovery. Root is correcting only the closed release ordering: Topology convergence and capability first; Alerts+Reports next; Gateway+ME+Web last. Preserve all existing image-only/settings/chart/controller/no-send guards, with30-minute waited Helm timeout for each phase. Executor-only correction will have its applicable Cloud qualification; application images/checks remain bound to immutablee612 source.

The APK30 owner explicitly still holds all phone/artifact effects. No mobile handback, label install or downgrade is authorized by that coordination state. Root did not touch the phone. Browser preflight remains unproved after a stalled secure sign-in; no protected-route or label UI acceptance is awarded.


## Latest application and executor qualification

Cloud39e98c4b terminal FAILURE: six product groups and release guards passed, including both added Drawing presentation/recovery suites. Topology ran23 passing assertions; two batch-query expectations retained the obsolete withdrawn:false filter. Correction9825e8df3 (isolated524e74276) updates only those expectations; latest-tombstone behavior and tenant/batch requirements remain tested. Final application source524e74276ed177eae8cb97529a1fff16015ed220 is pushed; full Cloud521ed97a-8d6d-4720-b438-cfc47bc85274 WORKING. No application images built yet.

Executor-only source81f3469e39185c200a29484f2db57f8c75efc589 is separately frozen at C:/Users/rahul/.codex/worktrees/gateway-scoped-live/veyviz-mobile-app-v2. Three closed phases use30-minute Helm timeouts; fresh EndpointSlice UID/image joins and a bounded authenticated empty Drawing RPC precede new Alerts. Expected endpoint lag has a fixed120-second convergence deadline; other failures stop. Existing image/chart/settings/controller/no-send proofs remain. Applicable Cloudb94a9745-f76f-450d-a94b-69dd02ba476b QUEUED. Application/check/image source stays524; executor controls do not require rebuilding unchanged application inputs.

No label runtime effect, message send or phone action.0/26 runtime-closed. Latest browser response explicitly reports Browser Use resolving a paused document response; attempts stopped, authentication and protected routes unproved. Existing APK30 owner retains phone/artifacts; no handback.


## Current checkpoint   final navigation source

Cloud521ed97a SUCCESS at application source524e74276: all seven product groups and all eleven steps passed. Executor81f3469e Cloudb94a9745 SUCCESS: ordered phases, endpoint convergence/capability and existing preservation/no-send controls qualified. Original provider receipts are retained separately; neither proves staging acceptance.

Root found the notification alertId journey still combined an exact target with unrelated saved site/date/camera filters. Correctionfe487e4e3 (isolatedd2f6bd11b) makes exact requests page1/limit1/events, preserving server authorization and removing only incidental UI predicates. Exact results reject stale/denied/cache/realtime substitutions; new links select siteId=all and old links remain supported. Explicit close or user filter navigation clears only alertId, preserving other context. English regressions cover a successful row followed by same-ID403 and foreign empty result, parameter variants and exiting the exact view.

Final application source7577eaada9b55f432e1fbe2114b4e67029611d03 is pushed. FullCloud468a2b91-d0a0-4881-ac23-1324fca32d00 WORKING. Exact six-image request is prepared under artifacts/operator-label-fixes-20261020/images-7577eaada/ but NOT submitted until this final qualification succeeds. Executor remains independently frozen81f3469e. Coordinator received the three-phase plan and ownership handoff; phone/artifact effects remain held by APK30 owner.

No label image deployment, controlled provider message or mobile install yet;0/26 runtime acceptance. L06 WhatsApp alert link and L07 language evidence remain open under existing-template/English-only constraints. Rollback keeps previous six digests from actual185; reverse dependency order is consumers, then Alerts/Reports, then Topology. For a successful186/187/188 rollout, stored187 then186 then185 are the reverse image states; use the canonical Cloud/Helm path with waited convergence and full preservation proof, never blindly apply the forward phase order to a downgrade. Existing accepted/indeterminate deliveries remain immutable and unsent legacy jobs keep their compatible captured English-v2/SMTP wire fields.

## Current final-source qualification and image submission

Cloud468a2b91-d0a0-4881-ac23-1324fca32d00 / asia-south1 SUCCESS: all eleven steps and seven product groups at immutable application7577eaada9b55f432e1fbe2114b4e67029611d03. Focused English regression proof is distinct from staging acceptance; intentional exclusions/skips are retained in the original log. Six-image Cloudaa949b68-408b-4ea6-afa9-027209a08c87 was submitted from that same source; provider status initially QUEUED. Exact request and original operation receipt: artifacts/operator-label-fixes-20261020/images-7577eaada/. No label deployment or provider/phone effects;0/26 runtime-closed.

Direct browser sign-in reached test-an corporate password page; after existing credentials were submitted, response inspection stalled and later reported debugger unattached. No signed-in or protected-route pass is claimed. Existing APK30 owner retains all phone/artifact effects. Coordinator was updated before server deployment. L06 existing WhatsApp template link gap and L07 English-only language verification remain open.

## Direct baseline and related inventory follow-up

A fresh Alerts tab proved the existing test-an sign-in eventually completed; the preceding paused response did not prove an authentication failure. The initial legal-acceptance loading notice cleared without any acceptance action. Actual185 Alerts shows dwell_zone/edge-ai/test-replay and 1 detections; current Site Topology shows primary camera-code badges. DOM evidence is saved under artifacts/operator-label-fixes-20261020/browser/baseline185/. Screenshot capture still times out; no visual/screen-reader-wide acceptance is claimed.

Additional same-file L14/L17 callers were repaired in068ebb631, isolated as438e681feadb1b7bd7d90085d1577394be212be6: cards/previews/Analytics rows, full site/floor/zone names, selectors and accessible names. Current authorized registry ID wins; camera-code fallback requires an exact floor and one match. Configured whitespace/code-like labels remain exact, and missing/ambiguous resources show unavailable names. Registration inputs, request IDs, validation, drafts and playback bindings remain. Only three Web files changed; existing six-image7577eaada build continues separately. Focused Live release-check Cloud525f24d7 and English label-regression Cloudae0f215b submitted from438e681fe; no local tests. Initial unused-substitution request was rejectedHTTP400 with no build created; the corrected requests omit that unused substitution and retain their originals. Root will build/release only Web for this follow-up after qualification. L14/L17 Cloud flags remain open for the complete caller sweep.0/26 runtime-closed.
