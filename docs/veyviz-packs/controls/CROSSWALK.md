# Reuse the existing product programme

Optional historical lookup for an engineer who already needs a particular source or fixture. The following table is reference material only. Skip it during dispatch, status reporting, feature acceptance and the final campaign unless a specific row saves work.

| Existing pack | Historical requirement | November work order |
|---|---|---|
| SET-01 | Reconcile branch, import source coverage and reserve lanes | C0 C1 |
| DSH-01 | Permission-safe Dashboard composition API | U1 U2 U3 |
| DSH-02 | Image-led adaptive Dashboard and timezone experience | U3 J1 M1 |
| ADM-01 | Operator-controlled feature grants and confirmed site time | C1 E3 |
| CFG-01 | Feature/measurement/rule/profile contracts and Camera Role registry | C1 D1 E3 |
| CFG-02 | Reuse Drawing canvas and save form-based rules | D1 U4 J1 |
| CFG-03 | Provider certification and per-camera activation trial | D1 D2 E3 |
| RUL-01 | Durable ongoing-condition state machine | D4 I1 I3 |
| ALT-01 | Typed seriousness profiles inside existing Alert Taxonomy | I2 I3 U4 |
| ALT-02 | Registered recipients, severity gating and coherent channel delivery | I4 M1 |
| ALT-03 | Incident case, assignment, acknowledgement and resolution UI | I5 U4 M1 |
| DAT-01 | Compact history with exact discrete-event preservation | D3 D4 D5 U1 |
| SRH-01 | Late person/vehicle track enrichment and evidence index | E1 J2 |
| SRH-02 | Typed text/voice search tools and complete story routing | J2 J5 |
| HLT-01 | Linux/Windows Connector and AI health end to end | E3 K1 |
| FEAT-01 | Activate complete package recipes in provider-qualified waves | J1 J2 J3 J4 E3 |
| INT-01 | Business Meaning, quality-aware EDA and action tracking | E2 J5 |
| INT-02 | Validated LLM reports with approved memory only | E2 J5 |
| ADV-01 | Approved camera graph and bounded possible journeys | J1 J2 |
| ADV-02 | Optional semantic and temporal provider search | J2 |
| BEN-01 | Conditional bounded storage evaluation | D5 K1 — conditional only |
| PAY-01 | Deferred self-service checkout and subscription migration | C0 E3 — preserve held checkout; verify existing entitlements only |
| REL-01 | Single-owner staging release and rollback procedure | C0 K1 Z1 |
| QA-01 | Independent source, functional, design and runtime certification | K1 Z1 |
| FIX-E01 | Keep every original camera finding unchanged | D2 E1 |
| FIX-E02 | Recognize the same event across services, retries and out-of-order messages | D2 D3 I1 |
| FIX-E03 | Add a qualified picture review inside the original alert | E1 J2 U4 |
| FIX-E04 | Track one continuing incident and every staff action | I1 I3 I5 |
| FIX-E05 | Keep evidence private, correctly linked and explainable after expiry | E1 D5 |
| FIX-E06 | Show requested camera settings separately from the settings actually running | D1 E3 U4 |
| FIX-E07 | Keep valid observations and show complete, incomplete and stale information honestly | D4 U1 U3 |
| FIX-E08 | Make every notification traceable to a saved alert | I4 |
| FIX-E09 | Write reports only from one checked and frozen set of Veyviz facts | E2 J5 |
| FIX-E10 | Give every customer screen an honest known, missing or unavailable state | U1 U3 U4 M1 |
| FIX-E11 | Protect ownership, evidence access, privacy, retention and deletion | D5 E3 |
| FIX-E12 | Move safely from the current product and collect independent supplier and release proof | D2 K1 Z1 |
| FIX-D01 | Separate area counts, crossings and whole-mall estimates | D3 U1 |
| FIX-D02 | Keep live people counts when the reporting day changes | U1 E2 |
| FIX-D03 | Retain and count every accepted entry and exit exactly once | D2 D3 |
| FIX-D04 | Make every analytics screen use the correct metric, method and location | I2 U1 J5 |
| FIX-D05 | Make reports use authoritative facts instead of empty internal copies | E2 |
| FIX-D06 | Make the data ownership register agree with every running service | C0 D5 E3 |
| FIX-D07 | Store and validate the right units for alert thresholds everywhere | C1 I2 I3 U4 |
| FIX-D08 | Preserve exact results through restarts, multiple workers and heavy traffic | D3 D4 K1 |
| FIX-D09 | Answer business questions from verified facts instead of model guesses | E2 J5 |

Use pack ID and product flow as the only tracking keys for this programme. Do not import any prior ledger into the workload.

## Coverage of service owners

| Original owner | Implementation boundary |
|---|---|
| tenancy, iam, device-identity, legal, policy-audit, integration-hub | C1/D1/E3 and final role/entitlement/retention/audit regression |
| topology, runtime-config-controller, runtime-config-refresher | D1/E3/J1, applied configuration, provider qualification, physical map and recovery |
| redis-publisher-lifecycle, redis-publisher-bridge, analytics | D2/D3/D4/D5/I1/I2/U1/K1, durable ingest, incident semantics, workload and resource profile |
| api-gateway | C1 contract stewardship, binding/grant checking, U2/U5, U3 web/BFF, exact authorized queries |
| signaling, mqtt-bridge, cloud-processor, live-transcoder | U5/E3/E1/K1, media paths, leases, MQTT notice/fetch, fallback and field device limits |
| alerts, mobile-experience, operations-ledger, integration-dispatcher | I1–I5/U4/M1/J3/J4, cases, delivery, staff acknowledgement and confirmed outcome |
| lpr, watchlist, forensics, recordings, reports | E1/E2/J2/J3/J5, evidence ownership, journeys and reports |
| apps/web and apps/mobile | U3/U4/U5/J1–J5/M1, actual browser and phone evidence |

## Feature commissioning

For an individual commissioned feature, verify its provider, camera grants, relevant configuration, actual source and customer outcome. Earlier feature lists may help locate previous work; they are not a separate inventory to complete.

