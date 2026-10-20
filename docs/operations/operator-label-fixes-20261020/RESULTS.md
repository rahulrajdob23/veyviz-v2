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
