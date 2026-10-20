# Operator label repairs — 20 October 2026

All L01–L26 from [the audit](../operator-label-audit-20261020.md) remain required. Source changes, Cloud checks, deployment and actual runtime proof are distinct states in checklist.json. No finding is accepted from a build or sampled surface alone.

## Decisions

- Machine identities remain stable; configured labels are exact, built-ins localized in English/Arabic, missing labels truthful and localized. No separator-derived labels.
- Technical codes appear only in deliberately opened, server-authorized admin Troubleshooting details.
- TEST REPLAY stays visible independently of labels through all output paths; structured provenance and existing explicit markers are retained.
- Current screens resolve current authorized names. Deliveries capture immutable presentation before enqueue; new reports snapshot names at generation. Existing sent messages and saved artifacts stay unchanged.
- Root alone owns Cloud Build, deployment, browser, phone and external delivery effects. Approved sends: bounded TEST REPLAY cases only to existing Operator WhatsApp and configured test email, never historical resend/bulk delivery. Mobile provider no-send stays unchanged.

## Current state

Implementation snapshot `03c86d4f4edd0719c92107a5b9147c871b9eac57` is pushed. Cloud qualification `36457dc1-cb63-4088-9f71-ff4c029c9200` failed; original receipt and full log are retained under `artifacts/operator-label-fixes-20261020/checks-36457dc1/`. Corrections are being qualified. No deployment or runtime acceptance is claimed.

- Latest human direction: verify English only. Retain Arabic implementation support, but Arabic tests and actual delivery verification are excluded and must not be reported as passes.
- Use the existing registered **Operator** WhatsApp route and current template pipeline. Do not access WhatsApp Manager or Meta administration, or change provider/template configuration. The current five-parameter v2 template has no alert-link field; L06 stays open pending an allowed way to deliver the required link. L07 remains unverified under the English-only scope.
- Before deployment, coordinate with orchestrator chat `01a135f9-7b5e-7112-99ff-beba6389f179`. Coordination acknowledged by the Reports orchestrator: no Reports release/live mutation is pending; this root remains sole release operator. Gateway/consumer rollout is held for that orchestrator’s scoped-user Live preview diagnosis/source decision. Preserve concurrent Reports and live Gateway edits.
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
