# All 133 acceptance families — stopped handover

Generated from the saved authoritative coverage ledger, without rerunning or upgrading any acceptance result. Recorded passes are not a fresh audit of the entire application or a statement that every change is deployed.

Ledger: `artifacts/workflow-recovery-20261001/execution/coverage-ledger.json`
Ledger generatedAt: 10/07/2026 03:14:43
Ledger SHA256: 92297FA0C63E6E2D953DB62C68C3809E721EB61D917568574E3FE384AF57FA3A
Matrix baseline commit: b275164d7d41117ce8c6681eca31cb682ec16dee

Counts: 133 families; 111 recorded Pass; 22 full-family Not run. “Not run” can include narrower partial executions. Each family may contain several role, scope, language, device, failure and recovery variants; 133 is not the expanded test-case count.

Contract clarifications from the user: V05 must preserve authenticated private proxies for Web/mobile and test the SDK signed-link contract separately. Reports recipients must be assigned to the specific site. R08 must test both unknown-metric rejection and unavailable historical LPR output. Native results require the actual Veyviz app, not responsive Chrome evidence.

## B01 — Not run

**Required journey:** Record clean source and deployed digests → sign in → cold-open each affected route → reload

**Required result:** UI/backend revision maps to release manifest. Dirty local changes never counted as deployed.

**Recorded proof:** Partial evidence recorded; see each artifact for its actual proof layer and limitations.

**Recorded qualification/limits:** Complete family acceptance pending; 1 narrower evidence records exist. Not run refers to the full family, not absence of work.

Partial evidence remains partial:

- staging-connected route-read subset; artifact: artifacts/workflow-recovery-20261001/execution/baseline/staging-readonly-route-sweep.json; limits: No digest/release mapping or reload/revision comparison; Dashboard main landmark was not visible; Face Search worker/job action was not attempted because mutations were blocked.

## B02 — Pass

**Required journey:** At 1366/1536 px, expand sidebar → Alerts → Analytics → click primary page control immediately → Back

**Required result:** No invisible backdrop intercepts input; focus and navigation work. Mobile drawer still traps/returns focus and closes correctly.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [B02-ticket-classified-native-2026-10-03T00-01-56.659Z-43147a3a-0e3b-433a-b430-5dbe1627130f.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/analytics/B02-ticket-classified-native-2026-10-03T00-01-56.659Z-43147a3a-0e3b-433a-b430-5dbe1627130f.json)

Partial evidence remains partial:

- staging browser reproduced defect; artifact: artifacts/workflow-recovery-20261001/execution/baseline/staging-interactive-navigation.json; limits: Local compiled regression pending; staging unchanged.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/mobile-navigation-retry.log; limits: Deployed mobile menu still fails; desktop and keyboard subset do not accept the whole family.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/B02-ticket-classified-native-2026-10-03T00-01-56.659Z-43147a3a-0e3b-433a-b430-5dbe1627130f.json; limits: Synthetic local human session/initial native O1 data and capped leaves; no real OIDC/staging claim. Original shared-contract preflight/hiddenResetlocator/wrongticket-endpoint fixture failures retained; only reviewed one contract tuple and actual visible control/exactabortedpath classification changed. Staging baseline remains known priorfailure until approved deployment.

## B03 — Not run

**Required journey:** Logout → direct protected URL → login → intended destination; repeat expired session during read and write

**Required result:** Real auth status and scopes; no local seeded-session bypass. Unsaved action has clear recovery without duplicate save.

**Recorded proof:** Partial evidence recorded; see each artifact for its actual proof layer and limitations.

**Recorded qualification/limits:** Complete family acceptance pending; 1 narrower evidence records exist. Not run refers to the full family, not absence of work.

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/baseline/B03-staging-auth-navigation-confirmed-20261003.json; limits: Partial B03 only: natural expiry during read/write and recoverable unsaved action remain unproved. No business writes/external sends; release/source mapping not established. Original parser and unrecorded startup failures retained.

## B04 — Not run

**Required journey:** Run baseline smoke/auth/matrix before and after slice → compare affected service restarts

**Required result:** Existing journeys remain functional; failures linked to exact revision and known cause. Health alone cannot accept feature.

**Recorded proof:** None

**Recorded qualification/limits:** No execution evidence recorded in this ledger; prior source or mocked checks are not promoted.

## B05 — Not run

**Required journey:** Narrow compatible rollback → reopen old and new persisted records → redeploy correction

**Required result:** Old records and newly written compatible data readable; no effect replay/duplication or stale code/digest ambiguity.

**Recorded proof:** None

**Recorded qualification/limits:** No execution evidence recorded in this ledger; prior source or mocked checks are not promoted.

## DA01 — Pass

**Required journey:** Load O1 full-window dashboard → click System Incidents → inspect list IDs → open detail → Back

**Required result:** Count and exact membership agree with explicit scope/time basis; incident vs detection labels clear; no hidden severity restriction.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [O1-fixed-period-connected-2026-10-02T22-12-33.757Z-e833c29e-6f69-4eaa-825c-74a053cb361e.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/analytics/O1-fixed-period-connected-2026-10-02T22-12-33.757Z-e833c29e-6f69-4eaa-825c-74a053cb361e.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected.json; limits: Partial first-run proof; no family pass. Harness assumptions require verification before treating failures as product causes. Native/read-only/catch-up and full navigation variants remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected-second.json; limits: Initial broadcast only; disconnect/catch-up, viewer/denied scope and remaining UI variants are unproven. Empty persisted notification policy before each write and no delivery rows retained.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/O1-connected-2026-10-02T20-08-08.010Z-60966daf-6fe4-4b62-8cad-dcfbd9936562.json; limits: Two distinct eligible legacy polygons/rule criteria, not V2 sharedgeometry or silenttimeout. Initial identity/inventory/grant and notification/storage leaves controlled. Native Dashboard link/query contract exercised, actual Dashboard browser/readmodel consumer stillpending; global-kpis arbitrary-window support notclaimed. No Keycloak/mTLS/physicalinference/providerdelivery/whole-family acceptance. Original setup/oracle fixture failures retained; literal times/counts/memberships unchanged.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/O1-period-boundary-2026-10-02T20-42-19.174Z-66e939fd-bdff-4c59-a027-737d93c24e52.json; limits: Strict legacy supported measurement door with distinct published polygons/active criteria; no V2 silence closure or inferred occupancy proof. Analytics hint explicitly separates aggregate count from selected browse period, so differing28.403second end is retained policy evidence, not automatically a period bug. Minimum grouped statistics repair leased; no A01/DA01 acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/O1-period-boundary-after-2026-10-02T20-59-54.087Z-b4dbbe3d-f9f7-461f-bb25-21ec9df62c0b.json; limits: Original O1 and failed boundary receipts immutable. Actual Dashboard rounded-end three versus later Analytics four persists21.323second endpoint gap; currently no shared literal interval input on those two screens. A01/DA01 remain open pending supported identical filters/interval workflow; no frozen clock/golden timestamp changes.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/O1-fixed-period-connected-2026-10-02T22-12-33.757Z-e833c29e-6f69-4eaa-825c-74a053cb361e.json; limits: Owned synthetic initial frame/identity/grant and capped workflow/notification leaves declared; actual native owner responses/readback not canned. Optional human auth discovery unavailable and exactly11socket-ticket POST attempts actually aborted, zero other business writes; no socket/OIDC/mTLS/physical sensor/provider acceptance. Invalid route-announcer ambiguity and original all-blocked-writes assertion failures retained; exact invalid-text selector and exact aborted-ticket classification fix fixtures only. Unrelated risk/LPR/trend/measurement period controls unchanged; legacy O1 does not waive same-geometry V2 semantics or endpoint exclusivity.

## DA02 — Pass

**Required journey:** Select category/severity/site/camera/type/time/search/sort/page → Analytics → return via sidebar → reload → Back/Forward

**Required result:** URL and visible controls agree; remembered tenant state restores only without explicit incoming scope.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [navigation-matrix-readonly-remaining-connected-2026-10-02T19-46-24.425Z-35e84dd8-3a92-4626-960f-0ae412bffbb6.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/dashboard-alerts/navigation-matrix-readonly-remaining-connected-2026-10-02T19-46-24.425Z-35e84dd8-3a92-4626-960f-0ae412bffbb6.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected.json; limits: Partial first-run proof; no family pass. Harness assumptions require verification before treating failures as product causes. Native/read-only/catch-up and full navigation variants remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/filter-reset-readonly-staging-2026-10-02T18-02-13.151Z-4dbc6e3c-401b-4db3-8f95-9f8be1d6cbd0.json; limits: Existing deployed code only, no localfix deployment/version acceptance. Browser preference input controlled; complete control-selection/sort/page/back-forward and actualDashboard/Analytics link-click variants remain open. Initial faster UI-only receipt preserved; current receipt requires actualAPI convergence after reset/cold reload.
- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/navigation-matrix-readonly-connected-2026-10-02T19-21-53.605Z-77e0c366-2296-4e70-8d03-205692e079f9.json; limits: Synthetic initial native businessdata/IAM/identity leaves; actual product read responses not fulfilled. Legacy Analyticsunresolvedinfra aggregate not compared as incident/detectioncount. Before fixture missingbounds/RuntimeConfig, sandboxChromiumEPERM, native latestAlert rowID, removedmemorynull and naturalSidebarlabel failures retained with exactsnapshots; only actualcontract fixture errors corrected. Remaining fullDA02controlselection and naturalDashboardvariant mapping are executing; no wholefamily acceptance yet.
- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/navigation-matrix-readonly-remaining-connected-2026-10-02T19-46-24.425Z-35e84dd8-3a92-4626-960f-0ae412bffbb6.json; limits: Synthetic initial native rows and controlled local human/IAM leaves. No staging/Keycloak/count-equivalence/inference claim. Actual camera-before failedreceipt and exactsource snapshots retained; finalnavigationbarrier fixture initially reloadedAnalytics beforeactualAlertsroute completed, exactpathname+visibleReset readiness correction retained without relaxingreset/memory oracles. Complete savedDA02/DA03local sequences accepted, distinctDA01counts/sitepermission families remain open.

## DA03 — Pass

**Required journey:** Set remembered filters → follow explicit Dashboard and Analytics links → Reset → return

**Required result:** Explicit link overrides memory; Reset clears URL and stored state, including pagination.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [navigation-matrix-readonly-remaining-connected-2026-10-02T19-46-24.425Z-35e84dd8-3a92-4626-960f-0ae412bffbb6.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/dashboard-alerts/navigation-matrix-readonly-remaining-connected-2026-10-02T19-46-24.425Z-35e84dd8-3a92-4626-960f-0ae412bffbb6.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected.json; limits: Partial first-run proof; no family pass. Harness assumptions require verification before treating failures as product causes. Native/read-only/catch-up and full navigation variants remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/filter-reset-readonly-staging-2026-10-02T18-02-13.151Z-4dbc6e3c-401b-4db3-8f95-9f8be1d6cbd0.json; limits: Existing deployed code only, no localfix deployment/version acceptance. Browser preference input controlled; complete control-selection/sort/page/back-forward and actualDashboard/Analytics link-click variants remain open. Initial faster UI-only receipt preserved; current receipt requires actualAPI convergence after reset/cold reload.
- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/navigation-matrix-readonly-connected-2026-10-02T19-21-53.605Z-77e0c366-2296-4e70-8d03-205692e079f9.json; limits: Synthetic initial native businessdata/IAM/identity leaves; actual product read responses not fulfilled. Legacy Analyticsunresolvedinfra aggregate not compared as incident/detectioncount. Before fixture missingbounds/RuntimeConfig, sandboxChromiumEPERM, native latestAlert rowID, removedmemorynull and naturalSidebarlabel failures retained with exactsnapshots; only actualcontract fixture errors corrected. Remaining fullDA02controlselection and naturalDashboardvariant mapping are executing; no wholefamily acceptance yet.
- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/navigation-matrix-readonly-remaining-connected-2026-10-02T19-46-24.425Z-35e84dd8-3a92-4626-960f-0ae412bffbb6.json; limits: Synthetic initial native rows and controlled local human/IAM leaves. No staging/Keycloak/count-equivalence/inference claim. Actual camera-before failedreceipt and exactsource snapshots retained; finalnavigationbarrier fixture initially reloadedAnalytics beforeactualAlertsroute completed, exactpathname+visibleReset readiness correction retained without relaxingreset/memory oracles. Complete savedDA02/DA03local sequences accepted, distinctDA01counts/sitepermission families remain open.

## DA04 — Pass

**Required journey:** Change tenant/logout → reopen saved link; invalid or unauthorized camera ID

**Required result:** No old tenant filters/data leak; invalid scope is an error, never silent All cameras.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [DA04-current-native-2026-10-03T01-44-16.955Z-ba3d1c38-559e-42b7-af85-0199b5fed376.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/analytics/DA04-current-native-2026-10-03T01-44-16.955Z-ba3d1c38-559e-42b7-af85-0199b5fed376.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/analytics/DA04-current-native-2026-10-03T01-44-16.955Z-ba3d1c38-559e-42b7-af85-0199b5fed376.json; limits: ["Two supported legacy queue_zone geometries/criteria; queueDepth and crowd thresholds independent. This is not the same-geometry canonical V2 episode contract.","Synthetic initial tenant/camera/frame, machine/human principal and grants. Native schema/guards, Topology publication/criteria validation, Analytics persistence and Alerts transactions/queries are real.","Storage disabled and notification/workflow leaves capped local sinks; no provider send, durable notification handoff, OIDC/mTLS, physical sensor or device accuracy claim.","Actual Dashboard, Analytics incident module and Alerts use the same literal fixed interval/site; unrelated current risk/LPR/measurement presets are outside this period claim.","Literal selected/full O1 intervals have no endpoint observations. Current native query endpoints are inclusive; separate exclusivity boundary acceptance is not claimed."]

## DA05 — Pass

**Required journey:** Open incident with repeated detections, long rule/camera name, missing/processing/expired/denied evidence → retry owner refresh

**Required result:** Incident summary/values/limit correct; readable text; evidence states reflect owner metadata and actual openability.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [DA05-owner-arrival-route-refresh-fixed-port-native-authority-2026-10-03T07-26-32.647Z-ae09dd7d-1eb0-481d-a669-850f4e67dd56.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/analytics/DA05-owner-arrival-route-refresh-fixed-port-native-authority-2026-10-03T07-26-32.647Z-ae09dd7d-1eb0-481d-a669-850f4e67dd56.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/analytics/DA05-media-focus-after-native-2026-10-03T05-08-17.806Z-f930c4a9-8140-4290-9043-22dd06a916f3.json; limits: Physical capped SDK transport faults are synthetic inputs; native owners, compiled browser decoding and whole cold reads are real. All306 native/30 Web guards exact during retained failed run; independent audit passes and owned resources close. Full processing/expired owner metadata and destination workflow oracles remain open; no full DA05 acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/DA05-owner-canonical-arrival-explicit-id-before-native-authority-2026-10-03T06-48-45.999Z-5bb6beeb-e78f-4e18-8fcf-a23704f380c6.json; limits: Canonical cause repair and compiled initial-unavailable to route-refresh/playable sequence remain open. Genuine native-issued signed URI200/clock-expiry403/new issuance200 boundary passes with owned local RSA verifier; no remote storage or invented Processing enum claim.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/DA05-owner-arrival-route-refresh-fixed-port-native-authority-2026-10-03T07-26-32.647Z-ae09dd7d-1eb0-481d-a669-850f4e67dd56.json; limits: No authoritative Processing enum exists: honest pending transport/absent references and arrival are demonstrated without inventing phase metadata. Genuine signed expiry is native issuer/RSA verifier boundary; browser canonical private proxy never embeds signed URI. No remote provider, DA08 destination or staging claim.

## DA06 — Pass

**Required journey:** Stream new detection while list/detail open → disconnect → reconnect → delete/modify permitted filter

**Required result:** No duplicate rows; stable selected record; last updated/stale marker; counts reconcile after catch-up.

**Recorded proof:** Complete connected browser sequence against actual native owners/Redis/WebSocket/HTTP with observed stream, offline catch-up, stable incident/history, successful-read status, filters, deduplication and independent cold persistence.

**Recorded qualification/limits:** Literal current-build native main and independent same-five cold passed, with genuine auth/denial, original three raw rows exact and all cleanup/restoration. Local synthetic detections; no deployment or machine-ingress claim.

Evidence references:

- [DA06-root-qualified-main-cold-20261006.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/dashboard-alerts/DA06-root-qualified-main-cold-20261006.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected-second.json; limits: Initial broadcast only; disconnect/catch-up, viewer/denied scope and remaining UI variants are unproven. Empty persisted notification policy before each write and no delivery rows retained.

## DA07 — Pass

**Required journey:** Read-only user and denied site directly access detail/count endpoints and socket subscription

**Required result:** Data scope enforced across REST and real-time updates; denied count cannot expose hidden-site totals.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal read-only REST/count/socket family passes at retained local revision. Later unrelated outage-control setup fault remains EXIT1 and unproven; no authority-failure or historical whole-DB equality claim.

Evidence references:

- [DA07-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/DA07-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/scoped-socket/DA07-native-scope-2026-10-03T09-12-11.896Z-f23e3fea1ba54720b237dbb59e4a008b.json; limits: Actual local security failure; A08 deferred. Dedicated untouched compiled-main fixture AppModule composition and passive capture are declared instrumentation. Original owned cleanup fault retained; independent child/ports closure supplement proves shutdown. No product fix or staging deployment claimed.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/DA07-final-independent-verification.json; limits: Local seeded human identity, actual native IAM/Topology/session/ticket/Gateway/owner/Redis. Original overall after receipt EXIT1 preserved: added outage simulation was unproven and excluded; no authority-failure claim. Four late modules have current hashes only; no historical whole-DB baseline. No OIDC, staging or external delivery claim.

## DA08 — Pass

**Required journey:** Phone/RTL/200% zoom/keyboard open and close detail, camera/rule/recording handoff

**Required result:** Primary actions reachable, content wraps, technical IDs secondary, Escape/focus return correct; destination preserves relevant scope.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local detail/handoff workflow passes after correcting one malformed synthetic media input via actual owner; retained successful prefix and missing actual browser tail qualified without claiming original globalFAIL complete.

Evidence references:

- [DA08-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/DA08-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-ui-second-readonly.json; limits: Raw-vs-formatted display selector faults corrected in the harness; no product mutation. Full accessibility, native device, 200% zoom, denied/read-only roles and complete family variants remain unproven.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/DA08-final-independent-verification.json; limits: NamedPHv4 Web revision; body23CSSpx overflow retained, dialog194px wraps and required actions/focus proved. API omits siteId but destinationURL and coldcanonicalcamera/site/time identity prove owned result. Original failed helper/alias receipts preserved. No native Android/messages/deployment claim.

## D01 — Pass

**Required journey:** Empty camera → draw polygon → finish → name → choose condition/limit/type/schedule → save draft → cold reload

**Required result:** New shape selected; real ID shown; Alert Type visible without guessing; geometry and all fields persist independently.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local Drawing family complete with actual browser/native owners and one independent cold completed without owner replay. LineC explicitly disabled; optional unserved downstream Analytics projection excluded/unproved; original failed receipts retained.

Evidence references:

- [D01-D02-D04-D05-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/D01-D02-D04-D05-final-independent-verification.json)

Partial evidence remains partial:

- gated-community synthetic Drawing fixture preparation; artifact: artifacts/workflow-recovery-20261001/execution/drawing/staging-fixture-journey.json; limits: Fixture setup only. No browser polygon/rule editing, completed Drawing save/reload journey, publish, worker acknowledgement, or end-to-end scenario-family oracle is established.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/staging-fixture-journey.json; limits: Local source and owner passes are not a deployed browser workflow.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/D01-D02-D04-D05-final-independent-verification.json; limits: Local identity/frame leaves; lineC intentionally disabled, no line evaluation or external worker. Original setup/schedule failures and optional Analytics cold EXIT1 retained. Fixture lacks MeasurementConfigProjectionService: downstream projection remains unproved, excluded from literal Drawing families; Topology publications/history are actual. No source changes/deploy/messages.

## D02 — Pass

**Required journey:** Create polygon A, polygon B and line C → select A/B/C repeatedly → save/reopen

**Required result:** Unique rule/geometry IDs where required; no shared-state field bleed; line/polygon constraints and coordinate normalization preserved.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local Drawing family complete with actual browser/native owners and one independent cold completed without owner replay. LineC explicitly disabled; optional unserved downstream Analytics projection excluded/unproved; original failed receipts retained.

Evidence references:

- [D01-D02-D04-D05-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/D01-D02-D04-D05-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/D01-D02-D04-D05-final-independent-verification.json; limits: Local identity/frame leaves; lineC intentionally disabled, no line evaluation or external worker. Original setup/schedule failures and optional Analytics cold EXIT1 retained. Fixture lacks MeasurementConfigProjectionService: downstream projection remains unproved, excluded from literal Drawing families; Topology publications/history are actual. No source changes/deploy/messages.

## D03 — Pass

**Required journey:** On one area add queue and crowd as separate rules → different mappings/limits/schedules → move shared area → save/reload

**Required result:** One shared geometry reference, two independent rule identities; both follow same geometry revision; settings remain separate.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete literal local shared-area family passes; laterD06failure is explicit unrelated open family. Actual crowd count occupancy, no physical density/inference or downstreamapplication claim.

Evidence references:

- [D03-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/D03-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-owner-actual-runtime-after.log; limits: Narrow scalar capability only. External worker apply, deployed revision and complete family workflows remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/gateway-frame-real-owner.json; limits: Identity middleware and IAM grant lookup are controlled seams; no mTLS or external worker proof from this harness. No family promotion.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/v2-alerts-connected.json; limits: Provider/storage/workflow adapters controlled; no external send, staging UI or inference proof. Detection journals correctly omit lifecycle-only closure.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/schedule-topology-after.log; limits: Instrumented owner dependencies; this narrow regression does not claim actual persisted or deployed timezone workflow acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/D03-final-independent-verification.json; limits: Original main EXIT1 retained for subsequentD06 copy drag moving original. Later3draft saves declared, not falsely unchanged fromD03. Original cold JSON-vsBSON failure preserved and corrected only exactcapture recipe; rawtypes retained. No D06/downstreamAnalytics/worker/inference/staging/messages claim.

## D04 — Pass

**Required journey:** Save multi-rule draft → publish once → close browser → new session reads owner projection

**Required result:** Complete intended revision active; exact geometry/rules/keys/limits/schedules match reviewed draft and new session.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local Drawing family complete with actual browser/native owners and one independent cold completed without owner replay. LineC explicitly disabled; optional unserved downstream Analytics projection excluded/unproved; original failed receipts retained.

Evidence references:

- [D01-D02-D04-D05-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/D01-D02-D04-D05-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-owner-actual-runtime-after.log; limits: Narrow scalar capability only. External worker apply, deployed revision and complete family workflows remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/D01-D02-D04-D05-final-independent-verification.json; limits: Local identity/frame leaves; lineC intentionally disabled, no line evaluation or external worker. Original setup/schedule failures and optional Analytics cold EXIT1 retained. Fixture lacks MeasurementConfigProjectionService: downstream projection remains unproved, excluded from literal Drawing families; Topology publications/history are actual. No source changes/deploy/messages.

## D05 — Pass

**Required journey:** Open published revision → rename/move/change threshold/type of A → publish → inspect B

**Required result:** B unchanged; new immutable revision for intended edits, old history readable. Display-label rename never changes stable taxonomy key.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local Drawing family complete with actual browser/native owners and one independent cold completed without owner replay. LineC explicitly disabled; optional unserved downstream Analytics projection excluded/unproved; original failed receipts retained.

Evidence references:

- [D01-D02-D04-D05-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/D01-D02-D04-D05-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/D01-D02-D04-D05-final-independent-verification.json; limits: Local identity/frame leaves; lineC intentionally disabled, no line evaluation or external worker. Original setup/schedule failures and optional Analytics cold EXIT1 retained. Fixture lacks MeasurementConfigProjectionService: downstream projection remains unproved, excluded from literal Drawing families; Topology publications/history are actual. No source changes/deploy/messages.

## D06 — Pass

**Required journey:** Duplicate rule → edit duplicate; separately duplicate shape → edit geometry → delete original → publish/reload

**Required result:** Rule duplication allocates new rule ID on the SAME geometry. Shape duplication allocates new geometry and rule IDs. Copied values explicit; no dangling active criteria prevents delete or resurrects removed rule.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete literal D06 local workflow and one independent cold pass after minimum selected-first hit-testing repair. Retained original successful duplication actions used once; no redraw or repeated duplication.

Evidence references:

- [D06-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/D06-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/D06-final-independent-verification.json; limits: Local controlled identity/frame inputs; no inference, deployment, real messages or downstream worker claim. LineC disabled by actual runtime capability.

## D07 — Pass

**Required journey:** Disable/delete one of two rules → keep geometry/other rule → publish → sync worker

**Required result:** Withdrawn rule excluded/tombstoned correctly; unaffected rule stays active; stale events cannot evaluate replacement identity.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local selective-withdrawal family passes native publication, actual certificate-authenticated application/ACK/readiness, V2 denial/current-success tail and ONE independent cold. Original failed receipts and runtime qualifications are preserved.

Evidence references:

- [D07-root-final-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/D07-root-final-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/D07-root-final-verification.json; limits: Local controlled isolated clone and actual applying test worker, not staging or recognition inference. Original failed mains stay failed; background worker SIGTERM and underlying outer OS ExitCode null remain explicit. Historical Watchlist import overlap unknown; current command absence confirmed before cold. No prefix replay/new identity/trust, deployment or real messages.

## D08 — Pass

**Required journey:** Draw → drag → rename → threshold edit → delete → undo each → redo → new edit

**Required result:** Control semantics match label; geometry/selection/fields/dirty state restore; new edit invalidates redo. D0 freezes required editing-history scope. Labeling an existing “remove last” control honestly is an interim correction, not a waiver of required undo/redo.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local D08 workflow passes after minimum dirty-state/render-color repair, using retained successful history prefixes and only missing actual geometry/redo tail plus independent cold.

Evidence references:

- [D08-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/D08-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/D08-final-independent-verification.json; limits: Canonical-only render color excluded from content fingerprint; legacy color retained. Original sidebar-coordinate/RGBA helper failures preserved; actual canvas-path/movement/overlap seam qualifies geometry. No staging/native-device/inference/external sends proof.

## D09 — Pass

**Required journey:** Escape unfinished shape; Delete while typing name vs selected shape; cancel destructive edit

**Required result:** No accidental deletion from text input; incomplete geometry never silently published; focus and selection clear.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [drawing-d09-2026-10-03T00-16-47.323Z-04b1e7fa-a986-4f3e-85b8-f5f49713fc2f.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/drawing-d09-2026-10-03T00-16-47.323Z-04b1e7fa-a986-4f3e-85b8-f5f49713fc2f.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-d09-2026-10-03T00-16-47.323Z-04b1e7fa-a986-4f3e-85b8-f5f49713fc2f.json; limits: D09 local browser/real owner/Mongo; synthetic initial camera/draft/frame and local session permission leaves; no physical device/live inference claim.

## D10 — Pass

**Required journey:** Taxonomy delayed loading → failure/timeout/403 → Retry → success

**Required result:** Selection and applicable publication blocked while unknown; reason readable; Retry retains drawing and drafts.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [drawing-d10-timeout-2026-10-03T04-29-13.419Z-9e20f424-38ab-412b-bde1-0157491a8bd6.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/drawing-d10-timeout-2026-10-03T04-29-13.419Z-9e20f424-38ab-412b-bde1-0157491a8bd6.json)
- [drawing-d10-d11-2026-10-03T03-08-33.916Z-d6a87c15-e6f6-469f-ab73-af05baee1e73.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/drawing-d10-d11-2026-10-03T03-08-33.916Z-d6a87c15-e6f6-469f-ab73-af05baee1e73.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-d10-timeout-2026-10-03T04-29-13.419Z-9e20f424-38ab-412b-bde1-0157491a8bd6.json; limits: Actual delayed native owner and compiled O3 Web504/Retry/publication/draft sequence, independent raw Mongo and full owner projection exact. Current source differs only in two unrelated Forensics keys per locale with exact before custody; original browser build remains explicitly historical. Earlier403/delayed-loading case and count-only exemption retain their own audited receipts. Browser response.finished did not complete within5seconds although direct Gateway/BFF complete bodies and actual browser UI/Retry succeeded; retained as diagnostic, no persistent BFF body cause established. No deployment or real messages.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-d10-d11-2026-10-03T03-08-33.916Z-d6a87c15-e6f6-469f-ab73-af05baee1e73.json; limits: Original compiled O3 proof and source fingerprints retained; later Gateway admission/Forensics-only locale additions have exact before custody. No deployment/external messages.

## D11 — Pass

**Required journey:** No enabled types → Settings link → create/enable valid type → return

**Required result:** Clear next action; unsaved work recoverable; no auto-selection; counting-only rule still usable without alert mapping.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [drawing-d10-d11-2026-10-03T03-09-26.240Z-5bbbed0b-6b58-4110-89b5-cda350d77579.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/drawing-d10-d11-2026-10-03T03-09-26.240Z-5bbbed0b-6b58-4110-89b5-cda350d77579.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-d10-d11-2026-10-03T03-09-26.240Z-5bbbed0b-6b58-4110-89b5-cda350d77579.json; limits: Root new independent Mongo connection; full saved calibration owner projection compared exactly, taxonomy/counts verified, raw whole collection custody retained. Product browser used real owner routes. Synthetic initial identity/frame inputs and local HTTP transport remain declared; no physical handset, staging deployment or full-stack claim.

## D12 — Pass

**Required journey:** Saved type renamed, disabled, removed, wrong camera scope → open editor → remap

**Required result:** Invalid saved key remains visible with reason; server validates; user cannot publish orphan mapping. Group/category/severity/channel summary correct.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [drawing-d12-d13-2026-10-03T06-14-06.244Z-02959255-acae-4387-8774-4c0d52324597.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T06-14-06.244Z-02959255-acae-4387-8774-4c0d52324597.json)
- [drawing-d12-d13-2026-10-03T06-15-06.586Z-d65fe723-c92f-45e6-bdde-b2a43a57e51c.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T06-15-06.586Z-d65fe723-c92f-45e6-bdde-b2a43a57e51c.json)
- [drawing-d12-d13-2026-10-03T06-15-49.820Z-10c8bf6e-c732-402d-995f-faca8fa772a3.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T06-15-49.820Z-10c8bf6e-c732-402d-995f-faca8fa772a3.json)
- [drawing-d12-d13-2026-10-03T06-18-16.160Z-e2bc501a-158b-49bf-8b27-c10033185c00.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T06-18-16.160Z-e2bc501a-158b-49bf-8b27-c10033185c00.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T06-14-06.244Z-02959255-acae-4387-8774-4c0d52324597.json; limits: Declared historical initial invalid mapping fixtures, since native lifecycle fences already prevent new orphan changes. Complete D12 local family, no staging deployment. Original duplicate-toast locator and omitted fixture scope failures retained; actual server/detail assertions preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T06-15-06.586Z-d65fe723-c92f-45e6-bdde-b2a43a57e51c.json; limits: Declared historical initial invalid mapping fixtures, since native lifecycle fences already prevent new orphan changes. Complete D12 local family, no staging deployment. Original duplicate-toast locator and omitted fixture scope failures retained; actual server/detail assertions preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T06-15-49.820Z-10c8bf6e-c732-402d-995f-faca8fa772a3.json; limits: Declared historical initial invalid mapping fixtures, since native lifecycle fences already prevent new orphan changes. Complete D12 local family, no staging deployment. Original duplicate-toast locator and omitted fixture scope failures retained; actual server/detail assertions preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T06-18-16.160Z-e2bc501a-158b-49bf-8b27-c10033185c00.json; limits: Declared historical initial invalid mapping fixtures, since native lifecycle fences already prevent new orphan changes. Complete D12 local family, no staging deployment. Original duplicate-toast locator and omitted fixture scope failures retained; actual server/detail assertions preserved.

## D13 — Pass

**Required journey:** Untouched legacy rule publish/read → edit condition or mapping → clear key → attempt publish

**Required result:** Untouched legacy behavior explicit; edited/new alert rule requires valid mapping. Counting-only exemption not confused with legacy escape hatch.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [drawing-d12-d13-2026-10-03T05-52-28.522Z-40607a3a-27a7-4340-b90f-c24f471308bc.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T05-52-28.522Z-40607a3a-27a7-4340-b90f-c24f471308bc.json)
- [drawing-d12-d13-2026-10-03T06-08-29.080Z-f7903f95-4c25-433a-b84a-1c6a890cf94f.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T06-08-29.080Z-f7903f95-4c25-433a-b84a-1c6a890cf94f.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T04-59-58.323Z-2c92a965-f73b-4809-b7ca-56d37bdd13cb-D13.json; limits: Declared historical synthetic initial fixture, actual writes and complete cold owner state. Untouched/counting-only and separate condition-only variants remain required. Original failed receipt immutable; no deployment or external messages.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T05-52-28.522Z-40607a3a-27a7-4340-b90f-c24f471308bc.json; limits: Native scoped after proof with synthetic initial historical fixture. Browser clear/save/refusal/remap and full D13 remain pending; no staging deployment or external messages. Original failures and exact source-before copies retained.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-d12-d13-2026-10-03T06-08-29.080Z-f7903f95-4c25-433a-b84a-1c6a890cf94f.json; limits: Complete literal D13 local family; historical fixture and human identity seams declared. Earlier test JSON-string comparison failure and initial startup failures retained; final full raw/DTO comparisons both pass without dropping fields. No staging deployment, inference accuracy or external messages.

## D14 — Pass

**Required journey:** Save A delayed → switch camera B → edit B → receive A response; repeat publish and failed response

**Required result:** B stays B; no stale geometry/selection/clean flag overwrite. A durable result remains discoverable when returning.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [drawing-d14-2026-10-03T07-14-55.709Z-c3df8470-62b0-4896-a56a-dc636c852c74.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/drawing-d14-2026-10-03T07-14-55.709Z-c3df8470-62b0-4896-a56a-dc636c852c74.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-d14-2026-10-03T06-53-34.551Z-96b3897a-6108-41d3-9e48-f57f1d206672.json; limits: Complete D14 remains failed locally pending minimum cause repair and rerun. Earlier fixture response-path, transient toast and navigation-wait failures retained separately. No deployment; exact original guarded Overlay bytes retained.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-d14-2026-10-03T07-14-55.709Z-c3df8470-62b0-4896-a56a-dc636c852c74.json; limits: Synthetic initial inventory/human input; actual native owner HTTP responses are delayed after real commits, not canned success. Unknown outcomes retain pending identity. Original before failure and exact source bytes preserved; no staging deployment/external messages.

## D15 — Pass

**Required journey:** Edit again while save in flight → response returns → navigate away/reload

**Required result:** New edits remain dirty; user gets consistent leave warning or recoverable draft, not false “saved”.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal D15 completed through retained original strict prefix and resumed missing tail before separate D16 postcommit conflict. Failed global runners remain failed; native cold qualification names later legitimate edits.

Evidence references:

- [D15-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/D15-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/D15-final-independent-verification.json; limits: Both failed global runners retained, no overall PASS claim. Later legitimate D16 draft edits declared; original native owner revision qualified. No deployment, external messages or source repair required for D15.

## D16 — Pass

**Required journey:** Lose connection before save vs after server commit → retry stable identity → reload

**Required result:** No silent loss or duplicate active rules; unknown result reconciled by owner readback; retry retains fields.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local before/after-commit loss and recovery completes through retained actual UI failures and current native BFF retry/reload. Reconstructed semantic request limitation explicit; original failures immutable.

Evidence references:

- [D16-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/D16-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-owner-actual-runtime-after.log; limits: Narrow scalar capability only. External worker apply, deployed revision and complete family workflows remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/schedule-topology-after.log; limits: Instrumented owner dependencies; this narrow regression does not claim actual persisted or deployed timezone workflow acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/D16-final-independent-verification.json; limits: Original wire body was not captured: resumed PUT explicitly reconstructs complete normalized committed owner content with actual previous acknowledged token. No byte-exact replay claim, product-response mocking, deployment or real messages; failed originals retained.

## D17 — Pass

**Required journey:** Two sessions A/B edit same draft; A saves → B changes → A publishes reviewed version

**Required result:** Stale save/publish conflict explicit; no publication of B's unseen draft under A's confirmation. Preserve recoverable edits.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [reviewed-conflict-real-mongo.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/reviewed-conflict-real-mongo.json)
- [two-editor-conflict-2026-10-02T17-15-11.504Z-8a5a308c-4edd-4a99-ac82-1519353df564.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/two-editor-conflict-2026-10-02T17-15-11.504Z-8a5a308c-4edd-4a99-ac82-1519353df564.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/reviewed-conflict-real-mongo.json; limits: Synthetic camera/header-only frame and empty taxonomy map; actual capability-only Analytics TCP. No browser unsaved edits, taxonomy race, worker apply or complete D17 acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-editor-conflict-2026-10-02T17-15-11.504Z-8a5a308c-4edd-4a99-ac82-1519353df564.json; limits: Synthetic local E2E/IAM/frame inputs; native Web/BFF/Gateway/Topology/Alerts/Analytics/Mongo persistence and replies. Before readable-conflict failure retained. Minimum shared formatter now accepts nonempty ProblemDetails.detail, no geometry/status/authority changes. Earlier native canonical V2 stale saved-draft checks complement this connected unsaved-edit proof; no staging/worker/mTLS claim.

## D18 — Pass

**Required journey:** Invalid second rule/storage/outbox failure during publish → restart → retry

**Required result:** Real transaction proof: previous complete revision remains active; no half pair in snapshot/change feed; one committed new revision after recovery.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local transaction/restart/retry workflow passes through unchanged native owners with real replica-set storage errors and independent cold; original fixture preserved.

Evidence references:

- [D18-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/D18-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-owner-actual-runtime-after.log; limits: Narrow scalar capability only. External worker apply, deployed revision and complete family workflows remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai05-withdrawal-baseline.json; limits: Actual owner/Mongo workflow with synthetic camera/frame inputs; no deployed worker claim.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai05-withdrawal-real-mongo.json; limits: Synthetic camera/frame fixtures and actual Analytics capability handler. External worker checkpoint/reconnection remains unproved.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/D18-final-independent-verification.json; limits: A new owned clone only, original16collections66rows unchanged. Real Mongo validators cause actual storage failures; no patched model, browser/deployed worker/provider/Docker-stack claim. Cold source/row/reviewed identity verified.

## D19 — Pass

**Required journey:** Taxonomy disable races publication; concurrent publish requests same revision

**Required result:** Reference validation and publication remain consistent; safe conflict or defined winner; no orphan references or duplicate revisions/effects.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal native race/concurrent-publication sequence passed; exact source applicability and one new whole cold audit qualify retained actual concurrency without replay. No HTTP/browser/external worker or new concurrency-run claim.

Evidence references:

- [D19-current-custody-report.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/D19-current-custody-report.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/workflow_d19_fd078768582c4ec1882c8af196eb896c.json; limits: Five protective/control checks pass but final consistency check fails. Direct Gateway calls, synthetic scope/camera/frame and timing-only TCP hold. Cause repair decision underway; no complete D19 acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/taxonomy-alerts-focused.log; limits: Focused substitutions do not prove distributed consistency. Runtime Alerts build passes; broad tsconfig includes unrelated existing incident-change fixture tuple typing failure, retained separately. No complete D19 acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/workflow_d19_aa8320ce0dd241ffadd02e0b872c1fb3.json; limits: Actual Gateway direct calls/reciprocal owner TCP/Mongo; synthetic principal/camera/header PNG, capability-only Analytics. Same fixture DB for both owners; separate-owner DB/recovery runner pending. No HTTP IAM/browser/native/external worker or full D19 acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/workflow_d19_recovery_c423eed698b44caca272fbeb516aee6e.json; limits: Actual adaptive poller waits persisted30second backoffs; no direct drain/receipt rewrite. New connections/owner instances, not physical process kill; synthetic camera/frame/principal, capability-only Analytics. No external worker/TLS/browser/native or complete family acceptance. First9-pass legacy input criteriaHash failure retained and corrected against native schema.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/D19-current-custody-report.json; limits: Qualified current local applicability of original actual concurrency, not a new concurrency replay. New canonical Extended JSON retains BSON types; cold persistence corroborates original results. No HTTP/IAM/browser/external worker/inference/notification/Operations Ledger proof; original audit assumption failures retained.

## D20 — Pass

**Required journey:** Phone touch/stylus and mouse draw/select/drag/finish; keyboard editing; RTL; zoom

**Required result:** Real input path works, coordinates stable after resize; responsive screenshot alone insufficient. Per-rule fields and primary publish action reachable.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [drawing-all-inputs-2026-10-02T23-16-26.951Z-2d5e86bd-2f10-4d20-a7aa-3370c818be68.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/drawing/drawing-all-inputs-2026-10-02T23-16-26.951Z-2d5e86bd-2f10-4d20-a7aa-3370c818be68.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/coordinate-persistence-2026-10-02T16-01-22.586Z-93ed2272-4c60-4006-9072-2c39dd5615de.json; limits: Fresh native Topology/Analytics/Mongo and actual Web/BFF/Gateway with declared local E2E permissions; unavailable unrelated endpoints remain declared. Exact503 body and cold post-failure owner state under investigation to distinguish fixture admission/dependency failure from product defect. Initial frozen drivercb45e318.../spec3b3c8d5... retained; no product fix or weakened oracle. No publish/device/full-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/coordinate-persistence-2026-10-02T16-30-31.433Z-4ac2517b-e9db-47b8-9347-f832868b4d30.json; limits: Actual failed503 prerequisite and two unchanged four-pixel failures retained. Native AlertTypes dependency wired; then conditional DeleteSelected rendered stable and disabled until selection, only reviewed UI block changed, no math compensation or oracle relaxation. Exact before driver/source snapshots, new native Web build exit0, original spec inputs/deep assertions unchanged. Synthetic frame/native initial draft and controlled local E2E scope leaves; no actual device/stylus/worker/publication/Redis/OIDC or full D20 acceptance. Previous Reports browser2 remains tested on G6 build with unchanged Reports UI source; no claim of a new-build Reports rerun.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/coordinate-persistence-2026-10-02T16-21-03.157Z-ac1fe2bd-328a-4b3d-a40a-12ac3a1d5e69-drag-2-geometry.json; limits: Chromium touch emulation/native owners, no physical device. Direct Jev advisory selected stable existing control; root independently verified source/trace and minimum Button rendering diff. Failure retained, no increase to tolerance; after proof is separately recorded.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/drawing-all-inputs-2026-10-02T23-16-26.951Z-2d5e86bd-2f10-4d20-a7aa-3370c818be68.json; limits: Automated native input mechanisms/phone viewport; physical handset/stylus hardware not certified. Synthetic initial camera/frame/human IAM leaves declared. No physical inference/vendor/OIDC/staging claim. Original locale/message/clean-publication fixture failures retained; no weakened coordinates or persistence oracle.

## D21 — Pass

**Required journey:** Publish → worker applies later while editor open → partial reject → corrected publish → stale acknowledgement

**Required result:** Draft, Published N, AI applied N/older, Partial and Stale update truthfully without erasing edits. Show current selection/rule list after publish.

**Recorded proof:** Genuine editor publication, delayed compatible worker application preserving unsaved draft/selection, partial sibling rejection, corrected v2 application, native UI version2 and stale acknowledgement409; genuine independent cold reconciles same native owners and UI. Resource sampler exited-PID defect independently reproduced; current stores exact and all owned resources closed.

**Recorded qualification/limits:** Qualified isolated local supported legacy Drawing schema1 and registered HTTPS compatible processor with synthetic configuration inputs. No DrawingV2/inference/physical-device claim. Historical resource-sampler failure retained and independently reconciled; no completed stages replayed.

Evidence references:

- [D21-root-qualified-retained-main-cold-20261006.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/applying-human/D21-root-qualified-retained-main-cold-20261006.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/capability-browser-full.log; limits: This evidence was already executed but incompletely mapped to families. API responses and persistence are controlled fixtures, not actual owners; no immutable publication, worker withdrawal, all history variants, native device or full-family acceptance. Actual owner proofs are separately recorded. Log retains expected missing loopback Gateway DNS from unrelated unhandled fixture calls.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai08-applied-identity-a8eb7f09-9363-431c-8baa-ebdeecddbc0f.json; limits: Synthetic service-client/association and initial camera/frame inputs; no Gateway/DeviceIdentity/mTLS/browser/worker proof. Aggregate arbitrary revisions also accepted, but schema defines opaque worker revision and no owner aggregate identity, so those are qualified contract observations rather than established authority violation. Legacy per-rule guard repair underway.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai08-applied-identity-1ba10877-4b1b-496b-ad2a-3f98215f317d.json; limits: Actual supported legacy criteria/camera/readiness TCP and Mongo; synthetic association identity, no Gateway/mTLS/browser/external worker or V2 mapping. Basic optional metadata remains compatible. Focused readiness suite passes; two other journey fixtures lack older taxonomy/snapshot mock dependencies and are being corrected, not waived. No full AI08 acceptance or aggregate owner-issued revision claim.

## MR01 — Pass

**Required journey:** O1 neither/queue-only/crowd-only/both through actual machine intake

**Required result:** 0/1/1/2 rule detections with correct type/severity; no first-match suppression or inferred sibling rule.

**Recorded proof:** Local actual native controller/hash/CAS, retained service-client mTLS, native owner persistence and independent fresh-process readback. Synthetic immutable configuration/measurement input; no Drawing publication, physical inference, deployed ingress or external delivery claim.

**Recorded qualification/limits:** Literal O1 first four readings passed actual machine intake:0/1/1/2 distinct detections, exact type/severity and two incidents; independent same-ID native readback and exact denial/restoration passed. Earlier boundary/zero-clear failures preserved.

Evidence references:

- [MR01-native-revision-final-handoff-20261006.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/machine-rules/MR01-native-revision-final-handoff-20261006.json)
- [MR01-native-revision-addon-main-2026-10-05T19-40-32.274Z-d6a4d157-3171-46bd-bf5e-c68956c87456.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/machine-rules/MR01-native-revision-addon-main-2026-10-05T19-40-32.274Z-d6a4d157-3171-46bd-bf5e-c68956c87456.json)
- [MR01-native-revision-independent-cold-readback-20261006.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/machine-rules/MR01-native-revision-independent-cold-readback-20261006.json)
- [MR01-root-qualification-20261006.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/machine-rules/MR01-root-qualification-20261006.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-rule-frame-alerts-2026-10-02T12-32-22.140Z-0af2b4da-648a-4900-a556-af0c0e47d016.json; limits: Synthetic machine principal/camera grants, initial site/camera/header inputs and compiled validated projection fixture; no Drawing compiler, DeviceIdentity/mTLS/native worker/sensor truth. Actual downstream workflow/notification leaves capped in local arrays, not durable provider delivery. No process crash from this run or full family acceptance; canonical episodes do not use legacy120s quiet grouping.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-rule-frame-alerts-2026-10-02T12-38-54.746Z-bc5d1eaa-72fe-463f-8bc0-8f3a27db70c9.json; limits: Compiled validated projection and synthetic machine principal/camera/input fixtures; no Drawing compiler, worker/sensor/DeviceIdentity/mTLS/native device. Notification/workflow leaves capped locally. MR04 comparison boundaries only: schedules/cooldown remain outstanding. CanonicalV2 episodes are independent of legacy quiet grouping. No full family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-rule-policy-frame-2026-10-02T13-20-56.567Z-3047ee62-1761-4705-9485-4f84e9377cd6.json; limits: Synthetic principal/camera/projection and fixtureclock; actualGateway/Analytics transaction/outbox/Alerts TCP/Mongo. Native lifecycle stopsweep; frame-driven only, no autonomous sweep/DST/nativeworker/mTLS or fullfamily. Local effect leaves capped, not durable providers. Original baseline3vs2 fixture expectation confused workflows with incident openings; native code verified (and Jev advisory choice) before correcting only leaf oracles/caps, originalrunner/failure retained.

## MR02 — Pass

**Required journey:** Replay exact event; same event ID changed payload; new event ID same reading

**Required result:** Existing idempotency/conflict contract honored; retry no duplicate; legitimate distinct readings handled by episode policy.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local MR02 idempotency/conflict workflow passes using retained real HTTP duplicate proof and only missing current native cases plus one independent whole cold; synthetic input/transport boundaries and historical revisions explicit.

Evidence references:

- [MR02-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/MR02-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-rule-frame-alerts-2026-10-02T12-32-22.140Z-0af2b4da-648a-4900-a556-af0c0e47d016.json; limits: Synthetic machine principal/camera grants, initial site/camera/header inputs and compiled validated projection fixture; no Drawing compiler, DeviceIdentity/mTLS/native worker/sensor truth. Actual downstream workflow/notification leaves capped in local arrays, not durable provider delivery. No process crash from this run or full family acceptance; canonical episodes do not use legacy120s quiet grouping.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-rule-frame-alerts-2026-10-02T12-38-54.746Z-bc5d1eaa-72fe-463f-8bc0-8f3a27db70c9.json; limits: Compiled validated projection and synthetic machine principal/camera/input fixtures; no Drawing compiler, worker/sensor/DeviceIdentity/mTLS/native device. Notification/workflow leaves capped locally. MR04 comparison boundaries only: schedules/cooldown remain outstanding. CanonicalV2 episodes are independent of legacy quiet grouping. No full family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/MR02-final-independent-verification.json; limits: Retained original HTTP test has synthetic machine principal/projection inputs and named historical source changes. Missing cases use current actual Analytics submit/outbox and supported sender to real internal-token-validated Alerts owner with native Topology TCP; no new public HTTP/mTLS/inference/provider proof. No background sweeps/outage/restart claim; original isolated graph preserved.

## MR03 — Pass

**Required journey:** Two rules share same Alert Type, geometry and timestamp

**Required result:** Distinct rule identity survives detections/incidents; no merging solely by taxonomy or geometry.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local MR03 identity workflow passes through retained actual native HTTP writes and one current native owner cold; controlled authority inputs and historical source differences remain explicit.

Evidence references:

- [MR03-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/MR03-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-rule-frame-alerts-2026-10-02T12-32-22.140Z-0af2b4da-648a-4900-a556-af0c0e47d016.json; limits: Synthetic machine principal/camera grants, initial site/camera/header inputs and compiled validated projection fixture; no Drawing compiler, DeviceIdentity/mTLS/native worker/sensor truth. Actual downstream workflow/notification leaves capped in local arrays, not durable provider delivery. No process crash from this run or full family acceptance; canonical episodes do not use legacy120s quiet grouping.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-rule-frame-alerts-2026-10-02T12-38-54.746Z-bc5d1eaa-72fe-463f-8bc0-8f3a27db70c9.json; limits: Compiled validated projection and synthetic machine principal/camera/input fixtures; no Drawing compiler, worker/sensor/DeviceIdentity/mTLS/native device. Notification/workflow leaves capped locally. MR04 comparison boundaries only: schedules/cooldown remain outstanding. CanonicalV2 episodes are independent of legacy quiet grouping. No full family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-rule-policy-frame-2026-10-02T13-20-56.567Z-3047ee62-1761-4705-9485-4f84e9377cd6.json; limits: Synthetic principal/camera/projection and fixtureclock; actualGateway/Analytics transaction/outbox/Alerts TCP/Mongo. Native lifecycle stopsweep; frame-driven only, no autonomous sweep/DST/nativeworker/mTLS or fullfamily. Local effect leaves capped, not durable providers. Original baseline3vs2 fixture expectation confused workflows with incident openings; native code verified (and Jev advisory choice) before correcting only leaf oracles/caps, originalrunner/failure retained.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/MR03-final-independent-verification.json; limits: Original controlled principal/grants and initial model/projection inputs declared; no actual DeviceIdentity/mTLS/inference/provider claim. Current native owner detail/internal token real. Three named historical source advances qualified; no absent historical whole baseline inferred. No ingestion/clone/republication or write-triggering incident detail.

## MR04 — Pass

**Required journey:** Below/equal/above each limit; schedule closed/open; independent cooldown and reset

**Required result:** Comparison boundary and schedule timezone explicit; suppress only intended rule; no cross-rule policy bleed.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local MR04 threshold/schedule/reset/cooldown workflow passes using retained actual native HTTP writes and ONE independent current cold; controlled boundaries and historical revisions explicit.

Evidence references:

- [MR04-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/MR04-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-rule-frame-alerts-2026-10-02T12-38-54.746Z-bc5d1eaa-72fe-463f-8bc0-8f3a27db70c9.json; limits: Compiled validated projection and synthetic machine principal/camera/input fixtures; no Drawing compiler, worker/sensor/DeviceIdentity/mTLS/native device. Notification/workflow leaves capped locally. MR04 comparison boundaries only: schedules/cooldown remain outstanding. CanonicalV2 episodes are independent of legacy quiet grouping. No full family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-rule-policy-frame-2026-10-02T13-20-56.567Z-3047ee62-1761-4705-9485-4f84e9377cd6.json; limits: Synthetic principal/camera/projection and fixtureclock; actualGateway/Analytics transaction/outbox/Alerts TCP/Mongo. Native lifecycle stopsweep; frame-driven only, no autonomous sweep/DST/nativeworker/mTLS or fullfamily. Local effect leaves capped, not durable providers. Original baseline3vs2 fixture expectation confused workflows with incident openings; native code verified (and Jev advisory choice) before correcting only leaf oracles/caps, originalrunner/failure retained.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/MR04-final-independent-verification.json; limits: Frame-driven policy only, controlled principal/projection/grants and leaf sinks declared. No actual DeviceIdentity/mTLS/inference/provider/autonomous sweep/DST claim. Four historical source advances and one absent historical pin explicit; current whole equality not an invented historical whole baseline. No ingestion/clone/writes/listeners.

## MR05 — Pass

**Required journey:** Repeat within quiet window → at exact boundary → after quiet window; delayed/out-of-order event

**Required result:** Independent expected membership fixed from contract. Detect nondeterministic grouping or arrival-time drift; no unexplained count growth.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local timing/membership/delayed/retry family passes through actual native owners and qualified retained prefixes plus only missing tails; no clock replacement or inferred historical whole snapshot.

Evidence references:

- [MR05-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/MR05-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/baseline/MR05-final-independent-verification.json; limits: Original two globalEXIT1 helper receipts retained: omitted executionFence control and invented incidentId readout. No pre-delayed whole snapshot reconstruction; actual fixed business counts/identities and control deltas measured. Historical inputs/actualarrivalclock unchanged; originalgraph exact. No replay/newclone/extra fullcold/mTLS/inference.

## MR06 — Pass

**Required journey:** Wrong hash/revision/calibration/cursor/rule/camera/tenant; valid old event during migration

**Required result:** Rejected with actionable reason or documented compatibility handling; no incorrect-rule evaluation. Supported strict payload unchanged.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local invalid configuration/migration/strict legacy compatibility passed using actual native owners, unchanged supported schema and one independent read-only cold; authority transport limits declared.

Evidence references:

- [MR06-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/MR06-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/baseline/MR06-final-independent-verification.json; limits: Native registered owner/controller execution; no fresh public HTTP/mTLS/inference or readiness claim. V2 registryId/projectionSeq are documented camera/configuration coordinates; legacy hash/revision bound by native validation, not invented persisted fields. Four historical advances and135 absent historical pins explicit.

## MR07 — Pass

**Required journey:** Crash after durable detection before outbox ack → replay → owner/API/UI/notification

**Required result:** One detection/effect under idempotency contract; grouped summary and raw records reconcile.

**Recorded proof:** Actual durable crash-before-ack and native lease reclaim/duplicate receipt, one detection/incident/test-only notification, genuine user API/UI/grouped history, identical independent cold and read-only cleanup reconciliation.

**Recorded qualification/limits:** Joined retained native crash/replay and genuine user main plus independent cold for identical IDs. Notification is sandbox test-only, not real delivery. Historical main exits remain preserved; latest main exit1 arose solely from a cleanup oracle expecting association version1 instead of native monotonic restore version3. Read-only native ports/containers/clone/original-store reconciliation passed without replay. P04 remains partial until actual human-to-machine-intake denial; not promoted here.

Evidence references:

- [MR07-root-qualified-main-cold-20261006.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/machine-rules/MR07-root-qualified-main-cold-20261006.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-rule-frame-alerts-2026-10-02T12-32-22.140Z-0af2b4da-648a-4900-a556-af0c0e47d016.json; limits: Synthetic machine principal/camera grants, initial site/camera/header inputs and compiled validated projection fixture; no Drawing compiler, DeviceIdentity/mTLS/native worker/sensor truth. Actual downstream workflow/notification leaves capped in local arrays, not durable provider delivery. No process crash from this run or full family acceptance; canonical episodes do not use legacy120s quiet grouping.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-rule-frame-alerts-2026-10-02T12-38-54.746Z-bc5d1eaa-72fe-463f-8bc0-8f3a27db70c9.json; limits: Compiled validated projection and synthetic machine principal/camera/input fixtures; no Drawing compiler, worker/sensor/DeviceIdentity/mTLS/native device. Notification/workflow leaves capped locally. MR04 comparison boundaries only: schedules/cooldown remain outstanding. CanonicalV2 episodes are independent of legacy quiet grouping. No full family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/two-rule-policy-frame-2026-10-02T13-20-56.567Z-3047ee62-1761-4705-9485-4f84e9377cd6.json; limits: Synthetic principal/camera/projection and fixtureclock; actualGateway/Analytics transaction/outbox/Alerts TCP/Mongo. Native lifecycle stopsweep; frame-driven only, no autonomous sweep/DST/nativeworker/mTLS or fullfamily. Local effect leaves capped, not durable providers. Original baseline3vs2 fixture expectation confused workflows with incident openings; native code verified (and Jev advisory choice) before correcting only leaf oracles/caps, originalrunner/failure retained.

## AI01 — Pass

**Required journey:** New assigned worker creates key/CSR → bootstrap → stores issued certificate → HTTPS snapshot

**Required result:** Least privilege and complete documented setup; no human token/machine certificate substitution or inbound AI address requirement.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete stated local applying-consumer variant is mapped in ai-sync/applying-mock/family-closure-audit.json and independently verified; no physical inference or staging revision claim.

Evidence references:

- [AI-applying-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/AI-applying-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/staging-machine-recording.json; limits: Recording capability only: does not prove AI-assigned worker topology snapshot, revision application, relay or revoked/expired certificate variants.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai-sync-real-owners.json; limits: Fixture HTTPS edge and received-only checkpoint, no actual external worker application/MQTT/staging ingress proof. Canonical two-rule payload is a single event: multi-event correlation-group pagination remains unproved. Initial harness legacy-criteria/status assumptions preserved separately.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/AI-applying-final-independent-verification.json; limits: Local applying mock, no physical inference or deployed worker/version-negotiation claim. Original admission global failures retained with successful-prefix qualification. AI05 lower-retention checkpoint excluded from this closure. Native report/readiness and capability variants are explicitly qualified in family-closure-audit.json.

## AI02 — Pass

**Required journey:** Publish while snapshot runs → request changes after returned watermark

**Required result:** Consistent snapshot plus replayable changes: no gap/duplicate application; exact complete revision.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete stated local applying-consumer variant is mapped in ai-sync/applying-mock/family-closure-audit.json and independently verified; no physical inference or staging revision claim.

Evidence references:

- [AI-applying-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/AI-applying-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai-sync-real-owners.json; limits: Fixture HTTPS edge and received-only checkpoint, no actual external worker application/MQTT/staging ingress proof. Canonical two-rule payload is a single event: multi-event correlation-group pagination remains unproved. Initial harness legacy-criteria/status assumptions preserved separately.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/AI-applying-final-independent-verification.json; limits: Local applying mock, no physical inference or deployed worker/version-negotiation claim. Original admission global failures retained with successful-prefix qualification. AI05 lower-retention checkpoint excluded from this closure. Native report/readiness and capability variants are explicitly qualified in family-closure-audit.json.

## AI03 — Pass

**Required journey:** Change pages with nominal limit 1 across multi-rule transaction

**Required result:** No visible half revision; correlation group boundary handled before apply.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete stated local applying-consumer variant is mapped in ai-sync/applying-mock/family-closure-audit.json and independently verified; no physical inference or staging revision claim.

Evidence references:

- [AI-applying-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/AI-applying-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai-sync-real-owners.json; limits: Fixture HTTPS edge and received-only checkpoint, no actual external worker application/MQTT/staging ingress proof. Canonical two-rule payload is a single event: multi-event correlation-group pagination remains unproved. Initial harness legacy-criteria/status assumptions preserved separately.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai03-correlation-group-real-mongo.json; limits: Synthetic camera/header-only frame inputs. Actual owner transaction/replay only, no external worker atomic application or deployed ingestion claim.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/AI-applying-final-independent-verification.json; limits: Local applying mock, no physical inference or deployed worker/version-negotiation claim. Original admission global failures retained with successful-prefix qualification. AI05 lower-retention checkpoint excluded from this closure. Native report/readiness and capability variants are explicitly qualified in family-closure-audit.json.

## AI04 — Pass

**Required journey:** Receive bad revision → record rejection → fetch later valid correction

**Required result:** Received cursor can advance independently from applied version; last good configuration active; rejection remains diagnosable.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete stated local applying-consumer variant is mapped in ai-sync/applying-mock/family-closure-audit.json and independently verified; no physical inference or staging revision claim.

Evidence references:

- [AI-applying-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/AI-applying-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai04-last-good-baseline.json; limits: Controlled retained cursors. Baseline preserved; no independent worker activation claim.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai04-last-good-real-mongo.json; limits: Receipt correctness only; actual external worker active configuration and historical rejection audit remain unproved.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai-sync-real-owners.json; limits: Fixture HTTPS edge and received-only checkpoint, no actual external worker application/MQTT/staging ingress proof. Canonical two-rule payload is a single event: multi-event correlation-group pagination remains unproved. Initial harness legacy-criteria/status assumptions preserved separately.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/AI-applying-final-independent-verification.json; limits: Local applying mock, no physical inference or deployed worker/version-negotiation claim. Original admission global failures retained with successful-prefix qualification. AI05 lower-retention checkpoint excluded from this closure. Native report/readiness and capability variants are explicitly qualified in family-closure-audit.json.

## AI05 — Pass

**Required journey:** Stop worker/network → publish several revisions → restart/reconnect; expired cursor → snapshot

**Required result:** Durable checkpoint recovery, no missing withdrawals; current configuration fetched even without wake.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local consumer restart and expired-checkpoint recovery proved using actual native owners, original retained checkpoint and reviewer-suggested isolated clone; explicit controlled retention, no automatic TTL claim.

Evidence references:

- [AI05-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/AI05-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai05-withdrawal-baseline.json; limits: Actual owner/Mongo workflow with synthetic camera/frame inputs; no deployed worker claim.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai05-withdrawal-real-mongo.json; limits: Synthetic camera/frame fixtures and actual Analytics capability handler. External worker checkpoint/reconnection remains unproved.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai-sync-real-owners.json; limits: Fixture HTTPS edge and received-only checkpoint, no actual external worker application/MQTT/staging ingress proof. Canonical two-rule payload is a single event: multi-event correlation-group pagination remains unproved. Initial harness legacy-criteria/status assumptions preserved separately.
- artifact: artifacts/workflow-recovery-20261001/execution/drawing/workflow_d19_recovery_c423eed698b44caca272fbeb516aee6e.json; limits: Actual adaptive poller waits persisted30second backoffs; no direct drain/receipt rewrite. New connections/owner instances, not physical process kill; synthetic camera/frame/principal, capability-only Analytics. No external worker/TLS/browser/native or complete family acceptance. First9-pass legacy input criteriaHash failure retained and corrected against native schema.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/AI05-final-independent-verification.json; limits: Automatic review rejected original fixture event retirement before execution; safer clone-only route passed. Exactly23 complete old clone outbox events retired after raw archive; no automatic TTL implementation claim or original history rewrite.

## AI06 — Pass

**Required journey:** MQTT duplicate/out-of-order/expired/missed notice; broker unavailable; association rotated

**Required result:** Notice coalescing/scoping; HTTPS recovery works; old association ignored; no credentials/rules/media embedded in wake.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [AI06-AI07-isolated-worker-native-2026-10-03T04-29-27.220Z-bf46a98d-871b-4953-adf8-bc6d7ff794bc.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/ai-sync/AI06-AI07-isolated-worker-native-2026-10-03T04-29-27.220Z-bf46a98d-871b-4953-adf8-bc6d7ff794bc.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/AI06-AI07-isolated-worker-native-2026-10-03T04-29-27.220Z-bf46a98d-871b-4953-adf8-bc6d7ff794bc.json; limits: Literal AI06/AI07 local broker/connector/worker transport sequences only. Actual native owner and installed connector transport with separate synthetic worker child. Initial provisioning/ACL inputs controlled; installed lifecycle/OS ACL, Applied/model inference and deployment unclaimed. Root independently reran cold reader against four whole Mongo/five whole PostgreSQL datasets. Early inherited No MQTT sentence is superseded only by later explicit actual transport proof; original receipts remain immutable.

## AI07 — Pass

**Required journey:** Connector receives valid broker notice → authenticated local relay → worker HTTPS pull

**Required result:** Actual broker/certificate/relay proof, not mock ACK; connector credentials never shared with worker.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [AI06-AI07-isolated-worker-native-2026-10-03T04-29-27.220Z-bf46a98d-871b-4953-adf8-bc6d7ff794bc.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/ai-sync/AI06-AI07-isolated-worker-native-2026-10-03T04-29-27.220Z-bf46a98d-871b-4953-adf8-bc6d7ff794bc.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/AI06-AI07-isolated-worker-native-2026-10-03T04-29-27.220Z-bf46a98d-871b-4953-adf8-bc6d7ff794bc.json; limits: Literal AI06/AI07 local broker/connector/worker transport sequences only. Actual native owner and installed connector transport with separate synthetic worker child. Initial provisioning/ACL inputs controlled; installed lifecycle/OS ACL, Applied/model inference and deployment unclaimed. Root independently reran cold reader against four whole Mongo/five whole PostgreSQL datasets. Early inherited No MQTT sentence is superseded only by later explicit actual transport proof; original receipts remain immutable.

## AI08 — Pass

**Required journey:** New applied report then older report; partial rule rejection; same cursor conflicting hash

**Required result:** Per-rule exact revision/hash and authenticated identity checked; UI never promotes “received” to “applied”; older report cannot regress newest valid status.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [ai08-same-cursor-conflict-0831c91a-a6b8-42e0-807a-ceea0c4900ab.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/ai-sync/ai08-same-cursor-conflict-0831c91a-a6b8-42e0-807a-ceea0c4900ab.json)
- [ai08-connected-2026-10-02T18-01-27.037Z-904db645-01be-4668-a3f0-462a15ba245a.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/ai-sync/ai08-connected-2026-10-02T18-01-27.037Z-904db645-01be-4668-a3f0-462a15ba245a.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai08-applied-identity-a8eb7f09-9363-431c-8baa-ebdeecddbc0f.json; limits: Synthetic service-client/association and initial camera/frame inputs; no Gateway/DeviceIdentity/mTLS/browser/worker proof. Aggregate arbitrary revisions also accepted, but schema defines opaque worker revision and no owner aggregate identity, so those are qualified contract observations rather than established authority violation. Legacy per-rule guard repair underway.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai08-applied-identity-1ba10877-4b1b-496b-ad2a-3f98215f317d.json; limits: Actual supported legacy criteria/camera/readiness TCP and Mongo; synthetic association identity, no Gateway/mTLS/browser/external worker or V2 mapping. Basic optional metadata remains compatible. Focused readiness suite passes; two other journey fixtures lack older taxonomy/snapshot mock dependencies and are being corrected, not waived. No full AI08 acceptance or aggregate owner-issued revision claim.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai08-same-cursor-conflict-0831c91a-a6b8-42e0-807a-ceea0c4900ab.json; limits: Native internal-token ingress with synthetic machine identity/association and initial publication inputs. Actual selected UI pure helper only, no connected browser or genuine machine authorization. All old AI08 source pins unchanged except previously reviewed Topology scope-forwarding domain; no new source fix.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai08-connected-2026-10-02T18-01-27.037Z-904db645-01be-4668-a3f0-462a15ba245a.json; limits: Synthetic worker readiness inputs and opaque aggregate labels; no externalworker execution/inference/camera-specific assignment or deployed-ingress claim. Human E2E/IAM/legal grant leaves are controlled; machine certificate/capability/current association is native authority. Full stated AI08 local sequence accepted, broader live/registry/Ledger APIs do not supply acceptance.

## AI09 — Pass

**Required journey:** Unsupported contract version/capability → diagnostic → compatible worker/config

**Required result:** Persistent blocked reason; last valid rules continue; handshake documents required schema without breaking old strict ingress.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete stated local applying-consumer variant is mapped in ai-sync/applying-mock/family-closure-audit.json and independently verified; no physical inference or staging revision claim.

Evidence references:

- [AI-applying-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/AI-applying-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/baseline/AI-applying-final-independent-verification.json; limits: Local applying mock, no physical inference or deployed worker/version-negotiation claim. Original admission global failures retained with successful-prefix qualification. AI05 lower-retention checkpoint excluded from this closure. Native report/readiness and capability variants are explicitly qualified in family-closure-audit.json.

## AI10 — Pass

**Required journey:** Expired/revoked certificate, bad trust, missing capability, 400/401/403/429/5xx/timeout

**Required result:** Distinct diagnostic and bounded retry/backoff; no credential leakage; scope denied on every owner endpoint.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete stated local certificate/capability/diagnostic/retry family passed through native owners and registered-client TLS with independent cold; declared transport injection and consumer/server diagnostic limits retained.

Evidence references:

- [AI10-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/AI10-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/staging-machine-recording.json; limits: Recording capability only: does not prove AI-assigned worker topology snapshot, revision application, relay or revoked/expired certificate variants.
- artifact: artifacts/workflow-recovery-20261001/execution/ai-sync/ai-sync-real-owners.json; limits: Fixture HTTPS edge and received-only checkpoint, no actual external worker application/MQTT/staging ingress proof. Canonical two-rule payload is a single event: multi-event correlation-group pagination remains unproved. Initial harness legacy-criteria/status assumptions preserved separately.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/AI10-final-independent-verification.json; limits: Transient network faults are declared local mock injections; final success uses actual owner routes. Expiry diagnostic verifies native X509 validity and retained CA issuer/signature; generic server resets remain unknown. No staging rollout, inference, new registered identity/grant or external sends.

## AI11 — Pass

**Required journey:** Worker alive but no successful apply → readiness expires → reconnect/apply

**Required result:** Contact, delivery, readiness and application shown separately with timestamps; stale status not silently green.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete stated local applying-consumer variant is mapped in ai-sync/applying-mock/family-closure-audit.json and independently verified; no physical inference or staging revision claim.

Evidence references:

- [AI-applying-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/AI-applying-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/baseline/AI-applying-final-independent-verification.json; limits: Local applying mock, no physical inference or deployed worker/version-negotiation claim. Original admission global failures retained with successful-prefix qualification. AI05 lower-retention checkpoint excluded from this closure. Native report/readiness and capability variants are explicitly qualified in family-closure-audit.json.

## LP01 — Pass

**Required journey:** Open visit → choose each action → inspect confirmation → Cancel → confirm with note

**Required result:** Cancel writes nothing; confirmation identifies visit/plate/action/consequence/scope; exact decision saved with authenticated actor/time/note.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [lp01-final-2026-10-02T19-56-59.148Z-cd1f1896-0d52-432c-ac87-e3b89f9d9d5a-connected-ui.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/lp01-final-2026-10-02T19-56-59.148Z-cd1f1896-0d52-432c-ac87-e3b89f9d9d5a-connected-ui.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/real-mongo-owners.json; limits: No LPR browser confirmation/cancel, cold independent session, fault-after-commit, secondary alert/ledger delivery or complete family proof.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/connected-ui.json; limits: Controlled human identity/IAM/legal leaves, synthetic records and disabled media storage. No worker restart/effect claim, machine HTTP, exact worker-applied version, inference/qualifying incident creation or complete-family acceptance. Disabled camera/navigation-only permissions/legal leaf/nested note fixture failures are preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/lpr-facts-admission-2026-10-02T13-00-20.619Z-3f5e3d9b-4840-4478-9f24-2b7972689384.json; limits: Synthetic initial scope/recognition fixture and trusted internal grant envelope, actualdecision controller/nativewrites; no inference/mTLS/PG/Gateway/browser. EmptyactualAlerts journal required, escalationsecondary genuinelyunserved remains pending, otherowners/Analyticsunavailable and summaryInputnull. Current settings additions compiledcontext only, noR13delivery acceptance. Initialmissingfixtureexport failure retained and corrected without weakening. No complete family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/lp01-final-2026-10-02T19-56-59.148Z-cd1f1896-0d52-432c-ac87-e3b89f9d9d5a-connected-ui.json; limits: Synthetic initial owned visit rows and local human JWE/controlled IAM/legal leaves. Actual Gateway guards/DTOs/LPR native authority/outbox/store/Mongo and compiled UI are real; no Keycloak, physical gate or successful secondary Alerts/Recordings acceptance. Escalation deliberately pending and truthful. Earlier obsolete build-pin failure and current six-action proof retained; final adds whole-row Cancel and explicit confirmation facts without relaxing original oracles. No deployment or external sends.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/lp03-fresh-confirmation-after-2026-10-02T20-26-37.208Z-30b814e5-6a72-4dbd-9747-6acb4a48ff21-connected-ui.json; limits: No externalAlertsacceptance/humanOIDC/physicalgate claim. Pendingescalation freshpostterminal and12before/aftercommit uncertainaction variants remainforthcoming, so LP03notcomplete. Controlledinitialnativevisits/humanIAMleaves declared; original5failbaseline preserved. AdjacentmeaningfulUIregression3freshnotes/keys inclsameopeninspector/coldreload prepared, focusedtestpendingafterV03lease.

## LP02 — Pass

**Required journey:** Double click/conflicting action during pending → success → refresh/new session

**Required result:** Only selected button says Saving; one decision for confirmed action; other controls retain correct labels and safe disabled state.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [real-mongo-owners.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/owners/real-mongo-owners.json)
- [connected-ui.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/connected-ui.json)
- [double-activation-elevated-connected-ui.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/double-activation-elevated-connected-ui.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/real-mongo-owners.json; limits: No LPR browser confirmation/cancel, cold independent session, fault-after-commit, secondary alert/ledger delivery or complete family proof.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/connected-ui.json; limits: Controlled human identity/IAM/legal leaves, synthetic records and disabled media storage. No worker restart/effect claim, machine HTTP, exact worker-applied version, inference/qualifying incident creation or complete-family acceptance. Disabled camera/navigation-only permissions/legal leaf/nested note fixture failures are preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/double-activation-elevated-connected-ui.json; limits: Controlled local E2E/IAM inputs and synthetic fresh visit; no real OIDC or machine recognition. Redis actually refused, only unrelated Watchlist owner omitted after source trace; LPR persistence and response are real. Initial sandbox spawnEPERM and before-prune copies retained. Ports3001/3100 released. Combined with earlier all-six-action pending/cold owner proof, this completes the stated local LP02 sequence.

## LP03 — Pass

**Required journey:** Timeout before commit vs response lost after commit → readback → Retry

**Required result:** Same idempotency key for uncertain action; one durable result. A newly confirmed identical action receives a new key/history entry.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [lp03-fresh-confirmation-after-2026-10-02T20-26-37.208Z-30b814e5-6a72-4dbd-9747-6acb4a48ff21-connected-ui.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/lp03-fresh-confirmation-after-2026-10-02T20-26-37.208Z-30b814e5-6a72-4dbd-9747-6acb4a48ff21-connected-ui.json)
- [lp03-uncertainty-after-2026-10-02T20-32-50.698Z-4df6b95e-7094-4e77-b56b-6fa7c1bf6d9f-connected-ui.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/lp03-uncertainty-after-2026-10-02T20-32-50.698Z-4df6b95e-7094-4e77-b56b-6fa7c1bf6d9f-connected-ui.json)
- [lp03-escalation-terminal-2026-10-02T21-01-29.413Z-05a00f9f-5935-49e4-a6b5-d0bfe2b68649-connected-ui.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/lp03-escalation-terminal-2026-10-02T21-01-29.413Z-05a00f9f-5935-49e4-a6b5-d0bfe2b68649-connected-ui.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/real-mongo-owners.json; limits: No LPR browser confirmation/cancel, cold independent session, fault-after-commit, secondary alert/ledger delivery or complete family proof.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/connected-ui.json; limits: Controlled human identity/IAM/legal leaves, synthetic records and disabled media storage. No worker restart/effect claim, machine HTTP, exact worker-applied version, inference/qualifying incident creation or complete-family acceptance. Disabled camera/navigation-only permissions/legal leaf/nested note fixture failures are preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/mobile-affected-contracts.log; limits: Contract test substitutions only. No Android/iOS device or full native acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/lp03-fresh-confirmation-2026-10-02T20-09-55.774Z-70f177eb-f300-45b6-9cde-1cc652a66673-connected-ui.json; limits: Controlled native human/IAM and synthetic isolated initialvisits; secondaryeffectsunavailable. Failedreceipt cleanupStatus is genericReviewfailure text, although actualfinally closesownedWeb/nativeapps/connections; no cleanup failure logged. Minimum Webpage/spec repair inprogress, no repairedpass or familyacceptance yet.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/lp03-fresh-confirmation-after-2026-10-02T20-26-37.208Z-30b814e5-6a72-4dbd-9747-6acb4a48ff21-connected-ui.json; limits: No externalAlertsacceptance/humanOIDC/physicalgate claim. Pendingescalation freshpostterminal and12before/aftercommit uncertainaction variants remainforthcoming, so LP03notcomplete. Controlledinitialnativevisits/humanIAMleaves declared; original5failbaseline preserved. AdjacentmeaningfulUIregression3freshnotes/keys inclsameopeninspector/coldreload prepared, focusedtestpendingafterV03lease.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/lp03-uncertainty-after-2026-10-02T20-32-50.698Z-4df6b95e-7094-4e77-b56b-6fa7c1bf6d9f-connected-ui.json; limits: Controlledtransportabort/externalunavailablesecondary leaves declared; no fulfilledsuccessfulproductresponses. Twooldfocusedtests expectedsettledsame-actiondisabled, conflictingmatrixnewconfirmationrequirement; onlythose2terminalexpectationsupdatedtoEnabled, allpendingdisabled/dedup/note/body/permissionoraclesretained. Initial6/8logretained; corrected9/9 passes. SourceWebunchanged afterbuild, test-onlyexpectationsdo notrequireanotherbuild. Freshescalationafteractualeffectterminal remains LP03gap.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/lp03-escalation-terminal-2026-10-02T21-01-29.413Z-05a00f9f-5935-49e4-a6b5-d0bfe2b68649-connected-ui.json; limits: Synthetic owned initial inventory/human IAM and capped unavailable notifier leaf declared; actual native acceptance/workflows/effects are not canned. One notifier attempted/failed, second suppressed by real incident policy; no external delivery claim. Premature asynchronous observation and exact-parent-text locator failures preserved; terminal wait/direct TEXT_NODE exactness correct fixture without weakening native key/history/effect oracles.

## LP04 — Pass

**Required journey:** Save succeeds, immediate readback fails → Retry details

**Required result:** “Saved; latest details unavailable”; saved result never relabeled Failed; note/focus retained.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [lp04-focus-after-2026-10-02T21-02-13.575Z-dbe74dfc-6a77-49b4-b3ad-450e06944b67-connected-ui.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/lp04-focus-after-2026-10-02T21-02-13.575Z-dbe74dfc-6a77-49b4-b3ad-450e06944b67-connected-ui.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/connected-ui.json; limits: Controlled human identity/IAM/legal leaves, synthetic records and disabled media storage. No worker restart/effect claim, machine HTTP, exact worker-applied version, inference/qualifying incident creation or complete-family acceptance. Disabled camera/navigation-only permissions/legal leaf/nested note fixture failures are preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/lp04-focus-diagnostic-2026-10-02T20-48-41.286Z-c3acde5f-4175-421a-9da8-bbdf318752ad-connected-ui.json; limits: Controlled immediate detail transport abort and unavailable secondary effects declared; no staging or complete LP04 acceptance. Root minimum shared six-action confirmation focus repair pending.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/lp04-focus-after-2026-10-02T21-02-13.575Z-dbe74dfc-6a77-49b4-b3ad-450e06944b67-connected-ui.json; limits: Existing Radix Content ref/effect restores focus only when busy/outcome transition left it outside; button disabled and decisionInFlight guards unchanged. Controlled detail transport faults/secondary unavailable declared. Adjacent focused regression pending before complete acceptance; no staging or external messages.

## LP05 — Pass

**Required journey:** Ledger disabled/unavailable; notification/Analytics effect unavailable → restart effect worker

**Required result:** Decision durable and successful; no Ledger client/claim/retry/new pending effect when disabled; secondary outcomes truthful and recoverable.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [LP05-real-time-worker-native-2026-10-03T02-05-11.150Z-6e93c607-7884-4702-a3c3-6ffd0b380e36.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-effects/LP05-real-time-worker-native-2026-10-03T02-05-11.150Z-6e93c607-7884-4702-a3c3-6ffd0b380e36.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/connected-ui.json; limits: Controlled human identity/IAM/legal leaves, synthetic records and disabled media storage. No worker restart/effect claim, machine HTTP, exact worker-applied version, inference/qualifying incident creation or complete-family acceptance. Disabled camera/navigation-only permissions/legal leaf/nested note fixture failures are preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-baseline-real-mongo.json; limits: Baseline failure, repair underway. Actual Mongo/TCP owners with synthetic recognition/topology and controlled notifier; no external send or full-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/analytics-lease-baseline-real-mongo.json; limits: Baseline failure, existing attempt/lease fencing repair underway. Local synthetic owners, no deployed/external effects or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-real-mongo-2026-10-02T09-34-53.292Z-9296f260-ea89-4c23-aa23-a844e9bdff04.json; limits: Synthetic recognition and controlled notifier only. Initial retest camera fixture lost its id to a Mongoose virtual; diagnosed and corrected in fixture, failures retained. Automatic recovery and complete-family acceptance remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-lost-ack-real-mongo-2026-10-02T09-35-12.451Z-55d1e680-a4e5-4c13-8f68-2ee307354a65.json; limits: Controlled transport fault/notifier, no external delivery. Human-triggered recovery only, not autonomous worker recovery or complete LP05/LP06.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/analytics-lease-real-mongo-2026-10-02T09-27-07.877Z-1f030162-99fc-415f-adf1-dd6bf6bd0df0.json; limits: Owner/dispatcher contract proof with explicit clock advancement, no physical worker crash or deployed complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/recovery-conflicts-real-mongo-2026-10-02T09-35-31.720Z-ab42d116-4813-487b-9b74-fc25546c4282.json; limits: Failure retained; distinct action causation repair and older-row compatibility checks underway. Supported tenant purge proves disappearance only; no closed visit seeded.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/mobile-affected-contracts.log; limits: Contract test substitutions only. No Android/iOS device or full native acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-autonomous-real-mongo-2026-10-02T09-56-06.720Z-4ecc6e45-9a83-4010-a00b-28a4c7a403f2.json; limits: Connection/owner reconstruction and explicit process-local clock, not physical worker kill; controlled notifier only. No real provider, browser or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/legacy-action-summary-real-mongo-2026-10-02T09-55-27.547Z-9b3ad312-bf61-49d1-8005-6ab30601f04b.json; limits: No historical backfill or fabricated old record; compiled baseline bytes and current bytes recorded separately. No deployed rollout/browser proof.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/recovery-conflicts-real-mongo.json; limits: Controlled unavailable Alerts leaf, actual Analytics TCP/Mongo; owner recreation/clock not physical kill. Scoped tenant purge is disappearance, not supported visit closure. Complete family/browser/deployed proof remains pending.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/recovery-conflicts-real-mongo-2026-10-02T10-03-40.288Z-88e92c54-b76c-4746-b539-8838713f843f.json; limits: Controlled unavailable Alerts leaf, actual Analytics TCP/Mongo; owner recreation/clock not physical kill. Scoped tenant purge is disappearance, not supported visit closure. Complete family/browser/deployed proof remains pending.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/shared-clock-proof-audit.json; limits: Only the scheduler BSON type fault is currently established by an actual cold raw read and clone diagnostic, and scheduler reproof now passes with local named Date. Earlier numeric counts/event-times/identity/unchanged readbacks remain observations; affected native Date persistence/history/recovery claims need targeted cold inspection or reproof. A source exposure is not proof that every Date field was persisted as a number; no blanket withdrawal or promotion. Owned raw-date inspection prepared next.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/native-date-type-inspection-2026-10-02T15-10-15.110Z-baf1d16f-37ff-42eb-af78-4dd4b16eb324.json; limits: Bounded100 documents per tenant/collection, metadata projection only, no Mongo writes/indexes/cleanup or rerun. Recovery receipt omitted tenant; root uniquely binds the source-declared synthetic fixture-decisions UUID tenant inside its receipt-owned isolated database, fails if ambiguous, then exact tenant predicates. Optional missing fields remain missing. First inspector preflight failure retained: summary uses checks.passed instead of checks.pass; exact schema corrected, original script preserved. No whole-family or new history-query acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/LP05-real-time-worker-native-2026-10-03T02-05-11.150Z-6e93c607-7884-4702-a3c3-6ffd0b380e36.json; limits: ["Local worker lifecycle stop/start on fresh connections, not staging deployment or physical process kill. Notification emitted means durable Alerts handoff, not provider delivery. Human principal is a declared trusted input, not OIDC."]

## LP06 — Pass

**Required journey:** Crash after effect claim, duplicate effect, concurrent operators, visit deleted/closed during confirmation

**Required result:** Defined receipt/conflict behavior; no lost decisions or duplicate escalation; history ordering and actors valid after restart.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local crash/recovery/duplicate/concurrent-actor/supported-disappearance family passes actual native owners and physical isolated-worker termination with one independent cold; dedicated unavailable lifecycle and auth/provider limits explicit.

Evidence references:

- [LP06-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/LP06-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/first-connected-decisions-browser.json; limits: Controlled human identity/IAM and disabled media storage. Ten LPR browser decision groups still fail and are under investigation. No machine HTTP/worker/inference, qualifying incident creation, external effects or full-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/connected-ui.json; limits: Controlled human identity/IAM/legal leaves, synthetic records and disabled media storage. No worker restart/effect claim, machine HTTP, exact worker-applied version, inference/qualifying incident creation or complete-family acceptance. Disabled camera/navigation-only permissions/legal leaf/nested note fixture failures are preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-baseline-real-mongo.json; limits: Baseline failure, repair underway. Actual Mongo/TCP owners with synthetic recognition/topology and controlled notifier; no external send or full-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/analytics-lease-baseline-real-mongo.json; limits: Baseline failure, existing attempt/lease fencing repair underway. Local synthetic owners, no deployed/external effects or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-real-mongo-2026-10-02T09-34-53.292Z-9296f260-ea89-4c23-aa23-a844e9bdff04.json; limits: Synthetic recognition and controlled notifier only. Initial retest camera fixture lost its id to a Mongoose virtual; diagnosed and corrected in fixture, failures retained. Automatic recovery and complete-family acceptance remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-lost-ack-real-mongo-2026-10-02T09-35-12.451Z-55d1e680-a4e5-4c13-8f68-2ee307354a65.json; limits: Controlled transport fault/notifier, no external delivery. Human-triggered recovery only, not autonomous worker recovery or complete LP05/LP06.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/analytics-lease-real-mongo-2026-10-02T09-27-07.877Z-1f030162-99fc-415f-adf1-dd6bf6bd0df0.json; limits: Owner/dispatcher contract proof with explicit clock advancement, no physical worker crash or deployed complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/recovery-conflicts-real-mongo-2026-10-02T09-35-31.720Z-ab42d116-4813-487b-9b74-fc25546c4282.json; limits: Failure retained; distinct action causation repair and older-row compatibility checks underway. Supported tenant purge proves disappearance only; no closed visit seeded.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-autonomous-real-mongo-2026-10-02T09-56-06.720Z-4ecc6e45-9a83-4010-a00b-28a4c7a403f2.json; limits: Connection/owner reconstruction and explicit process-local clock, not physical worker kill; controlled notifier only. No real provider, browser or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/legacy-action-summary-real-mongo-2026-10-02T09-55-27.547Z-9b3ad312-bf61-49d1-8005-6ab30601f04b.json; limits: No historical backfill or fabricated old record; compiled baseline bytes and current bytes recorded separately. No deployed rollout/browser proof.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/recovery-conflicts-real-mongo.json; limits: Controlled unavailable Alerts leaf, actual Analytics TCP/Mongo; owner recreation/clock not physical kill. Scoped tenant purge is disappearance, not supported visit closure. Complete family/browser/deployed proof remains pending.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/recovery-conflicts-real-mongo-2026-10-02T10-03-40.288Z-88e92c54-b76c-4746-b539-8838713f843f.json; limits: Controlled unavailable Alerts leaf, actual Analytics TCP/Mongo; owner recreation/clock not physical kill. Scoped tenant purge is disappearance, not supported visit closure. Complete family/browser/deployed proof remains pending.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/shared-clock-proof-audit.json; limits: Only the scheduler BSON type fault is currently established by an actual cold raw read and clone diagnostic, and scheduler reproof now passes with local named Date. Earlier numeric counts/event-times/identity/unchanged readbacks remain observations; affected native Date persistence/history/recovery claims need targeted cold inspection or reproof. A source exposure is not proof that every Date field was persisted as a number; no blanket withdrawal or promotion. Owned raw-date inspection prepared next.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/native-date-type-inspection-2026-10-02T15-10-15.110Z-baf1d16f-37ff-42eb-af78-4dd4b16eb324.json; limits: Bounded100 documents per tenant/collection, metadata projection only, no Mongo writes/indexes/cleanup or rerun. Recovery receipt omitted tenant; root uniquely binds the source-declared synthetic fixture-decisions UUID tenant inside its receipt-owned isolated database, fails if ambiguous, then exact tenant predicates. Optional missing fields remain missing. First inspector preflight failure retained: summary uses checks.passed instead of checks.pass; exact schema corrected, original script preserved. No whole-family or new history-query acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/LP06-final-independent-verification.json; limits: Controlled external notifier and backend scoped-principal fixture, no real provider/session proof. Dedicated visit close/delete route unavailable; supported tenant-purge disappearance race only, no invented closed row. Initial missing-index503 retained; exact current native Mongoose provider/model.init restores SAME owned schema, no product/guard edit or new fixture.

## LP07 — Pass

**Required journey:** Create/update/delete future-visit vehicle policy → new matching visit → inspect old visit

**Required result:** Real Mongo upsert succeeds; policy inventory distinct from historical decision; no retroactive gate/action claim.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [LP07-policy-lifecycle-2026-10-02T23-43-36.493Z-8bbf3c89-983d-4aaa-b465-3eafaf3f5ef3.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/LP07-policy-lifecycle-2026-10-02T23-43-36.493Z-8bbf3c89-983d-4aaa-b465-3eafaf3f5ef3.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/real-mongo-owners.json; limits: No LPR browser confirmation/cancel, cold independent session, fault-after-commit, secondary alert/ledger delivery or complete family proof.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/first-connected-decisions-browser.json; limits: Controlled human identity/IAM and disabled media storage. Ten LPR browser decision groups still fail and are under investigation. No machine HTTP/worker/inference, qualifying incident creation, external effects or full-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/connected-ui.json; limits: Controlled human identity/IAM/legal leaves, synthetic records and disabled media storage. No worker restart/effect claim, machine HTTP, exact worker-applied version, inference/qualifying incident creation or complete-family acceptance. Disabled camera/navigation-only permissions/legal leaf/nested note fixture failures are preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/lpr-facts-admission-2026-10-02T13-00-20.619Z-3f5e3d9b-4840-4478-9f24-2b7972689384.json; limits: Synthetic initial scope/recognition fixture and trusted internal grant envelope, actualdecision controller/nativewrites; no inference/mTLS/PG/Gateway/browser. EmptyactualAlerts journal required, escalationsecondary genuinelyunserved remains pending, otherowners/Analyticsunavailable and summaryInputnull. Current settings additions compiledcontext only, noR13delivery acceptance. Initialmissingfixtureexport failure retained and corrected without weakening. No complete family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/LP07-policy-lifecycle-2026-10-02T23-43-36.493Z-8bbf3c89-983d-4aaa-b465-3eafaf3f5ef3.json; limits: Synthetic trusted principal/camera initial envelope and actual native Mongo owners/TCP; no browser/mTLS/gate/provider proof. Supported caller envelope/date-field fixture failures preserved; no product repair needed. Current R04 core changes require compatible LP07 regression before release.

## LP08 — Pass

**Required journey:** Historical entry lacks decision; empty note; long/Arabic note; stale totals

**Required result:** Decision unavailable shown without inference; no substituted note; stale marker and last-updated time, readable retry.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal historical/empty/long Arabic/network-stale family passes on the same native saved records. Failed setup and transient viewport assertion remain retained; no business-retention or native-device claim.

Evidence references:

- [LP08-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/LP08-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/baseline/LP08-final-independent-verification.json; limits: Original malformed-ID/host fixtures and immediate viewport assertion retained; no product fix for these setup faults. Read-only inspection changes only three native summary-cache metadata fields, exact actual request range verified; business rows/cache payload unchanged. Synthetic human/IAM, no real OIDC/native device/staging/external message claim.

## LP09 — Pass

**Required journey:** Evidence None/Processing/Available/Expired/Denied/Missing → owner URL refresh → play

**Required result:** Badge reflects actual metadata/openability; exact clip/time/tenant; refresh expiry once through owner, no unrelated fallback media.

**Recorded proof:** Connected local native owners, genuine human sessions, actual Web UI and decoded clip; retained independent cold denial/missing; explicit consumer expiry applicability.

**Recorded qualification/limits:** Pass for actual authenticated private proxy consumer. No literal expired-link badge, staging deployment, native phone or other-family claim.

Evidence references:

- [LP09-root-qualified-proxy-composite-20261006.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/LP09-root-qualified-proxy-composite-20261006.json)
- [LP09-PROXY-EXPIRY-CLARIFICATION-20261006.md](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/LP09-PROXY-EXPIRY-CLARIFICATION-20261006.md)

## LP10 — Not run

**Required journey:** Assigned operator, viewer and other-site user invoke direct decision/policy routes

**Required result:** Exact grants enforced at backend; no writes or history leakage on denial; keyboard/phone confirmation and focus usable.

**Recorded proof:** Partial evidence recorded; see each artifact for its actual proof layer and limitations.

**Recorded qualification/limits:** Complete family acceptance pending; 1 narrower evidence records exist. Not run refers to the full family, not absence of work.

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/real-mongo-owners.json; limits: No LPR browser confirmation/cancel, cold independent session, fault-after-commit, secondary alert/ledger delivery or complete family proof.

## N01 — Pass

**Required journey:** Known mapped alert → outbox → provider acceptance → callback → UI history

**Required result:** Correct authorized recipients, template fields/site/camera/time/type and channel policy; IDs correlated. Accepted remains distinct from Delivered/Read.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [N01-same-alert-2026-10-03T08-28-33.329Z-c29d92fc06a148be81e38e45e58762ac.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/notifications-ui/N01-same-alert-2026-10-03T08-28-33.329Z-c29d92fc06a148be81e38e45e58762ac.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/baseline-truth-connected-ui.json; limits: Loopback HTTP/SMTP only, controlled human identity/IAM and synthetic Alert read fixtures. No external messages, camera-scoped authority, queued provider switch or complete family acceptance. Initial terminal payload assumption retained separately.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/connected-ui.json; limits: Local human identity/IAM seams and synthetic Alert reads. Two HTTP and two SMTP effects stay loopback; camera-scope denial is being investigated. No external send, queued provider-switch or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/N01-same-alert-2026-10-03T08-28-33.329Z-c29d92fc06a148be81e38e45e58762ac.json; limits: Synthetic initial owned site/type/human input; capped Meta media/messages/signedcallback leaf only. No external WhatsApp or actualvendor-delivery claim.

## N02 — Pass

**Required journey:** Duplicate alert/effect and retry after ambiguous provider timeout

**Required result:** One logical delivery intent; provider dedupe/reconciliation behavior documented. If exactly-once physical sending cannot be guaranteed by provider, expose uncertainty and block any stronger claim.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [N02-duplicate-intent-owner-2026-10-03T08-07-26.698Z-67b1e2b389a54707a7657ae1ff80bce0.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/notifications-ui/N02-duplicate-intent-owner-2026-10-03T08-07-26.698Z-67b1e2b389a54707a7657ae1ff80bce0.json)

Partial evidence remains partial:

- real HTTP/SMTP + Mongo; artifact: artifacts/workflow-recovery-20261001/execution/baseline/notification-lost-response-before.json; limits: External physical delivery remains unauthorized; full callback/UI cross-surface acceptance incomplete.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/baseline-truth-connected-ui.json; limits: Loopback HTTP/SMTP only, controlled human identity/IAM and synthetic Alert read fixtures. No external messages, camera-scoped authority, queued provider switch or complete family acceptance. Initial terminal payload assumption retained separately.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/connected-ui.json; limits: Local human identity/IAM seams and synthetic Alert reads. Two HTTP and two SMTP effects stay loopback; camera-scope denial is being investigated. No external send, queued provider-switch or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/recovery-real-mongo.json; limits: Single capped loopback receiver; abandoned native owner claim before provider invocation plus explicit lease clock, not physical process kill. No real vendor/configuration or complete N08/browser acceptance. Initial test database-name length error retained.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/N02-duplicate-intent-owner-2026-10-03T08-07-26.698Z-67b1e2b389a54707a7657ae1ff80bce0.json; limits: Local AiSensy HTTP sink; provider has no idempotency/reconciliation API, no physical exactlyonce. requestBodyHashes metadata label corrected by cold receipt. Reuses qualified N03 Unknown UI.

## N03 — Pass

**Required journey:** 408/429/5xx/transient network vs permanent credential/template/recipient failure

**Required result:** Correct retry/backoff class; bounded attempts and understandable final state; no retry storm.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [N03-readonly-2026-10-03T07-52-34.841Z-439e19c6-f0c1-46d2-bc5a-1422379ab845.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/notifications-ui/N03-readonly-2026-10-03T07-52-34.841Z-439e19c6-f0c1-46d2-bc5a-1422379ab845.json)

Partial evidence remains partial:

- real loopback owner retry; artifact: artifacts/workflow-recovery-20261001/execution/baseline/notifications-regression.log; limits: No real provider credential/recipient sends; full UI error/retry cases incomplete.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/baseline-truth-connected-ui.json; limits: Loopback HTTP/SMTP only, controlled human identity/IAM and synthetic Alert read fixtures. No external messages, camera-scoped authority, queued provider switch or complete family acceptance. Initial terminal payload assumption retained separately.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/connected-ui.json; limits: Local human identity/IAM seams and synthetic Alert reads. Two HTTP and two SMTP effects stay loopback; camera-scope denial is being investigated. No external send, queued provider-switch or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/recovery-real-mongo.json; limits: Single capped loopback receiver; abandoned native owner claim before provider invocation plus explicit lease clock, not physical process kill. No real vendor/configuration or complete N08/browser acceptance. Initial test database-name length error retained.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/N03-native-retry-classifications-2026-10-03T06-11-58.623Z-13c116bd-f88b-4df5-b042-5aee70615932.json; limits: Explicit supported drain-clock inputs avoid waiting real minutes. Actual local provider transport only; final native public states captured, complete browser retry/error history and full N03 family remain pending. No real vendor credentials or external sends.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/N03-native-default-attempt-bound-2026-10-03T06-19-17.707Z-56bd9847-053c-4997-8d8c-bc1f51e2cfcc.json; limits: Supported explicit drain clock inputs only; no global Date override. Full browser error/retry history and complete N03 family remain pending. No real vendor credentials, messages or deployment.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/N03-readonly-2026-10-03T07-52-34.841Z-439e19c6-f0c1-46d2-bc5a-1422379ab845.json; limits: Initial site-scoped human authority input; no sender registered; Arabic shell uses existing English truth phrases.

## N04 — Pass

**Required journey:** Valid callback repeated/out of order; late failed vs delivered; unknown message

**Required result:** Stored provider ID and forward transition policy enforced; stale events cannot overwrite newer truth; unknown callback does not create a delivery.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [connected-ui.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/notifications-ui/connected-ui.json)
- [meta-callback-connected-owner-2026-10-02T18-42-50.165Z-0fa84d41-dab8-4ef0-87d0-06003583e6fb.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/notifications-ui/meta-callback-connected-owner-2026-10-02T18-42-50.165Z-0fa84d41-dab8-4ef0-87d0-06003583e6fb.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/baseline-truth-connected-ui.json; limits: Loopback HTTP/SMTP only, controlled human identity/IAM and synthetic Alert read fixtures. No external messages, camera-scoped authority, queued provider switch or complete family acceptance. Initial terminal payload assumption retained separately.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/connected-ui.json; limits: Local human identity/IAM seams and synthetic Alert reads. Two HTTP and two SMTP effects stay loopback; camera-scope denial is being investigated. No external send, queued provider-switch or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/meta-callback-connected-owner-2026-10-02T17-46-32.306Z-bc02ec9f-066d-4182-bead-9f7c6e1b10a9.json; limits: Synthetic external protocol/asset transport fixtures, no actual vendor/handset/inbox; native DNS/private-host/media/header/template/receipt validation retained. Three earlier harness failures retained and exact before-copies kept; only return shape/public asset transport/dynamic port corrected. No product changes. N04 stated local sequence accepted; N05 broader permissions/logging and N06 handset-failure variants remain open.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/meta-callback-connected-owner-2026-10-02T18-42-50.165Z-0fa84d41-dab8-4ef0-87d0-06003583e6fb.json; limits: Same declared loopback external provider/snapshot input boundaries as prior N04 receipt; no real vendor/handset/OIDC proof. No new product patch or external messages.

## N05 — Pass

**Required journey:** Bad signature/body tamper/wrong phone identity/cross-tenant provider ID

**Required result:** Rejected without state change; raw request body validated as required; secret/body private data absent from logs.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [N05-meta-callback-transaction-after-2026-10-03T00-14-11.985Z-f7596c70-a6c5-4ff3-960a-8e7c41d34d7c.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/notifications-ui/N05-meta-callback-transaction-after-2026-10-03T00-14-11.985Z-f7596c70-a6c5-4ff3-960a-8e7c41d34d7c.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/baseline-truth-connected-ui.json; limits: Loopback HTTP/SMTP only, controlled human identity/IAM and synthetic Alert read fixtures. No external messages, camera-scoped authority, queued provider switch or complete family acceptance. Initial terminal payload assumption retained separately.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/connected-ui.json; limits: Local human identity/IAM seams and synthetic Alert reads. Two HTTP and two SMTP effects stay loopback; camera-scope denial is being investigated. No external send, queued provider-switch or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/scope-negative-2026-10-02T08-53-37-301Z-8645366e.json; limits: Synthetic retained fixtures and controlled human identity/IAM leaves. Missing source-object authorization is a reproduced local defect; cause repair underway. No full permission or notification-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/scope-negative-2026-10-02T09-11-46-889Z-f3c55ab0.json; limits: Controlled human identity/IAM and synthetic retained records; no staging, native or complete permission/notification-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/scope-negative-2026-10-02T09-39-43-644Z-68310538.json; limits: Controlled identity/IAM and synthetic Alert read fixtures. No staging/device or complete family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/meta-callback-connected-owner-2026-10-02T17-46-32.306Z-bc02ec9f-066d-4182-bead-9f7c6e1b10a9.json; limits: Synthetic external protocol/asset transport fixtures, no actual vendor/handset/inbox; native DNS/private-host/media/header/template/receipt validation retained. Three earlier harness failures retained and exact before-copies kept; only return shape/public asset transport/dynamic port corrected. No product changes. N04 stated local sequence accepted; N05 broader permissions/logging and N06 handset-failure variants remain open.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/N05-meta-callback-transaction-after-2026-10-03T00-14-11.985Z-f7596c70-a6c5-4ff3-960a-8e7c41d34d7c.json; limits: N05 actual raw HTTP/native Mongo transactions and supported independent retry race, capped loopback provider protocol inputs; no real messages/handset/replica failover claim.

## N06 — Pass

**Required journey:** Callback never arrives; provider accepts but handset not reached

**Required result:** Submitted/unknown remains truthful; no invented delivered state. Email transport acceptance likewise not proof of inbox receipt.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [N06-connected-owner.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/notifications-ui/N06-native-run6/N06-connected-owner.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/baseline-truth-connected-ui.json; limits: Loopback HTTP/SMTP only, controlled human identity/IAM and synthetic Alert read fixtures. No external messages, camera-scoped authority, queued provider switch or complete family acceptance. Initial terminal payload assumption retained separately.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/connected-ui.json; limits: Local human identity/IAM seams and synthetic Alert reads. Two HTTP and two SMTP effects stay loopback; camera-scope denial is being investigated. No external send, queued provider-switch or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/meta-callback-connected-owner-2026-10-02T17-46-32.306Z-bc02ec9f-066d-4182-bead-9f7c6e1b10a9.json; limits: Synthetic external protocol/asset transport fixtures, no actual vendor/handset/inbox; native DNS/private-host/media/header/template/receipt validation retained. Three earlier harness failures retained and exact before-copies kept; only return shape/public asset transport/dynamic port corrected. No product changes. N04 stated local sequence accepted; N05 broader permissions/logging and N06 handset-failure variants remain open.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/N06-native-run6/N06-connected-owner.json; limits: N06 protocol inputs use capped loopback HTTP/SMTP and controlled identity; no real handset/inbox delivery claimed.

## N07 — Pass

**Required journey:** Missing/expired/non-JPEG/oversized evidence; provider media upload failure

**Required result:** Defined text/media fallback or explicit failure; no broken attachment presented as successful; no raw private storage URL.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [N07-evidence-after-native-2026-10-03T01-20-18.093Z-aff7d6c5-5d27-488f-9a3c-6388eac4b085.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/notifications-ui/N07-evidence-after-native-2026-10-03T01-20-18.093Z-aff7d6c5-5d27-488f-9a3c-6388eac4b085.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/baseline-truth-connected-ui.json; limits: Loopback HTTP/SMTP only, controlled human identity/IAM and synthetic Alert read fixtures. No external messages, camera-scoped authority, queued provider switch or complete family acceptance. Initial terminal payload assumption retained separately.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/connected-ui.json; limits: Local human identity/IAM seams and synthetic Alert reads. Two HTTP and two SMTP effects stay loopback; camera-scope denial is being investigated. No external send, queued provider-switch or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/N07-evidence-after-native-2026-10-03T01-20-18.093Z-aff7d6c5-5d27-488f-9a3c-6388eac4b085.json; limits: Capped local HTTP/multipart/SMTP protocol inputs and declared identities; actual adapter/outbox/Mongo/customer views/cold read. Signature validation is not arbitrary image decoding. Explicit supported processDueJobs pumping proves evidence behavior, not autonomous cadence. No external send or deployment.

## N08 — Pass

**Required journey:** Recipient configuration changes, provider switch, queued old-adapter job, worker crash

**Required result:** Snapshot/routing policy explicit; old job still processable; retry does not fan out to unintended recipients.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [provider-switch-after-connected-2026-10-02T18-42-41.883Z-aa4e36cb-26eb-4755-9bd4-c3c0b31e9070.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/notifications-ui/provider-switch-after-connected-2026-10-02T18-42-41.883Z-aa4e36cb-26eb-4755-9bd4-c3c0b31e9070.json)
- [provider-worker-crash-native-2026-10-02T18-59-23.786Z-2159b99f-6662-42ac-bc1d-d46f3a11463d.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/notifications-ui/provider-worker-crash-native-2026-10-02T18-59-23.786Z-2159b99f-6662-42ac-bc1d-d46f3a11463d.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/baseline-truth-connected-ui.json; limits: Loopback HTTP/SMTP only, controlled human identity/IAM and synthetic Alert read fixtures. No external messages, camera-scoped authority, queued provider switch or complete family acceptance. Initial terminal payload assumption retained separately.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/connected-ui.json; limits: Local human identity/IAM seams and synthetic Alert reads. Two HTTP and two SMTP effects stay loopback; camera-scope denial is being investigated. No external send, queued provider-switch or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/recovery-real-mongo.json; limits: Single capped loopback receiver; abandoned native owner claim before provider invocation plus explicit lease clock, not physical process kill. No real vendor/configuration or complete N08/browser acceptance. Initial test database-name length error retained.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/provider-switch-connected-2026-10-02T18-27-08.247Z-35fbb888-ef2e-4171-be44-edb68dee0bb3.json; limits: Eighteen capped loopback provider submissions, no external messages. Native AlertEvent input and external provider transport are controlled fixtures; actual NotificationService adapters/outbox/Mongo jobs and attempts are real. Initial missing native poller lifecycle and aborting replay fixture failures retained. Minimal Alerts-only constructor/channel guard and equivalent-recipient storage identity repair is underway; no family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/provider-switch-after-connected-2026-10-02T18-42-41.883Z-aa4e36cb-26eb-4755-9bd4-c3c0b31e9070.json; limits: Synthetic AlertEvent/external vendor HTTP inputs; actual routing.setSettings, owner constructors, native adapters/outbox/Mongo persistence and cold reads. Explicit future-time abandoned lease is declared; real child-process/real-time crash extension runs separately. Twenty-four capped loopback submissions, no external sends. Original28/40 failure and disabled-oracle classification preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/provider-worker-crash-native-2026-10-02T18-59-23.786Z-2159b99f-6662-42ac-bc1d-d46f3a11463d.json; limits: Synthetic queued source/provider config, no external sends or simulated successful delivery. First38second test deadline missed the native idle cadence; next fixture expected retained private payload contrary to actual terminal policy. Both failures and exact before drivers retained; final run keeps real time/default lease/native autonomous worker and correct privacy oracle. Completes N08 crash boundary alongside native56 provider/settings/legacy/concurrency checks.

## N09 — Not run

**Required journey:** Controlled actual email and WhatsApp to designated authorized recipients

**Required result:** Provider reference + authenticated callback where supported + recipient receipt evidence; delivery UI correct. No authorization means Blocked, not simulated Pass.

**Recorded proof:** None

**Recorded qualification/limits:** Exact concrete email/WhatsApp messages and isolated preparation/delivery workflow approved by human. No real send/provider receipt/recipient confirmation yet. Delivery held until deployed uncertainty guard and mandatory security/custody/runtime gates qualify; sandbox or component results do not accept N09.

Partial evidence remains partial:

- explicit-human-scope-approval-only

## W01 — Pass

**Required journey:** Create enabled profile with owned image → save/reopen → worker sync

**Required result:** Profile ID/version/image ownership persist; correct tenant/site scope, exact worker applied version.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local enabled profile create/save/fetch/application family passed through actual native owners and authenticated registered-client HTTPS with controlled external applying worker and one independent cold.

Evidence references:

- [W01-enabled-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/W01-enabled-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/staging-forensics.json; limits: Worker configuration application and exact applied version remain unproved.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/first-connected-decisions-browser.json; limits: Controlled human identity/IAM and disabled media storage. Ten LPR browser decision groups still fail and are under investigation. No machine HTTP/worker/inference, qualifying incident creation, external effects or full-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/connected-ui.json; limits: Controlled human identity/IAM/legal leaves, synthetic records and disabled media storage. No worker restart/effect claim, machine HTTP, exact worker-applied version, inference/qualifying incident creation or complete-family acceptance. Disabled camera/navigation-only permissions/legal leaf/nested note fixture failures are preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/withdrawal-machine-reconnect-2026-10-02T20-43-42.165Z-e070b0ba-e6d6-4de1-b735-6abbcc84b921.json; limits: Initial machine inputs and capped webhook transport faults declared. Received/delivered checkpoint is not worker Applied. Real matching-engine Applied/version/refusal route/index runtime absent in examined repository and installed mocks; W01/W04 complete acceptance remains open.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/W01-enabled-final-independent-verification.json; limits: External applying worker and image-storage leaves controlled. Seven optional Mongo-null versus Redis-absent fields qualified only in transport comparison copies; full applied snapshot unchanged. No recognition accuracy, physical-site enforcement, MQTT or Hub APPLIED endpoint claim.

## W02 — Pass

**Required journey:** Positive, no-match, below-threshold and indeterminate controlled results

**Required result:** Only qualifying authorized match produces expected incident/effect; person/camera/time/evidence/type preserved.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local controlled match and duplicate/old-version families passed through actual native owners and durable effects with independent cold proof; controlled inference and muted delivery limits explicit.

Evidence references:

- [W02-W03-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/W02-W03-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/first-connected-decisions-browser.json; limits: Controlled human identity/IAM and disabled media storage. Ten LPR browser decision groups still fail and are under investigation. No machine HTTP/worker/inference, qualifying incident creation, external effects or full-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/connected-ui.json; limits: Controlled human identity/IAM/legal leaves, synthetic records and disabled media storage. No worker restart/effect claim, machine HTTP, exact worker-applied version, inference/qualifying incident creation or complete-family acceptance. Disabled camera/navigation-only permissions/legal leaf/nested note fixture failures are preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/W02-W03-final-independent-verification.json; limits: Controlled matcher/image leaves and synthetic score input; profile muted/empty recipients means expected durable delivery jobs/receipts0, not real delivery proof. Failed positive-prefix suffix and taxonomy bootstrap evidence immutable;20 updatedAt-only oplog rows and exact five CR removals separately qualified. No recognition accuracy, fresh public ingest mTLS, deployed worker or external-send claim.

## W03 — Pass

**Required journey:** Duplicate match and delayed old-version result after profile edit

**Required result:** No duplicate logical incident/delivery; defined version behavior, never use newer identity without provenance.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local controlled match and duplicate/old-version families passed through actual native owners and durable effects with independent cold proof; controlled inference and muted delivery limits explicit.

Evidence references:

- [W02-W03-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/W02-W03-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/first-connected-decisions-browser.json; limits: Controlled human identity/IAM and disabled media storage. Ten LPR browser decision groups still fail and are under investigation. No machine HTTP/worker/inference, qualifying incident creation, external effects or full-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/connected-ui.json; limits: Controlled human identity/IAM/legal leaves, synthetic records and disabled media storage. No worker restart/effect claim, machine HTTP, exact worker-applied version, inference/qualifying incident creation or complete-family acceptance. Disabled camera/navigation-only permissions/legal leaf/nested note fixture failures are preserved.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/W02-W03-final-independent-verification.json; limits: Controlled matcher/image leaves and synthetic score input; profile muted/empty recipients means expected durable delivery jobs/receipts0, not real delivery proof. Failed positive-prefix suffix and taxonomy bootstrap evidence immutable;20 updatedAt-only oplog rows and exact five CR removals separately qualified. No recognition accuracy, fresh public ingest mTLS, deployed worker or external-send claim.

## W04 — Pass

**Required journey:** Edit/disable/delete profile → reconnect worker → attempt old-profile match

**Required result:** Change/withdrawal propagates; no active matching from revoked configuration; historical retention policy explicit.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local profile withdrawal/reconnect/version/history family passes through actual native lifecycle and registered-client HTTPS with controlled external applying worker and one independent cold; historical policy explicit.

Evidence references:

- [W01-W04-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/W01-W04-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/watchlist-withdrawal-source-candidate.json; limits: Source candidate only, not reproduced/confirmed defect or acceptance. Actual Redis51471 refused; native Watchlist mutation/startup requires actual dependency. No mock replacement or speculative source change.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/withdrawal-real-owner-2026-10-02T17-21-09.988Z-ebea352d-6d47-4b90-a5a4-087ce882e55a.json; limits: FreshUUID tenant/database/stream, native authority/read controller and actual Redis; timing wrapper closes only the real owned client after native deletion, no fakeexec or globalservice outage. All12 source/dist pairs fresh after narrowWatchlistbuild. Missing withdrawal is a concrete defect; fresh Alerts refusal is not worker-reconnect acceptance. Minimal retained withdrawal/terminal projection repair is executing after Astra medium contract review; already-admitted Alerts race remains separate.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/withdrawal-after-real-owner-2026-10-02T17-44-38.508Z-15b6e41a-c256-441a-bf22-e3cece061c47.json; limits: Focused74 and nativeWatchlistbuild pass. Terminal status/eventId are retained without person/face payload; existing match-history pruning policy preserved. Genuine external worker-applied checkpoint and already-admitted Alerts finishing race remain unproved, so fullW04 is not accepted. Additional real30second claim-expiry/stale-projector race is executing separately.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/withdrawal-claim-race-real-owner-2026-10-02T17-47-31.643Z-5e0a7f01-f465-4727-a442-515a06618a55.json; limits: No host/process clock replacement or manually seeded completion/lease rows. This verifies persistence/projection claimant fencing, not genuine external worker application or already-admitted Alert completion. FullW04 remains open at those stated boundaries.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/withdrawal-machine-reconnect-2026-10-02T20-43-42.165Z-e070b0ba-e6d6-4de1-b735-6abbcc84b921.json; limits: Initial machine inputs and capped webhook transport faults declared. Received/delivered checkpoint is not worker Applied. Real matching-engine Applied/version/refusal route/index runtime absent in examined repository and installed mocks; W01/W04 complete acceptance remains open.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/W01-W04-final-independent-verification.json; limits: Controlled external applying/matching/image-storage leaves; actual registered native identity/HTTPS/nativeowner persistence real. No recognition accuracy/MQTT/Hub APPLIEDendpoint/physicalsite enforcement/Alerts-history claim. Historical delete policy explicitly purges Watchlist projection, disable retains it. Setup DPAPI faults retained/qualified; samefixture recovered without newtenant/database loop. W01 initial enabled independent cold remains separately pending.

## W05 — Pass

**Required journey:** Invalid image, oversized upload, missing storage object, signed-link expiry, denied site

**Required result:** Validation and owner evidence availability states correct; retry preserves form and scope, no private bytes leaked.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [w05-storage-after-2026-10-02T19-30-54.594Z-056f5ed4-a66c-4535-87c7-fe4abb961f1b.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/w05-storage-after-2026-10-02T19-30-54.594Z-056f5ed4-a66c-4535-87c7-fe4abb961f1b.json)
- [w05-form-connected-2026-10-02T20-24-48.679Z-f9fbb318-ea80-46f8-81c6-695e19b16faa.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/w05-form-connected-2026-10-02T20-24-48.679Z-f9fbb318-ea80-46f8-81c6-695e19b16faa.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/w05-invalid-image-native-2026-10-02T18-35-52.159Z-afd74618-afd4-421e-ae65-09187b7e231f.json; limits: Trusted internal owner ingress; public human/site authorization and configured object storage are separate. No external storage or messages. Minimum shared create/update validation repair follows; receipt remains immutable.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/w05-invalid-image-after-2026-10-02T18-47-36.147Z-9e0743fe-0d8f-489a-a9e6-13b42c82ec80.json; limits: No new size policy or claim for oversized/configured missing-object/expiry/site-denial/browser form variants. Original failure and source snapshots retained. Initial focused invalid placeholder fixtures corrected to real PNG bytes without changing scope assertions; mixed newline artifact corrected semantically unchanged. W05 remains partial.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/w05-request-limit-native-2026-10-02T19-19-23.900Z-79005c33-1db9-4c21-9014-66322b30cd6b.json; limits: Narrow HTTP module follows the exact pinned Gateway main default API_BODY_LIMIT20mb parser registration; full bootstrap remains canonical Docker gate. Controlled human identity and no permission/site proof; no invented per-image size policy, configured storage/object/expiry/browser form acceptance or external messages. W05 remains partial.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/w05-storage-before-2026-10-02T19-26-13.107Z-9b9676bc-68ed-426d-bae8-81e8902ebd4d.json; limits: Synthetic initial stored references/external object API inputs, memory-only ephemeral RSA credentials. No actual GCS/vendor authorization, human/site/browser acceptance or external sends. Original receipt retained; no product successful responses mocked.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/w05-storage-after-2026-10-02T19-30-54.594Z-056f5ed4-a66c-4535-87c7-fe4abb961f1b.json; limits: Capped loopback metadata/media API fault inputs and synthetic initial references; actual installed SDK metadata I/O/signing, native service/owner persistence are real. No GCS authorization, human/site/browser form or completeW05 acceptance. Initial focused invocation included nonexistent upload-security.spec.ts, while two actual suitespassed21; corrected explicit existing two-suites rerunpasses. Mixed CRLF normalized semantically unchanged; failed shell preparation retained in tooloutput, corrected standalone driver preparer. No external messages.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/w05-form-connected-2026-10-02T20-24-48.679Z-f9fbb318-ea80-46f8-81c6-695e19b16faa.json; limits: HumanJWE/bearer association leaf and initial nativeinventory/roles/bindings controlled, actualnative IAMresolvesgrants. Profiles/photos aretenant-wide; selectedsitecontext and alert-routing scope are notphotoownership. Storageunconfigured here; installedSDKmissingobject/expiry rootseparate receipts composefullsavedfamily. EarlierNext10MiB truncated-body400 actualfailure preserved, asaremissingAgentlastSeen andaria-hiddenlocator fixturefailures. Exact20focusedfixture missedmandatorysessionHandle; onlytestfixture corrected, body/authoraclesunchanged. No vendorGCS/Keycloak/mTLS/inference/staging/deployment/external sends.

## W06 — Pass

**Required journey:** Match detail → Alert → recording → Analytics → report; viewer/second tenant repeat

**Required result:** Same owned records and checked aggregates, denied links/APIs rejected; profile totals distinct from period matches.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete W06 local cross-feature read/denial sequence passed actual native authentication, owners, browser playback and independent cold validation; manual seek and environment limits retained.

Evidence references:

- [W06-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/W06-final-independent-verification.json)

Partial evidence remains partial:

- Genuine three-human main chain; exact explicit-site authorization failure; artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/W06-continuation-2026-10-05T07-25-39.341Z.json; limits: Full W06 fails; independent cold not run. Actual foreign body not captured; native reconstruction empty does not satisfy explicit-scope denial. Cap19 exhausted. All41 native resources and actual PTY/monitor closed1/noabort. No staging/message claim.
- Native hierarchy repair and focused integration, no authenticated rerun; artifact: artifacts/workflow-recovery-20261001/execution/lpr-watchlist/W06-hierarchy-root-verification-20261005.json; limits: Genuine main/independent cold pending. Login cap19 exhausted. This proof does not establish full W06 or human authentication.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/W06-final-independent-verification.json; limits: Local connected native owners and genuine human sessions. Explicit manual five-second seek, not automatic Alert seek or native-device proof. Native Legal metadata effects retain exact source qualification. No staging rollout, inference accuracy or real messages; prior failed runs preserved.

## V01 — Pass

**Required journey:** Upload real owned clip through recording owner → index → find exact camera/time

**Required result:** Stored object and owner metadata real; lifecycle processing/ready clear; no assumed readiness from URL assignment.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete supported synchronous upload/index/playback sequence passed at the retained staging revision; no asynchronous Processing/Ready enum is claimed.

Evidence references:

- [V01-final-retained-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/V01-final-retained-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/staging-machine-recording.json; limits: Complete index-list and metadata lifecycle assertions remain separate; local site DTO correction is not deployed.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/V01-final-retained-verification.json; limits: Supported synchronous contract has no Processing/Ready enum; V06 separate400/416 failure preserved; no raw Mongo/current-local deployment claim.

## V02 — Not run

**Required journey:** Play from Recordings, Dashboard detail, Alerts, LPR and Face Search

**Required result:** Same asset/camera/time; decoded frames, ready state and advancing position; event offset within configured tolerance.

**Recorded proof:** Partial evidence recorded; see each artifact for its actual proof layer and limitations.

**Recorded qualification/limits:** Complete family acceptance pending; 2 narrower evidence records exist. Not run refers to the full family, not absence of work.

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/staging-machine-recording.json; limits: All five product entry points and event-offset tolerance remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/staging-recording-browser.json; limits: No full cross-entrypoint/device/expiry/second-tenant or overlap-gap family acceptance.

## V03 — Pass

**Required journey:** Clip outside current list page; list empty but exact linked ID exists → Back

**Required result:** Deep link resolves exact owner ID without changing camera/time filters or substituting first result.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [v03-native-2026-10-02T20-31-19.275Z-9e9b501b-1f24-4b20-b2bd-80339cbe6839.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/recordings/v03-native-2026-10-02T20-31-19.275Z-9e9b501b-1f24-4b20-b2bd-80339cbe6839.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/staging-recording-browser.json; limits: No full cross-entrypoint/device/expiry/second-tenant or overlap-gap family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/recordings/v03-native-2026-10-02T20-31-19.275Z-9e9b501b-1f24-4b20-b2bd-80339cbe6839.json; limits: SyntheticownedinitialTopology/recordingingest inputs, JWEhuman/controlledIAM leaves declared. NativeStorage disabled; drawerexactvideosrc isidentityonly, no decodedplayback/V01/V02/V04/signingclaim. FrozenLunabrowser384cd... retained, newadaptedbrowser429aa... onlynativewiring/currentoracles. InitialabsoluteJWTimportresolution and sandboxChromiumEPERM failuresretained; correctedinstalledexport/authorizedsame-commandlaunch passeswithoutproductpatch.

## V04 — Pass

**Required journey:** Index partial/pending; missing/corrupt object; decoder/network failure → retry

**Required result:** Honest processing/unavailable state; no endless spinner or false Available; error retry opens same intended asset.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [v04-native-2026-10-02T21-49-11.572Z-f3c724fa-fb28-4201-8ebb-0e55214d2778.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/recordings/v04-native-2026-10-02T21-49-11.572Z-f3c724fa-fb28-4201-8ebb-0e55214d2778.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/recordings/v04-native-2026-10-02T21-49-11.572Z-f3c724fa-fb28-4201-8ebb-0e55214d2778.json; limits: Synthetic owned initial inventory/IAM and real Google SDK capped local storage transport declared; no GCS vendor or physical camera/staging claim. Prior failures and passive CDP disproving same-src remount/resource-release as sufficient retained. No external sends/deployment. Decoder recovery uses original owned MP4 bytes, not a fulfilled browser product response.

## V05 — Not run

**Required journey:** Signed access expires before open and mid-play → owner refresh; revoked permission

**Required result:** Expiry can refresh via media owner; denial cannot bypass through cached/new URL; no raw storage path in UI/log/export.

**Recorded proof:** None

**Recorded qualification/limits:** No execution evidence recorded in this ledger; prior source or mocked checks are not promoted.

## V06 — Pass

**Required journey:** Range/seek near beginning/end/bucket boundary; overlapping/gapped segments

**Required result:** Correct HTTP/media behavior and selected offset; O2 coverage uses union duration and separate availability.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [V06-product-native-2026-10-03T02-48-30.021Z-81e6a1eb-0ed5-4670-9478-ac2b0f07e5ae.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/recordings/V06-product-native-2026-10-03T02-48-30.021Z-81e6a1eb-0ed5-4670-9478-ac2b0f07e5ae.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/staging-machine-recording.json; limits: Beginning/end/bucket boundaries, overlap/gaps and exact range assertions remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/staging-recording-browser.json; limits: No full cross-entrypoint/device/expiry/second-tenant or overlap-gap family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/recordings/V06-product-native-2026-10-03T02-48-30.021Z-81e6a1eb-0ed5-4670-9478-ac2b0f07e5ae.json; limits: Actual product manual segment selection and native local seek within one decoded-frame tolerance; no automatic global clip switch, physical camera accuracy, staging deployment, native OIDC or full-stack claim. Before fixture grants and GCS protocol leaf remain declared. Unrelated thumbnail probes retained without V09 acceptance.

## V07 — Pass

**Required journey:** Wrong tenant/site/camera/object ID, copied link in another session, logged-out user

**Required result:** Backend enforces scope for metadata and byte requests; no cache/key collision leakage.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete local metadata/byte/scope/cache family passes with60browser+9ObjectId requests and independent cold. Historical unmarked rows hidden without rewrite. Fifteen positives qualified to exact prior denial-message revision.

Evidence references:

- [V07-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/V07-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/staging-recording-browser.json; limits: No full cross-entrypoint/device/expiry/second-tenant or overlap-gap family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/recordings/V07-root-retained-media-2026-10-03T10-49-14.581Z-58b86f70-c4be-47e7-bf6d-48e97d60207a.json; limits: Actual local authorization failure; no complete V07 closure. Seeded human identity and local object protocol leaf are explicit; native IAM/Topology/Gateway/Recordings execution is real. Astra reviewed five-file identity preservation/provenance repair is in progress. No deployment or migration.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/V07-final-independent-verification.json; limits: Seeded human/private SDK leaf, no staging/OIDC. Original failed attempts retained;15 positives qualified by exact generic-denial delta and45new requests final source. Historical unmarked recordings/exports hidden, partial summaries, no migration or V08.

## V08 — Not run

**Required journey:** Phone browser and affected native player background/foreground, orientation, slow network

**Required result:** Real playback/resume and accessible controls; report device/browser evidence separately.

**Recorded proof:** None

**Recorded qualification/limits:** No execution evidence recorded in this ledger; prior source or mocked checks are not promoted.

## F01 — Pass

**Required journey:** Submit valid owned image/search interval/site → owner creates job → controlled worker claims

**Required result:** Real owner authorization/assignment; durable job and correlation; enabled flag alone insufficient.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [f01-f02-current-native-2026-10-02T19-37-06.089Z-f3ba7d87-a384-47c3-8808-2d08a8f8a53d.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/owners/f01-f02-current-native-2026-10-02T19-37-06.089Z-f3ba7d87-a384-47c3-8808-2d08a8f8a53d.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/staging-forensics.json; limits: Local routing repair has real-owner evidence; PostgreSQL persistence and controlled worker completion remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-real-routing.json; limits: Storage signing was a controlled adapter; this proves the prerequisite routing chain, not final search/worker acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-real-pg-journey.json; limits: Controlled signer/edge and synthetic inference; no browser/deployed acceptance, user cancel/retry or historical committed interval proof from this run.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-cancel-retry-web-browser-after-refresh-fix.log; limits: Controlled UI responses, separate from actual PostgreSQL/TLS owner checks. Browser-to-real-owner cancellation/retry and staging remain unproven.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-retry-interval-real-pg.json; limits: Synthetic inference and edge/signer fixture seams; complete UI, all opposite concurrent schedules and staging remain unproven.
- artifact: artifacts/workflow-recovery-20261001/execution/face-connected-ui/pg-recovery-native-journey-20261002/pg-recovery-native-journey-escalated.json; limits: Synthetic inference results, storage signing and edge mTLS-to-JWT fixture adapters; no recognition accuracy, actual Gateway machine bootstrap or cancel/user retry route acceptance. Loopback native RPC plaintext; actual worker/media/callback TLS verified. Initial sandbox Python spawnEPERM receipt retained; same flow passed with native execution. Retained isolated UUID databases, no staging mutation or notifications.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/f01-f02-current-native-2026-10-02T19-37-06.089Z-f3ba7d87-a384-47c3-8808-2d08a8f8a53d.json; limits: Supported processor mode uses genuine native dispatch leases; external AIInboxclaim is a separate mode. Synthetic inference/initialownedprofile+clip inputs and storage-signer/mTLSedge leaves declared, actual downloaded media bytes/native authority/persistence real. No recognition accuracy, deployedingress or externalmessageclaim. ExplicitmatrixF01/F02/F04sequences locally accepted; intermediateIDcapture added ratherthanacceptingcount-onlyproof.

## F02 — Pass

**Required journey:** Partial results → more partial → final; empty final; worker error

**Required result:** State/progress and evidence accurate; no duplicate rows or disappearance of prior valid results without reason.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [f01-f02-current-native-2026-10-02T19-37-06.089Z-f3ba7d87-a384-47c3-8808-2d08a8f8a53d.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/owners/f01-f02-current-native-2026-10-02T19-37-06.089Z-f3ba7d87-a384-47c3-8808-2d08a8f8a53d.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-real-pg-journey.json; limits: Controlled signer/edge and synthetic inference; no browser/deployed acceptance, user cancel/retry or historical committed interval proof from this run.
- artifact: artifacts/workflow-recovery-20261001/execution/face-connected-ui/pg-recovery-native-journey-20261002/pg-recovery-native-journey-escalated.json; limits: Synthetic inference results, storage signing and edge mTLS-to-JWT fixture adapters; no recognition accuracy, actual Gateway machine bootstrap or cancel/user retry route acceptance. Loopback native RPC plaintext; actual worker/media/callback TLS verified. Initial sandbox Python spawnEPERM receipt retained; same flow passed with native execution. Retained isolated UUID databases, no staging mutation or notifications.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/f01-f02-current-native-2026-10-02T19-37-06.089Z-f3ba7d87-a384-47c3-8808-2d08a8f8a53d.json; limits: Supported processor mode uses genuine native dispatch leases; external AIInboxclaim is a separate mode. Synthetic inference/initialownedprofile+clip inputs and storage-signer/mTLSedge leaves declared, actual downloaded media bytes/native authority/persistence real. No recognition accuracy, deployedingress or externalmessageclaim. ExplicitmatrixF01/F02/F04sequences locally accepted; intermediateIDcapture added ratherthanacceptingcount-onlyproof.

## F03 — Pass

**Required journey:** Cancel before claim, while processing, race with final; late result after cancel

**Required result:** Defined terminal state wins; no resurrected cancelled job or unauthorized storage/application.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [f03-current-native-2026-10-02T18-26-52.983Z-f3adee07-cfb0-4a0e-9ecd-16cf9f391d57.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/owners/f03-current-native-2026-10-02T18-26-52.983Z-f3adee07-cfb0-4a0e-9ecd-16cf9f391d57.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-cancel-focused.log; limits: Focused dependencies include substitutions. Actual PostgreSQL cancellation races, Gateway/browser and staging remain pending.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-cancel-real-pg.json; limits: Controlled TLS worker/edge and AI assignment-store fixture; no physical worker abort, complete concurrent schedules, Gateway/browser or staging cancellation acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-retry-interval-real-pg.json; limits: Synthetic inference and edge/signer fixture seams; complete UI, all opposite concurrent schedules and staging remain unproven.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-cancel-retry-web-browser-after-refresh-fix.log; limits: Controlled UI responses, separate from actual PostgreSQL/TLS owner checks. Browser-to-real-owner cancellation/retry and staging remain unproven.
- artifact: artifacts/workflow-recovery-20261001/execution/face-connected-ui/forensics-connected-ui.json; limits: Native local E2E human identity/Gateway IAM leaves and storage/worker/edge fixture seams. No staging/native/inference proof; initial missing provider and task-row-order fixture failures retained.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/f03-current-native-2026-10-02T18-26-52.983Z-f3adee07-cfb0-4a0e-9ecd-16cf9f391d57.json; limits: Synthetic external inference, storage signer and mTLS-to-JWT edge fixtures; actual native owner IAM/Topology authority and PG transaction persistence. Human local E2E/Gateway IAM leaves controlled. No physical processor abort or recognition accuracy claim. F03 complete stated local sequence accepted; F04 other restart/duplicate variants retain their separate evidence and remain open. Retained isolated databases and original prior receipts unchanged.

## F04 — Pass

**Required journey:** Retry failed job; double submit; duplicate/out-of-order result; worker restart

**Required result:** Stable attempt/job identity policy, no duplicate effects; resumable claim/result contract proven.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [f04-current-predecessor-order-after-2026-10-02T19-18-36.271Z-d38d94a3-ea66-483e-a791-640c9d9330c0.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/owners/f04-current-predecessor-order-after-2026-10-02T19-18-36.271Z-d38d94a3-ea66-483e-a791-640c9d9330c0.json)
- [f01-f02-current-native-2026-10-02T19-37-06.089Z-f3ba7d87-a384-47c3-8808-2d08a8f8a53d.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/owners/f01-f02-current-native-2026-10-02T19-37-06.089Z-f3ba7d87-a384-47c3-8808-2d08a8f8a53d.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-expired-claim-real-pg.json; limits: Narrow lease recovery; external delivery remains at least once. Whole Face Search workflow and deployment remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-real-pg-journey.json; limits: Controlled signer/edge and synthetic inference; no browser/deployed acceptance, user cancel/retry or historical committed interval proof from this run.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-retry-interval-real-pg.json; limits: Synthetic inference and edge/signer fixture seams; complete UI, all opposite concurrent schedules and staging remain unproven.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-cancel-retry-web-browser-after-refresh-fix.log; limits: Controlled UI responses, separate from actual PostgreSQL/TLS owner checks. Browser-to-real-owner cancellation/retry and staging remain unproven.
- artifact: artifacts/workflow-recovery-20261001/execution/face-connected-ui/forensics-connected-ui.json; limits: Native local E2E human identity/Gateway IAM leaves and storage/worker/edge fixture seams. No staging/native/inference proof; initial missing provider and task-row-order fixture failures retained.
- artifact: artifacts/workflow-recovery-20261001/execution/face-connected-ui/pg-recovery-native-journey-20261002/pg-recovery-native-journey-escalated.json; limits: Synthetic inference results, storage signing and edge mTLS-to-JWT fixture adapters; no recognition accuracy, actual Gateway machine bootstrap or cancel/user retry route acceptance. Loopback native RPC plaintext; actual worker/media/callback TLS verified. Initial sandbox Python spawnEPERM receipt retained; same flow passed with native execution. Retained isolated UUID databases, no staging mutation or notifications.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/f03-current-native-2026-10-02T18-26-52.983Z-f3adee07-cfb0-4a0e-9ecd-16cf9f391d57.json; limits: Synthetic external inference, storage signer and mTLS-to-JWT edge fixtures; actual native owner IAM/Topology authority and PG transaction persistence. Human local E2E/Gateway IAM leaves controlled. No physical processor abort or recognition accuracy claim. F03 complete stated local sequence accepted; F04 other restart/duplicate variants retain their separate evidence and remain open. Retained isolated databases and original prior receipts unchanged.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/f04-current-predecessor-order-2026-10-02T19-15-12.398Z-3ddd11d4-01cd-413c-b9aa-69a57968aeed.json; limits: Read-only session-local planner settings, no durable mutation or semantic oracle relaxation. Prior failed full native receipt and exact dirty beforebytes retained.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/f04-current-predecessor-order-after-2026-10-02T19-18-36.271Z-d38d94a3-ea66-483e-a791-640c9d9330c0.json; limits: Initial after preflight incorrectly hashed Buffer as JSON, failed before anyDB read; corrected new diagnostic retains originalfailure. No broad ordering/schema changes.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/f04-current-order-after-native-2026-10-02T19-23-38.353Z-bf282529-a613-419e-858b-0e49d48aae61.json; limits: Controlled synthetic external worker/inference/storage signer/mTLS edge leaves retained. Initial after fixture used positionaltasks[0] forperson-a; stable neworder exposed incorrectfixturecorrelation, preservedfailure and originalhelpers. NEWafter driver/clonedcancelhelper selects actualpersonId with all status/count/identity/whole predecessor oracles intact. Later WatchlistStorage signing fix changes one transitive imported pair afterrun; current F01/F02 extension will explicitly reproof currentloaded snapshot. No staging mutation/sends.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/f01-f02-current-native-2026-10-02T19-37-06.089Z-f3ba7d87-a384-47c3-8808-2d08a8f8a53d.json; limits: Supported processor mode uses genuine native dispatch leases; external AIInboxclaim is a separate mode. Synthetic inference/initialownedprofile+clip inputs and storage-signer/mTLSedge leaves declared, actual downloaded media bytes/native authority/persistence real. No recognition accuracy, deployedingress or externalmessageclaim. ExplicitmatrixF01/F02/F04sequences locally accepted; intermediateIDcapture added ratherthanacceptingcount-onlyproof.

## F05 — Pass

**Required journey:** Wrong tenant/site/service client; expired result URL; job permission revoked mid-run

**Required result:** Owner verifies both job and evidence scope; readable denied/expired states, no media leak.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [F05-private-evidence-c1a525f5-5a41-4446-b67b-243a3878437d.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/owners/F05-private-evidence-c1a525f5-5a41-4446-b67b-243a3878437d.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-real-pg-journey.json; limits: Controlled signer/edge and synthetic inference; no browser/deployed acceptance, user cancel/retry or historical committed interval proof from this run.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-callback-correlation-real-pg.json; limits: Declared-field correlation only; expired result URL and recording interval authority remain separate cases.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-retry-interval-real-pg.json; limits: Synthetic inference and edge/signer fixture seams; complete UI, all opposite concurrent schedules and staging remain unproven.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-cancel-retry-web-browser-after-refresh-fix.log; limits: Controlled UI responses, separate from actual PostgreSQL/TLS owner checks. Browser-to-real-owner cancellation/retry and staging remain unproven.
- artifact: artifacts/workflow-recovery-20261001/execution/face-connected-ui/pg-recovery-expired-claim.json; limits: Small native persistence/outbox proof, controlled expired-lease clock rather than OS kill. No NestHTTP/mTLS/callback/inference or fullF05 acceptance; separate full native TLS journey is executing. Containers remain running, credentials not printed or written.
- artifact: artifacts/workflow-recovery-20261001/execution/face-connected-ui/pg-recovery-native-journey-20261002/pg-recovery-native-journey-escalated.json; limits: Synthetic inference results, storage signing and edge mTLS-to-JWT fixture adapters; no recognition accuracy, actual Gateway machine bootstrap or cancel/user retry route acceptance. Loopback native RPC plaintext; actual worker/media/callback TLS verified. Initial sandbox Python spawnEPERM receipt retained; same flow passed with native execution. Retained isolated UUID databases, no staging mutation or notifications.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/F05-private-evidence-e924d925-9f6f-4eb5-9a29-f8ffecff5892.json; limits: Synthetic local human session and controlled physical GCS leaf/native callback worker; no OIDC, inference accuracy, staging deployment or browser acceptance from this native receipt.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/F05-private-evidence-c1a525f5-5a41-4446-b67b-243a3878437d.json; limits: Complete literal F05 local native job/evidence scope, actual private SDK/media faults and compiled browser denial/unavailable/recovery/cold-reload workflow. Expired backend signed location is private provenance resolved by current authorized SDK read; no signed URL fallback/leak. Initial local human identity/provisioning inputs and controlled physical GCS/worker inference leaves declared. Separate F06 result person-name issue remains open; exact clip/Alert/report handoff not claimed. Original failure receipts preserved; later F06 source change qualifies against exact before custody. No staging deployment, OIDC/full stack/physical inference or real messages.

## F06 — Pass

**Required journey:** Search result → exact frame/recording → Alert/context → report outcome

**Required result:** Correct owned clip/offset, result/job lineage, aggregate outcomes and return navigation. No claim of recognition accuracy from synthetic worker results.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [F06-offset-browser-native-2026-10-03T07-28-50.795Z-26636a77-3030-4a97-b88f-d22ae5737205.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/owners/F06-offset-browser-native-2026-10-03T07-28-50.795Z-26636a77-3030-4a97-b88f-d22ae5737205.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/F06-callback-context-native-after-2026-10-03T04-49-06.703Z-12c93b3f-3c95-4c01-93e1-53972984028d.json; limits: Synthetic worker results and declared initial owned sources; does not certify recognition accuracy. Full owned clip/offset, Alert context, report outcome and return navigation remain pending. Later D13 Topology changes are separate qualified source revisions; original receipts unchanged.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/F06-native-report-context-2026-10-03T05-46-16.108Z-b4aec295-22c2-4bce-96eb-ffd058d997cb.json; limits: Intermediate context-to-Reports proof only. Exact decoded clip/offset, browser Alert context/return and final report artifact workflow remain pending; no recognition accuracy, deployed revision or real send claim.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/F06-joined-browser-native-2026-10-03T07-01-12.587Z-6aa9a8b8-19ea-4f90-8f45-3728d53dfd6f.json; limits: F06 remains open. Manual seek is not offset handoff acceptance. Subsequent manual-control interaction failure is fixture-only and does not erase the independently measured landing failure; no recognition accuracy or external storage claim.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/F06-offset-browser-native-2026-10-03T07-28-50.795Z-26636a77-3030-4a97-b88f-d22ae5737205.json; limits: Synthetic external inference and explicit same-camera/time Alert context, not automatic association or recognition accuracy. Native Reports generation/rendered aggregate/PDF verified without claiming public Reports-generation UI. Incidental history permission failure is not presented as successful history access. No staging/external messages.

## A01 — Pass

**Required journey:** Replay O1 → Alerts/Analytics/Dashboard at identical filters → compare members

**Required result:** Incidents/detections/new/continuing measured separately; selected detection-event interval and scope identical.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [O1-fixed-period-connected-2026-10-02T22-12-33.757Z-e833c29e-6f69-4eaa-825c-74a053cb361e.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/analytics/O1-fixed-period-connected-2026-10-02T22-12-33.757Z-e833c29e-6f69-4eaa-825c-74a053cb361e.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected.json; limits: Partial first-run proof; no family pass. Harness assumptions require verification before treating failures as product causes. Native/read-only/catch-up and full navigation variants remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected-second.json; limits: Initial broadcast only; disconnect/catch-up, viewer/denied scope and remaining UI variants are unproven. Empty persisted notification policy before each write and no delivery rows retained.
- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-ui-second-readonly.json; limits: Raw-vs-formatted display selector faults corrected in the harness; no product mutation. Full accessibility, native device, 200% zoom, denied/read-only roles and complete family variants remain unproven.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/O1-connected-2026-10-02T20-08-08.010Z-60966daf-6fe4-4b62-8cad-dcfbd9936562.json; limits: Two distinct eligible legacy polygons/rule criteria, not V2 sharedgeometry or silenttimeout. Initial identity/inventory/grant and notification/storage leaves controlled. Native Dashboard link/query contract exercised, actual Dashboard browser/readmodel consumer stillpending; global-kpis arbitrary-window support notclaimed. No Keycloak/mTLS/physicalinference/providerdelivery/whole-family acceptance. Original setup/oracle fixture failures retained; literal times/counts/memberships unchanged.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/O1-period-boundary-2026-10-02T20-42-19.174Z-66e939fd-bdff-4c59-a027-737d93c24e52.json; limits: Strict legacy supported measurement door with distinct published polygons/active criteria; no V2 silence closure or inferred occupancy proof. Analytics hint explicitly separates aggregate count from selected browse period, so differing28.403second end is retained policy evidence, not automatically a period bug. Minimum grouped statistics repair leased; no A01/DA01 acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/O1-period-boundary-after-2026-10-02T20-59-54.087Z-b4dbbe3d-f9f7-461f-bb25-21ec9df62c0b.json; limits: Original O1 and failed boundary receipts immutable. Actual Dashboard rounded-end three versus later Analytics four persists21.323second endpoint gap; currently no shared literal interval input on those two screens. A01/DA01 remain open pending supported identical filters/interval workflow; no frozen clock/golden timestamp changes.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/O1-fixed-period-connected-2026-10-02T22-12-33.757Z-e833c29e-6f69-4eaa-825c-74a053cb361e.json; limits: Owned synthetic initial frame/identity/grant and capped workflow/notification leaves declared; actual native owner responses/readback not canned. Optional human auth discovery unavailable and exactly11socket-ticket POST attempts actually aborted, zero other business writes; no socket/OIDC/mTLS/physical sensor/provider acceptance. Invalid route-announcer ambiguity and original all-blocked-writes assertion failures retained; exact invalid-text selector and exact aborted-ticket classification fix fixtures only. Unrelated risk/LPR/trend/measurement period controls unchanged; legacy O1 does not waive same-geometry V2 semantics or endpoint exclusivity.

## A02 — Pass

**Required journey:** Known measured people/occupancy/crossings/dwell/restricted/queue/crowd/hot-cold/trends → query each widget

**Required result:** Independent O3 oracle and units; no invented physical density, last measurement freshness shown.

**Recorded proof:** Complete literal local connected sequence with genuine human authentication, real native owners/persistence, independent browser/BSON reads and exact cleanup. Synthetic measurement inputs explicitly retained.

**Recorded qualification/limits:** Literal main11 and independent cold13 passed for both assigned users; native session refresh, foreign denials, independent BSON oracle, exact raw guards and restoration passed. Local connected proof; no physical AI inference or deployment claim.

Evidence references:

- [Analytics-A02-ca3e0df5d-A02-qualified-main-cold-20261006.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/analytics/Analytics-A02-ca3e0df5d-A02-qualified-main-cold-20261006.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/gateway-frame-real-owner.json; limits: Identity middleware and IAM grant lookup are controlled seams; no mTLS or external worker proof from this harness. No family promotion.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/v2-alerts-connected.json; limits: Provider/storage/workflow adapters controlled; no external send, staging UI or inference proof. Detection journals correctly omit lifecycle-only closure.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/analytics-measurement-real-mongo.log; limits: Controlled camera/realtime leaves, test fixture database cleaned by its owner suite. No complete O3 independent metric set, UI or staging acceptance.
- actual retained-human browser access-summary fix verification; full family incomplete; artifact: artifacts/workflow-recovery-20261001/execution/analytics/Analytics-A02-ca3e0df5d-session-resume-actual-2026-10-05T19-19-43.296Z.json; limits: No A02/A03/A07/A09 promotion; complete widget oracle, scope variants and independent cold remain pending. Report not run.

## A03 — Pass

**Required journey:** Camera → floor → site → All-sites; custom Alert Types, geometry/calibration versions, disabled camera

**Required result:** Exact membership/aggregation per metric; no duplicated rollup or omitted valid entry path.

**Recorded proof:** Actual camera/floor/site/All-sites membership and per-metric aggregation, custom native taxonomy, current versions/disabled exclusion, assigned operator/viewer main and independent cold, foreign denial and unchanged retained state.

**Recorded qualification/limits:** Local native owners, genuine observed human sessions and actual browser responses/DOM. Synthetic measurement fixtures; no physical inference or staging deployment claim. Main A07 later failed and is not accepted. IAM permission semantics restored; raw role/permission timestamps changed and are disclosed in parent receipt.

Evidence references:

- [A03-root-qualified-main-cold-20261006.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/analytics/A03-root-qualified-main-cold-20261006.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/analytics/Analytics-A03-A07-site-recovery-taxonomy-19-actual-2026-10-05T23-11-22.685Z.json; limits: A03 family qualification awaits independent state-aware cold. Semantic permission rollback verified; raw role timestamp changes disclosed.

## A04 — Pass

**Required journey:** Owner success returns empty; owner returns partial; owner unavailable; secondary copy non-empty

**Required result:** Empty remains zero/empty; failure/partial explicit; stale secondary counts never silently replace authoritative empty data.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [A04-owner-authority-after-native-2026-10-03T00-59-50.814Z-fd527f43-4ee2-4ed3-9135-9a8198055938.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/analytics/A04-owner-authority-after-native-2026-10-03T00-59-50.814Z-fd527f43-4ee2-4ed3-9135-9a8198055938.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/drawing/gateway-frame-real-owner.json; limits: Identity middleware and IAM grant lookup are controlled seams; no mTLS or external worker proof from this harness. No family promotion.
- artifact: artifacts/workflow-recovery-20261001/execution/owners/analytics-measurement-real-mongo.log; limits: Controlled camera/realtime leaves, test fixture database cleaned by its owner suite. No complete O3 independent metric set, UI or staging acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/A04-owner-authority-after-native-2026-10-03T00-59-50.814Z-fd527f43-4ee2-4ed3-9135-9a8198055938.json; limits: Declared synthetic identities and initial native legacy/severity records; actual owners/persistence/faults/cold read. No live OIDC, historical completeness watermark, browser or deployment claim.

## A05 — Pass

**Required journey:** Late/duplicate/corrected/deleted source event → restart/recompute → compare frozen interval

**Required result:** Supported correction semantics applied once; unsupported correction rejected clearly; no ad hoc manual database rewrite.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal local correction and immutable source-event semantics pass through retained native Gateway scope/correction plus current isolated source ledger tail; unsupported source mutation explicitly rejected, no manual rewrite.

Evidence references:

- [A05-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/A05-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/analytics/occupancy-correction-connected-owner-2026-10-02T16-09-44.478Z-03a33971-7e43-4757-a80d-911f426f4f46.json; limits: Supported durable operator adjustment only, not correction/deletion of source events or populated historical recomputation. Synthetic initial identity/role/binding/camera/frame/worker readiness, actual native IAM outputs and APIs, local audit leaf and named Date clock; no OIDC/mTLS/signed cache/device/browser/physical crash/full A05 claim. Client ignores first response then retries; not literal TCP lost ACK. All199 existing reviewed source/hash/freshness guards unchanged; no correction rows or complete coverage seeded, no external effects or deployment.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/A05-final-independent-verification.json; limits: Direct compiled registered bridge/ledger and synthetic native-format Redis stamps, no Redis delivery/ack claim or invented public period/deletion route. Original shared mutation rejected before execution; safer clone isolated. First invalid_stamps and raw-reference qualification failures preserved.

## A06 — Pass

**Required journey:** Interval endpoints, site timezone midnight, DST if supported, arrival/event disagreement

**Required result:** Contract-defined period boundaries; timezone labels and report values agree; no accidental double count at adjacent windows.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [A06-event-time-reports-2026-10-03T01-43-44.799Z-7d525f86-923d-4da0-99aa-1d9b4dad5d3a.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/analytics/A06-event-time-reports-2026-10-03T01-43-44.799Z-7d525f86-923d-4da0-99aa-1d9b4dad5d3a.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-connected.json; limits: Partial first-run proof; no family pass. Harness assumptions require verification before treating failures as product causes. Native/read-only/catch-up and full navigation variants remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/site-policy-dst-connected-owner-2026-10-02T16-50-22.176Z-745ac270-2c3d-4665-af0a-0491ca819234.json; limits: Synthetic identity/initial native role and site inputs, named process-only fixture clocks, no host clock change. Current-fact reporting windows only; event aggregation, Reports/forecast/scheduler semantics, non-midnight ambiguous boundary and stale policy edits remain open. No staging/device/external effects.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/A06-event-time-reports-2026-10-03T01-43-44.799Z-7d525f86-923d-4da0-99aa-1d9b4dad5d3a.json; limits: ["Native Alerts TCP and native Reports projection/snapshot/HTML renderer, not public report generation or storage/delivery acceptance.","Original2026 boundary baseline is immutable; this separate literal historical2025DST day permits observed real2026arrival disagreement without a fake clock.","Timezone policy write/restart is the separately retained site-policy-DST proof; this fixture supplies explicit supported Reports scope timezone.","No physical sensor, notification delivery, external storage, browser, deployment, or incident lifecycle/duration claim."]

## A07 — Pass

**Required journey:** Stream stops → reload → reconnect; missing source/camera; no events vs unknown source

**Required result:** Last value and data-through retained truthfully; stale/partial/no-data distinct; reset does not manufacture zero.

**Recorded proof:** Retained missing/no-events/unknown-source proof, actual stale stream reload, native held socket retirement/reconnect, truthful reset, new27 then explicit0 and independent operator/viewer cold/foreign403.

**Recorded qualification/limits:** Local native owners, genuine refreshed observed sessions and actual browser responses/DOM; controlled native measurement inputs. Stream/listener stop can leave an accepted socket serving truthful stale facts; actual held socket retired before same-port replacement. Supported internal reset preserves evidence and creates no zero; no human-admin reset claim. Semantic IAM restoration verified; role/mapping raw timestamps differ and are disclosed. No A02/A03 replay, physical inference or deployment claim.

Evidence references:

- [A07-root-qualified-main-cold-20261006.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/analytics/A07-root-qualified-main-cold-20261006.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/analytics/direct-fact-reconnect-real-owner-2026-10-02T14-11-32.334Z-a6f0e0a8-79b2-4acf-b764-3f9d73f236b7.json; limits: Legacy direct named-area reading, synthetic initial camera/association/worker readiness/clock; actual native writes and independently recreated reader/connection. Current stale value intentionally null, last7 retained only in authoritative persistence. No Gateway, browser/socket/cache, physical inference, V2, missing camera removal or complete A07 acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/shared-clock-proof-audit.json; limits: Only the scheduler BSON type fault is currently established by an actual cold raw read and clone diagnostic, and scheduler reproof now passes with local named Date. Earlier numeric counts/event-times/identity/unchanged readbacks remain observations; affected native Date persistence/history/recovery claims need targeted cold inspection or reproof. A source exposure is not proof that every Date field was persisted as a number; no blanket withdrawal or promotion. Owned raw-date inspection prepared next.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/native-date-type-inspection-2026-10-02T15-10-15.110Z-baf1d16f-37ff-42eb-af78-4dd4b16eb324.json; limits: Bounded100 documents per tenant/collection, metadata projection only, no Mongo writes/indexes/cleanup or rerun. Recovery receipt omitted tenant; root uniquely binds the source-declared synthetic fixture-decisions UUID tenant inside its receipt-owned isolated database, fails if ambiguous, then exact tenant predicates. Optional missing fields remain missing. First inspector preflight failure retained: summary uses checks.passed instead of checks.pass; exact schema corrected, original script preserved. No whole-family or new history-query acceptance.

## A08 — Pass

**Required journey:** Empty allowed camera set; other-site guessed filters; cross-tenant cache request/socket

**Required result:** Empty authorization means no data, never unrestricted query; no cached metric leakage.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Native scoped metrics/cache at named retained revisions plus current Analytics socket/cold complete literal local family. Original alias/numeric audit failures retained, no publication replay or whole-current cache claim.

Evidence references:

- [A08-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/A08-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/analytics/operator-fact-scope-real-owner-2026-10-02T14-32-28.398Z-fa45c080-1481-42ef-b6aa-6e5e47c25cc4.json; limits: Controlled human identity/grant resolver, real current Gateway guards/resolver call/owner filters and Mongo; no actual IAM/OIDC/cache/socket/native-device proof. First focused Topology59/60 retained: existing calibration call had a third undefined argument; only exact stale test expectation corrected. Current after HTTP/privacy proof pending; no complete A08 acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/shared-clock-proof-audit.json; limits: Only the scheduler BSON type fault is currently established by an actual cold raw read and clone diagnostic, and scheduler reproof now passes with local named Date. Earlier numeric counts/event-times/identity/unchanged readbacks remain observations; affected native Date persistence/history/recovery claims need targeted cold inspection or reproof. A source exposure is not proof that every Date field was persisted as a number; no blanket withdrawal or promotion. Owned raw-date inspection prepared next.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/operator-fact-scope-real-owner-2026-10-02T15-04-36.775Z-cf19c89a-7e6e-400e-84dd-ef04e4679048.json; limits: Exact original failing baseline and after runner retained; controlled grants corrected to native IAM canonical IDs only, never widened with aliases; golden count7/status/privacy unchanged. Additional date oracle failed optional projection.createdAt assertion: corrected only optional field presence and adds native schema-required event.tsDate Date check, no runtime reproof yet. Minimum binding implementation underway with Sol6.1high; no full A08 acceptance/cache/socket/OIDC.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/IAM-SCOPE-CALLER-CORRECTION.md; limits: Read-only source classification correction, not native IAM runtime acceptance. Earlier count7 failure and receipts remain visible with narrowed provenance; no fictional public bug or alias widening. Native IAM/controller/reference/Mongo evidence is being prepared; same count/privacy and role separation oracles stay binding.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/iam-scope-real-owner-2026-10-02T15-40-35.619Z-0b07c3bf-8f90-4b2b-a665-e184d8634c07.json; limits: Declared synthetic initial native custom role/binding/camera/site inputs in fresh isolated UUID database, no manufactured resolution outputs. Unsigned internal authentication, no OIDC/session/signed cache/mTLS/principal lifecycle/policy mutation proof. Native source and compiled hashes captured, separate tokens stay process memory. Public A08 integration is next; no full-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/operator-fact-scope-real-owner-2026-10-02T15-53-57.522Z-d6091768-2601-48f1-8ce0-c33e94b24eac.json; limits: Synthetic human identity middleware and initial native role/binding/camera/frame/worker inputs; actual native permission/camera responses, no manufactured grant outputs. Local audit leaf, unsigned separate internal tokens, signing/cache disabled; no real OIDC/mTLS/Redis cache/browser/socket/device or full-family acceptance. Exact pre-IAM runner retainedac81d699...; current frozen runner1eb88fc.../helper872f5fc...199 hash/freshness records verified, only two reviewed original pins advanced. Speculative mapping absent; earlier canonical-only diagnostic remains narrowed by full caller correction.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/signed-authorization-fail-closed-2026-10-02T16-32-37.129Z-90721941-f84b-4509-8183-2a47a4cd0566.json; limits: Process-only generated signing secret and internal tokens never retained, snapshot/session/signature bytes omitted from receipt copies; originals passed unchanged to native verifier. Native subscriber actually attempts refusedRedis51471, no fake health setter/revocations or fabricated signatures. Synthetic human identity/native initial roles/camera/frame inputs and local audit leaf. Proves verification and unhealthy-stream fail-closed behavior, not healthy cache hits/revocation eviction/real OIDC/mTLS/socket or full-family acceptance. All199 reviewed guards unchanged, unsigned helper unmodified.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/signed-cache-revocation-2026-10-02T17-24-21.328Z-5fdae93c-f979-4f2f-bcef-ca73029a0f5e.json; limits: Concrete native invalidation defect; no private-facts leak claimed. Outbox stream publication is real, unserved Signaling delivery remains pending/retry, no forged acknowledgment. Source unchanged during reproduction. Minimal existing-contract IAM repair across role/binding/catalog mutation siblings is executing; conservative live/AI reconnect on general reduction is disclosed.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/signed-cache-revocation-after-2026-10-02T17-50-53.073Z-2ca209e4-170c-4bfd-9542-40f4beb25734.json; limits: Focused89/nativeIAMbuild pass across five mutation siblings. Shared native Redis stream constant unchanged, unique tenant/event/signing identity and dedicatedDB isolate fixtures. Initial retained-old-job/globalDB and connection-assertion failures preserved with original runner. Actual Signaling unserved: both outbox dispatches retain retry/fetch_failed while stream publication/consumption is proved; no sessionclosure/fakeACK/fullP02 claim. Wider native mutation siblings executing separately.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/iam-permission-mutations-connected-2026-10-02T18-01-18.774Z-6d93086a-e8b6-483c-a61b-cc1fbd4eba8e.json; limits: Dedicated UUID IAM authority/outbox; configured signed transport/sharednativeRedisstream unchanged. Syntheticinitialidentity/role/binding/site inputs and actual controlledIO fault. Actual Signaling unserved remains retry and sessiondrain unproved; no forgedACK/no fullP02/A08 cache/socket authorization claim. Earlier deletion21 stream-loss/IAMoutage proof remains separate and immutable.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/A08-final-independent-verification.json; limits: Original socket/cold EXIT1 retained for expected-alias and BSON numeric audit assumptions. Current198pairs,194historical; four late current-only. Scope/cache qualification retains named earlier local revisions, no current cache replay/OIDC/inference/signaling claim.

## A09 — Pass

**Required journey:** LPR visits/policies/decisions, Watchlist matches, forensics outcomes and delivery aggregates

**Required result:** Metric owner and period semantics documented; figures match their original screens and report facts.

**Recorded proof:** Actual original-screen membership, 29 native metric and 14 rendered caveat comparisons against one frozen canonical report; operator/viewer/foreign main plus independent cold, explicit period/current-inventory distinctions. Physical cleanup and all 58 collections reconciled separately after disclosed obsolete fresh-auth cleanup oracle.

**Recorded qualification/limits:** Connected isolated local owners and genuine OIDC Web sessions. Original main exit1/resourcesClosed=false retained; executed read-only full reconciliation establishes resource and store closure. No report regeneration, physical inference, native device, staging or real delivery claim.

Evidence references:

- [A09-root-qualified-actual19d-main-cold-20261006.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/analytics/A09-root-qualified-actual19d-main-cold-20261006.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/lpr-facts-admission-2026-10-02T13-00-20.619Z-3f5e3d9b-4840-4478-9f24-2b7972689384.json; limits: Synthetic initial scope/recognition fixture and trusted internal grant envelope, actualdecision controller/nativewrites; no inference/mTLS/PG/Gateway/browser. EmptyactualAlerts journal required, escalationsecondary genuinelyunserved remains pending, otherowners/Analyticsunavailable and summaryInputnull. Current settings additions compiledcontext only, noR13delivery acceptance. Initialmissingfixtureexport failure retained and corrected without weakening. No complete family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/Analytics-A09-retained-actual-2026-10-06T02-14-49.507Z.json; limits: Original PDF oracle falsely rejected a hyphenated line wrap; full UI and independent cold not reached. No family pass.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/Analytics-A09-canonical-linewrap-diagnosis-1791253048137.json; limits: Native original-screen membership, actual current Web tenant-inventory counter and same-report UI/independent cold remain pending.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/Analytics-A09-retained-actual-2026-10-06T02-47-09.290Z.json; limits: Original run failed; main remaining/viewer/independentcold not complete. Original falsecleanup retained, recovery and fullstore reconciliation are separately linked in CURRENT_TASK. No family pass.

## A10 — Pass

**Required journey:** Filters/time period changed quickly with in-flight requests; phone/RTL and keyboard

**Required result:** Late response cannot repaint new scope; all controls usable; drilldown returns to same view.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete local A10 sequence passes through retained real native race observations, minimum genuine keyboard root-cause fix and only missing current browser tail plus one independent cold; exact local revisions and failed helper summaries preserved.

Evidence references:

- [A10-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/A10-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/dashboard-alerts/staging-ui-second-readonly.json; limits: Raw-vs-formatted display selector faults corrected in the harness; no product mutation. Full accessibility, native device, 200% zoom, denied/read-only roles and complete family variants remain unproven.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/A10-final-independent-verification.json; limits: Race retained at PHv4 Web revision, minimum focus/inert correction tested at FGrcIR revision; no claim of replaying race on new build. Original globalFAIL receipts preserved: hidden mounted panel controls exposed genuine keyboard cause; later exact two auth/socket setup POSTs were aborted, no fulfilled product response/business write. No Android/real OIDC/deployment/provider claim.

## R01 — Pass

**Required journey:** Choose tenant/site/period/timezone → preview data + HTML → generate → new source event arrives

**Required result:** Both preview parts and generation share explicit frozen run/facts; later source changes do not silently alter the saved run. New refresh creates a new visible run.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [R01-R03-display-after-2026-10-03T08-54-43.638Z-d66903bd-4d66-4497-987f-c8542c057fdc.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/R01-R03-display-after-2026-10-03T08-54-43.638Z-d66903bd-4d66-4497-987f-c8542c057fdc.json)

Partial evidence remains partial:

- authenticated staging reproduction against deployed pre-repair handlers; artifact: artifacts/workflow-recovery-20261001/execution/reports/staging-existing-scope-observation.json; limits: This records a live failure, not report acceptance or proof of the retry-key cause. No report artifact or email delivery was attempted.
- real owner deadline; artifact: artifacts/workflow-recovery-20261001/execution/reports/alerts-owner-reports-deadline.log; limits: Staging snapshot query fix not deployed; projection persistence recording seam.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/alerts-owner-reports-deadline.log; limits: Other facts/render/signing and deployed report workflow require separate checks; staging mandatory read still failed.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/r3-r4-real-owner.json; limits: Synthetic coverage explicitly fixture-only; product historical authority remains unavailable. Provider/storage seams controlled, no live Web or deployment acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/reports-connected-ui.json; limits: Local identity/IAM fixture seams; no signed artifact, provider, complete accessibility/PDF or staging acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/summary-admission-real-analytics-2026-10-02T11-11-32.936Z-464a76fb-9c0b-44bf-9b4c-88434e1bdef3.json; limits: Unique fixture tenant in native Analytics default database; synthetic camera/worker ACK and loopback model. Actual legacy count_zone path, no V2/native worker/media/Gateway/browser/PDF/recipient or complete family acceptance. Dictionary key order canonicalized only after deep equality; original fixture failures retained.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/R01-R03-display-after-2026-10-03T08-54-43.638Z-d66903bd-4d66-4497-987f-c8542c057fdc.json; limits: Synthetic scoped human input and native owner fixture; Mongo-backed object SDK leaf and local SMTP only. Unserved metric owners remain unavailable. Both PDF extractor texts retained; pypdf kerning is independently resolved by exact pdfplumber original-byte extraction. No cloud storage, staging rollout or external email claim.

## R02 — Pass

**Required journey:** Double generate, response lost, delayed retry, crash after frozen save before artifact

**Required result:** Same logical idempotency key replays fixed scope/run/receipt; moving Date.now window cannot create conflict or duplicate report.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [reports-connected-ui.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/reports-connected-ui.json)
- [frozen-boundary-recovery-2026-10-02T16-59-22.734Z-e94398c0-2ffc-49c8-9fc6-e4ed359f2073.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/frozen-boundary-recovery-2026-10-02T16-59-22.734Z-e94398c0-2ffc-49c8-9fc6-e4ed359f2073.json)
- [concurrent-generation-recovery-2026-10-02T17-09-28.959Z-86481299-0c94-4b5a-9a9e-edaf8df979f2.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/concurrent-generation-recovery-2026-10-02T17-09-28.959Z-86481299-0c94-4b5a-9a9e-edaf8df979f2.json)

Partial evidence remains partial:

- authenticated staging delayed-retry reproduction against deployed pre-repair handlers; artifact: artifacts/workflow-recovery-20261001/execution/reports/staging-existing-scope-observation.json; limits: The runtime failed before proving retry identity or persistence behavior. No report artifact or email delivery was attempted.
- real storage firstwriter; artifact: artifacts/workflow-recovery-20261001/execution/reports/receipt-real-gcs-variants.log; limits: Signing and renderer/upstream facts controlled seams; actualsignBlob currentlydenied.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/r3-r4-real-owner.json; limits: Synthetic coverage explicitly fixture-only; product historical authority remains unavailable. Provider/storage seams controlled, no live Web or deployment acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/reports-connected-ui.json; limits: Local identity/IAM fixture seams; no signed artifact, provider, complete accessibility/PDF or staging acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/frozen-boundary-recovery-2026-10-02T16-59-22.734Z-e94398c0-2ffc-49c8-9fc6-e4ed359f2073.json; limits: Controlled fault injection and cold recreation rather than OS kill; conditional Mongo object/signing transport, native PDFKit and actual frozen persistence. No browser/auth edge/provider/GCS acceptance from this receipt. Failed helper export/BSON clone and incomplete inline-comment receipt retained; current4checks truly execute.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/concurrent-generation-recovery-2026-10-02T17-09-28.959Z-86481299-0c94-4b5a-9a9e-edaf8df979f2.json; limits: Native Reports/PDFKit/Mongo, synthetic site/camera inputs and conditional local object/signing leaf. Timing barrier pauses actual renderers only and fabricates no product output. Inherited receipt limitations mistakenly mention the predecessor interruption; derivation and actual two-check main sequence explicitly establish concurrency, not a new interruption. Jev advisory identified missing concurrent assertions, native execution supplies them. No provider, staging or full-stack claim.

## R03 — Pass

**Required journey:** Preview → stored PDF → downloaded PDF → emailed artifact → reopen history

**Required result:** Same run ID, scope, interval and exact metric values. Persist artifact object identity/digest; stored PDF, download and captured outbound attachment for that artifact have identical hashes. HTML vs PDF uses semantic equality; delivery trace real, not canned URL/sent state.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [R01-R03-display-after-2026-10-03T08-54-43.638Z-d66903bd-4d66-4497-987f-c8542c057fdc.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/R01-R03-display-after-2026-10-03T08-54-43.638Z-d66903bd-4d66-4497-987f-c8542c057fdc.json)

Partial evidence remains partial:

- staging flow blocked before artifact and delivery stages; artifact: artifacts/workflow-recovery-20261001/execution/reports/staging-existing-scope-observation.json; limits: No PDF, signed link, email, provider, recipient, or artifact-reopen proof. Email delivery was not attempted.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/artifact-public-real-owner-2026-10-02T11-29-11.072Z-a68c6566-2136-4228-8411-1ef38f000d51.json; limits: Genuine available Topology/Analytics known-site freeze; controlled human/IAM leaves and SDK object Mongo transport, PDFKit. First retained receipt generated PDF; passing rerun reuses it with zero renders/writes. No Web browser/native/real storage signer/deployed or complete family acceptance. Original all-site scheduler still publicly inaccessible.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/artifact-history-browser-2026-10-02T11-57-37.159Z-43aeff99-60e6-4e14-842d-67d3cf888040.json; limits: Native local E2E Web IAM denies viewer report grant; controlled Gateway IAM separately grants general read with zero cameras. These are declared separate fixture layers, not unified real IAM proof. Retained original English PDF is unchanged in Arabic UI. No genuine storage vendor/signing, native phone, deployed or complete family acceptance. Original3/4 fixture failure retained.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/recipient-site-authority-after-2026-10-02T14-24-54.435Z-76570403-ca0f-4213-bd34-6ac9ea4acbea.json; limits: Synthetic initial camera/site and fixture clock, native domain/owner reconstruction and actual separate reader connection failure; controlled immutable local storage SDK, no GCS/external mailbox or physical kill. Missing-run fallback is supported current enqueue, not migrated historical row. Focused138+Web25 and Reports build pass; final Web build and single-site scheduler retry proof pending. No complete R13 or R03 family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/scheduler-recipient-scope-real-owner-2026-10-02T14-55-01.667Z-254e29e8-300c-4864-ad47-7c5eac516e9b.json; limits: Synthetic native Topology inputs, native PDFKit/Mongo/TCP, controlled local immutable object SDK and named fixture Date clock; no external mailbox, physical kill, Gateway/browser or complete family acceptance. Earlier failures retained: anonymous shared clock made native Mongoose clone persist due timestamps as BSON numbers; local named Date correction changes only the fixture clock, not product query/drain/oracles. Fresh Topology/Analytics builds pass.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/generation-delivery-browser-2026-10-02T15-30-30.205Z-5e0c22bd-db30-4198-989a-1a8ab966275b.json; limits: Controlled local E2E/IAM human input leaves, native immutable StorageService with local object SDK transport, actual PDFKit and required native empty legacy Alerts journal. Optional other owners remain unavailable. Web Redis refused and its existing local E2E/rate-limit paths fail open, explicitly not real IAM/session/Redis acceptance. Earlier preflight500 missing Topology IAM constructor and generation500 missing required legacy journal dependencies retained/corrected as fixture wiring only; both behavior cases then passed but cleanup called absent lifecycle method, corrected to close fixture-owned actual clients and final repeat exits0. No product response fulfillment/external send/staging or full-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/recipient-site-authority-after-2026-10-02T15-49-28.798Z-f75296ce-0b67-4899-bbbb-23ccc60ad9ea.json; limits: Fresh isolated native Reports/Topology/Alerts/Mongo with synthetic initial camera/site and loopback storage transport; no public browser/OIDC or full-family acceptance. Exact previous21-case runner preserved971e042...; added no-recipient case only and repinned just reviewed Topology domain optional scope-forwarding source/dist pair, all other guards unchanged. Jev named OpenRouter advisory selected the missing explicit outcome; native execution establishes it.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/R01-R03-display-after-2026-10-03T08-54-43.638Z-d66903bd-4d66-4497-987f-c8542c057fdc.json; limits: Synthetic scoped human input and native owner fixture; Mongo-backed object SDK leaf and local SMTP only. Unserved metric owners remain unavailable. Both PDF extractor texts retained; pypdf kerning is independently resolved by exact pdfplumber original-byte extraction. No cloud storage, staging rollout or external email claim.

## R04 — Pass

**Required journey:** Supply LPR visits + policy inventory/hits + all six decisions

**Required result:** Separate checked facts with clear temporal basis; counts/actors aggregate safely; no inferred decision or physical gate state.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [R04-retained-hit-scope-oracle-2026-10-03T00-46-47.822Z-139228d4-0e68-46fe-9ec8-b63842c2499c.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/R04-retained-hit-scope-oracle-2026-10-03T00-46-47.822Z-139228d4-0e68-46fe-9ec8-b63842c2499c.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/lpr-facts-admission-2026-10-02T13-00-20.619Z-3f5e3d9b-4840-4478-9f24-2b7972689384.json; limits: Synthetic initial scope/recognition fixture and trusted internal grant envelope, actualdecision controller/nativewrites; no inference/mTLS/PG/Gateway/browser. EmptyactualAlerts journal required, escalationsecondary genuinelyunserved remains pending, otherowners/Analyticsunavailable and summaryInputnull. Current settings additions compiledcontext only, noR13delivery acceptance. Initialmissingfixtureexport failure retained and corrected without weakening. No complete family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/shared-clock-proof-audit.json; limits: Only the scheduler BSON type fault is currently established by an actual cold raw read and clone diagnostic, and scheduler reproof now passes with local named Date. Earlier numeric counts/event-times/identity/unchanged readbacks remain observations; affected native Date persistence/history/recovery claims need targeted cold inspection or reproof. A source exposure is not proof that every Date field was persisted as a number; no blanket withdrawal or promotion. Owned raw-date inspection prepared next.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/native-date-type-inspection-2026-10-02T15-10-15.110Z-baf1d16f-37ff-42eb-af78-4dd4b16eb324.json; limits: Bounded100 documents per tenant/collection, metadata projection only, no Mongo writes/indexes/cleanup or rerun. Recovery receipt omitted tenant; root uniquely binds the source-declared synthetic fixture-decisions UUID tenant inside its receipt-owned isolated database, fails if ambiguous, then exact tenant predicates. Optional missing fields remain missing. First inspector preflight failure retained: summary uses checks.passed instead of checks.pass; exact schema corrected, original script preserved. No whole-family or new history-query acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/R04-actor-count-after-profile-2026-10-02T23-19-45.614Z-08d83c0f-ce06-44f7-8a13-11e8f66b596c.json; limits: R04 remains incomplete: immutable historical policy evaluations not retained; mutable visits/current policies cannot prove historical hits. No fabricated/backfilled historical count or physical gate state.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/R04-retained-hit-scope-oracle-2026-10-03T00-46-47.822Z-139228d4-0e68-46fe-9ec8-b63842c2499c.json; limits: R04 source occurrence and first-processing policy observations remain separate; retained coverage partial, legacy unknown, no historical policy-in-force/backfill/physical gate claim. Separate first-commit/camera-capacity and compatible LP07 proofs retain their exact revisions.

## R05 — Pass

**Required journey:** Supply Watchlist profile inventory/changes + matches; Forensics job outcomes

**Required result:** Profiles distinct from matches; current inventory versus period activity labeled; no identifying images/PII in aggregate facts.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [R05-profile-sync-aligned-facts-2026-10-02T23-25-39.341Z-e865547b-21d1-4926-98a2-e387ed26a1e0.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/R05-profile-sync-aligned-facts-2026-10-02T23-25-39.341Z-e865547b-21d1-4926-98a2-e387ed26a1e0.json)
- [R05-profile-sync-retained-2026-10-02T23-27-30.402Z-4b67ccf5-6716-4341-81cf-ccdeea6d5e6a.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/R05-profile-sync-retained-2026-10-02T23-27-30.402Z-4b67ccf5-6716-4341-81cf-ccdeea6d5e6a.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/R05-profile-sync-aligned-facts-2026-10-02T23-25-39.341Z-e865547b-21d1-4926-98a2-e387ed26a1e0.json; limits: Tenant-wide retained occurrence-time sync events explicitly PARTIAL, no complete mutation history/site attribution/create-versus-update/watermark claim. Synthetic initial source/identity and capped external inference/storage leaves declared; no physical/vendor/staging claim. Initial cold Redis omission and outside-window timing fixture failures preserved; real-clock barrier keeps original window/count oracles.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/R05-profile-sync-retained-2026-10-02T23-27-30.402Z-4b67ccf5-6716-4341-81cf-ccdeea6d5e6a.json; limits: Faults target owned UUID streams only; timing barrier returns actual native Redis results. Partial retained stream never becomes complete history or successful unavailable zero. No shared Redis settings/data mutations/deployment/messages.

## R06 — Pass

**Required journey:** Supply overlapping/gapped/unavailable recordings (O2)

**Required result:** Coverage and availability source-backed; segment count cannot stand in for duration/playability.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [recording-coverage-admission-real-owner-2026-10-02T17-12-27.535Z-799aaec2-f539-42aa-96fe-6cdaa10366df.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/recording-coverage-admission-real-owner-2026-10-02T17-12-27.535Z-799aaec2-f539-42aa-96fe-6cdaa10366df.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/recording-coverage-admission-real-owner-2026-10-02T17-12-27.535Z-799aaec2-f539-42aa-96fe-6cdaa10366df.json; limits: Native Recordings ingest/controller/domain/media-owner/StorageService/Mongo plus Topology scope and Reports freeze. Synthetic media bytes in local Mongo SDK transport; no GCS or decoded playback claim. Native internal authentication, no Gateway/human IAM/browser proof needed for these aggregate facts. Mixed-case input and harness property setup failures retained; only inputs/harness corrected. Recordings-only native build exit0,28 paired guards current.

## R07 — Pass

**Required journey:** Camera snapshot now differs from health during period; complete/partial owners with positive counts

**Required result:** Time basis honest; recordCount>0 alone never proves completeness; each claim carries actual supporting evidence/freshness.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [R07-retained-observation-after-2026-10-02T22-22-10.154Z-081ace9d-1899-4fc0-bb1b-0ea6532b79a7.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/R07-retained-observation-after-2026-10-02T22-22-10.154Z-081ace9d-1899-4fc0-bb1b-0ea6532b79a7.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/R07-current-health-frozen-null-after-2026-10-02T21-51-39.434Z-0cfbbf6f-1f80-44de-8fe2-e19f5a87f984.json; limits: Owned synthetic initial camera status inputs and capped object SDK transport; no physical camera or guessed expiry policy. Initial fixture expected undefined instead of frozen null for absent uptime; exact original retained and only nullish absence corrected. All current/period/scope/cold/freshness oracles retained; not R07 acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/R07-retained-observation-after-2026-10-02T22-22-10.154Z-081ace9d-1899-4fc0-bb1b-0ea6532b79a7.json; limits: Synthetic initial native camera statuses/Topology and capped storage transport declared; retained timestamps prove evidence age, not live physical connectivity or historical uptime. Missing dates never become capture time; no guessed TTL/offline policy. Original real freshness failure and initial frozen-null fixture mismatch retained. No deployment/external sends.

## R08 — Pass

**Required journey:** Missing owner, valid zero, stale owner, unsupported metric, partial retained history

**Required result:** Unavailable/Partial/Stale/zero clearly different; no invented totals; UI and PDF warnings identical.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Complete R08 local metric-state/rendering/rejection oracle passed main and independent cold; identity audit seams and in-memory LPR enrichment limitations retained.

Evidence references:

- [R08-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/R08-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/reports-connected-ui.json; limits: Local identity/IAM fixture seams; no signed artifact, provider, complete accessibility/PDF or staging acceptance.
- Verified native stale display repair, not full family; artifact: artifacts/workflow-recovery-20261001/execution/reports/R08-root-verification.json; limits: Unsupported-metric native path is unreachable; full R08 browser/PDF parity is not established. No fixture states manufactured or deployment/messages.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/R08-final-independent-verification.json; limits: Existing local admin identity/IAM/legal audit seams; not genuine human authentication, native-device or staging proof. Four persisted frozen inputs plus one in-memory native LPR enrichment; no new immutable snapshot or live generation claim for that enrichment. No writes, grants or real sends.

## R09 — Pass

**Required journey:** Inspect every metric's audit envelope

**Required result:** Metric key/value/unit, authorized scope, interval/timezone, owner/version/watermark, calculatedAt/dataThrough, completeness, estimation method, evidence ref present or explicit unsupported reason. Capture time is not data-through time.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Literal metric-audit envelope family passes actual native freeze/HTML/reduced PDFKit consumers and independent cold; unknown provenance and retained immutable snapshots remain honest, with runtime/visual limits explicit.

Evidence references:

- [R09-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/R09-final-independent-verification.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/r3-r4-real-owner.json; limits: Synthetic coverage explicitly fixture-only; product historical authority remains unavailable. Provider/storage seams controlled, no live Web or deployment acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/R09-final-independent-verification.json; limits: Reconstructed native clone owner wiring; no canonical factory/deployed transport or human IAM proof. Actual HTML/reduced PDFKit output, Web source inventory only; no Chromium visual/R18 proof, recognition accuracy or external messages. One same-clone corrected new report; prior failed report preserved. Later Drawing source edits are distinct revisions, not deployed evidence.

## R10 — Pass

**Required journey:** Hourly/daily bucket updates, duplicates, late events, corrections, dimension changes, source contract bump

**Required result:** Correct delta/recompute by metric family; watermark/dedupe retained; bounded snapshot repairs gaps; no blanket additive gauge/coverage math.

**Recorded proof:** Actual native owners and durable Mongo projections with independent source/count/hash oracles and main/cold; controlled source/clock/storage seams explicit. No mocked product responses or deployment claim.

**Recorded qualification/limits:** All stated local R10 clauses qualified from retained native prefixes plus actual missing main/cold and gauge cold, with supported-contract and controlled input limits explicit.

Evidence references:

- Structured evidence reference retained in the original ledger; see its entry for R10.

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/r3-r4-real-owner.json; limits: Synthetic coverage explicitly fixture-only; product historical authority remains unavailable. Provider/storage seams controlled, no live Web or deployment acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/projection-mutation-real-mongo.log; limits: Controlled source writer proves consumer contract, not a public correction/deletion workflow or complete historical authority.
- Actual native late-event main; finite missing observable; artifact: artifacts/workflow-recovery-20261001/execution/reports/R10-late-tail-main-343d94ca-3a6c-4695-b677-0d06248a8214.json; limits: Controlled transactional source writer seam, not public creation/correction or human authentication. Source-contract upgrade and native snapshot-gap recovery remain open; no R10 family acceptance.
- Actual native late-event cold; finite missing observable; artifact: artifacts/workflow-recovery-20261001/execution/reports/R10-late-tail-cold-343d94ca-3a6c-4695-b677-0d06248a8214.json; limits: Controlled transactional source writer seam, not public creation/correction or human authentication. Source-contract upgrade and native snapshot-gap recovery remain open; no R10 family acceptance.

## R11 — Pass

**Required journey:** Shadow read legacy and owner → reconcile per metric/scope → switch owner → rollback

**Required result:** Named divergence table; equal semantics agree; approved corrected semantics documented; output source explicit; legacy data preserved.

**Recorded proof:** Actual native read-mode switching and explicit sourceAudit/divergence table with source-specific raw oracles, independent cold and exact original custody; source coverage difference attributed to retained late event.

**Recorded qualification/limits:** Actual implemented incident-family shadow/owner/legacy selection and rollback; eight metrics/two scopes, raw owner-specific oracles, main and independent cold, originals unchanged. Differences are identified source coverage, not an approved semantic-equivalence claim.

Evidence references:

- Structured evidence reference retained in the original ledger; see its entry for R11.

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/r3-r4-real-owner.json; limits: Synthetic coverage explicitly fixture-only; product historical authority remains unavailable. Provider/storage seams controlled, no live Web or deployment acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/enterprise-pdf-visual-baseline-9f1735c1.json; limits: New diagnostic renderer PDFs, not replacement artifacts/upload/delivery or full family. Numeric source facts preserved. Timezone formatting and alias-count questions traced separately; no incident-count defect inferred. Native PDFKit artifacts remain untouched. Repair source trace underway.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/enterprise-pdf-visual-after-a81e4e59.json; limits: Diagnostic new7page PDFs only, originalfacts/artifact/history unchanged. Independent glyph/font/bounds extraction does not prove completevisualacceptance. Frozen ownerstatements preserved. Phone/zoom/screenreader/browser/staging and fullR18 remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/enterprise-pdf-visual-final-8f4cdc06.json; limits: Diagnostic unchanged native snapshots; original committed artifacts/history/facts untouched. Some unused page4 space and retained English owner narratives declared. Multi-digit ratio is source-test evidence only. Complete R18 phone/zoom/keyboard/screen-reader checks remain pending.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/shared-clock-proof-audit.json; limits: Only the scheduler BSON type fault is currently established by an actual cold raw read and clone diagnostic, and scheduler reproof now passes with local named Date. Earlier numeric counts/event-times/identity/unchanged readbacks remain observations; affected native Date persistence/history/recovery claims need targeted cold inspection or reproof. A source exposure is not proof that every Date field was persisted as a number; no blanket withdrawal or promotion. Owned raw-date inspection prepared next.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/native-date-type-inspection-2026-10-02T15-10-15.110Z-baf1d16f-37ff-42eb-af78-4dd4b16eb324.json; limits: Bounded100 documents per tenant/collection, metadata projection only, no Mongo writes/indexes/cleanup or rerun. Recovery receipt omitted tenant; root uniquely binds the source-declared synthetic fixture-decisions UUID tenant inside its receipt-owned isolated database, fails if ambiguous, then exact tenant predicates. Optional missing fields remain missing. First inspector preflight failure retained: summary uses checks.passed instead of checks.pass; exact schema corrected, original script preserved. No whole-family or new history-query acceptance.

## R12 — Pass

**Required journey:** Concurrent scheduler claims, manual/scheduled same period, restart after claim/send

**Required result:** Defined idempotency key per logical run; one artifact/effect per intended run; dead claims recover without duplication.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [scheduler-recovery-assigned-site-five-summary-2026-10-03.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/scheduler-recovery-assigned-site-five-summary-2026-10-03.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/scheduler-recovery-real-mongo-2026-10-02T10-26-34.660Z-09fae908-812c-4d5f-844e-0d51a1a2405d.json; limits: Internal legitimate claim/owner recreation and fixture clock, actual authenticated Alerts journal. Controlled conditional local object and provider leaves; no physical process kill, real messages, accessible external artifact or complete R12 acceptance. Cause repair underway.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/scheduler-recovery-real-mongo-2026-10-02T10-53-22.144Z-5ee27574-a02c-42dc-a583-6e3075c20697.json; limits: Explicit fixture clock and owner recreation, not physical process kill. Actual frozen PDF with conditional local object and capped loopback adapter on every owner; no external delivery, native/browser or complete family acceptance. Earlier failing receipts retained.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/scheduler-recovery-real-mongo-2026-10-02T11-59-25.731Z-5de9bfad-a830-48aa-875a-92208cebb3ae.json; limits: Explicit fixture clock/cold owner recreation and controlled object/provider adapter, no native SMTP or actual process kill/external delivery. This verifies combined-source regression, not complete R12 family.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/scheduler-recipient-scope-real-owner-2026-10-02T14-55-01.667Z-254e29e8-300c-4864-ad47-7c5eac516e9b.json; limits: Synthetic native Topology inputs, native PDFKit/Mongo/TCP, controlled local immutable object SDK and named fixture Date clock; no external mailbox, physical kill, Gateway/browser or complete family acceptance. Earlier failures retained: anonymous shared clock made native Mongoose clone persist due timestamps as BSON numbers; local named Date correction changes only the fixture clock, not product query/drain/oracles. Fresh Topology/Analytics builds pass.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/scheduler-recovery-assigned-site-five-summary-2026-10-03.json; limits: Controlled cold owner recreation; local provider/object leaves; no physical kill or external send claim.

## R13 — Pass

**Required journey:** No recipient, recipient revoked/changed before send, wrong-site recipient, provider retry

**Required result:** Scope rechecked per contract; no unintended destination; delivery state independent from generation success.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [recipient-site-browser-2026-10-02T14-00-16.066Z-a6ee352d-1b47-400b-8439-b3abf98d55da.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/recipient-site-browser-2026-10-02T14-00-16.066Z-a6ee352d-1b47-400b-8439-b3abf98d55da.json)
- [recipient-site-authority-after-2026-10-02T14-24-54.435Z-76570403-ca0f-4213-bd34-6ac9ea4acbea.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/recipient-site-authority-after-2026-10-02T14-24-54.435Z-76570403-ca0f-4213-bd34-6ac9ea4acbea.json)
- [generation-delivery-browser-2026-10-02T15-30-30.205Z-5e0c22bd-db30-4198-989a-1a8ab966275b.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/generation-delivery-browser-2026-10-02T15-30-30.205Z-5e0c22bd-db30-4198-989a-1a8ab966275b.json)
- [recipient-site-authority-after-2026-10-02T15-49-28.798Z-f75296ce-0b67-4899-bbbb-23ccc60ad9ea.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/recipient-site-authority-after-2026-10-02T15-49-28.798Z-f75296ce-0b67-4899-bbbb-23ccc60ad9ea.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/recipient-authority-real-owner-2026-10-02T11-29-36.320Z-708b8d32-ad8b-4f15-a797-bfed0f0c1039.json; limits: Loopback SMTP only, fixture.invalid recipient. Actual native adapter/nodemailer/protocol/persistence, controlled local storage and owner invocation; no external email. Cause repair underway; site assignment contract absent and not invented. No complete R13 acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/recipient-authority-real-owner-2026-10-02T11-46-16.108Z-c99714bd-2726-495b-89f3-81c786317127.json; limits: Capped fixture.invalid loopback only; no external mailbox. Internal owner admission, controlled conditional object storage, owner recreation/clock rather than physical kill. Ninth wrong-site case blocked by absent supported recipient site assignment contract; user policy answer pending. No complete R13 acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/recipient-lookup-recovery-real-owner-2026-10-02T11-59-09.487Z-d7925183-56c3-4fb5-a8e3-ea4c3e3b324d.json; limits: Separate actual Mongo connection failure, not whole database outage. Compatibility inputs vary optional tenant metadata at supported native enqueue; no actual historical row/migration claim. Timers held for explicit claim barrier, native due/CAS/adapter remain actual. Initial66-character fixture DB name setup failure retained, fixed shorter UUID namespace. No site policy/full family proof.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/recipient-site-authority-before-2026-10-02T13-29-57.280Z-ccc993be-c0f3-4d60-9ad6-5ad8989e05dd.json; limits: Baseline pins prior compiled bytes, not current source. Capped fixture.invalid loopback only, actual Mongo/Topology/Reports/outbox with controlled storage. Current after native retry/generation checks and connected browser gate remain pending; no external mailbox/full family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/recipient-site-browser-2026-10-02T14-00-16.066Z-a6ee352d-1b47-400b-8439-b3abf98d55da.json; limits: Controlled native E2E session/IAM/legal and separate Gateway grants, two synthetic native sites and no cameras; no Keycloak/native-device/SMTP/full-family proof. First4/5 retained: viewer test expected Settings denial panel but native MenuRouteGate redirects to Dashboard; exact documented redirect asserted without changing any write-denial oracle.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/recipient-site-authority-after-2026-10-02T14-01-25.939Z-8f7fc6f1-7ec6-4c79-baab-5bd64884bb52.json; limits: Actual native Topology/Reports/Mongo/PDFKit with controlled immutable local storage and capped loopback SMTP. No external send. Native after source before independence repair pins retained; cause repair underway, not a pass.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/recipient-site-authority-after-2026-10-02T14-24-54.435Z-76570403-ca0f-4213-bd34-6ac9ea4acbea.json; limits: Synthetic initial camera/site and fixture clock, native domain/owner reconstruction and actual separate reader connection failure; controlled immutable local storage SDK, no GCS/external mailbox or physical kill. Missing-run fallback is supported current enqueue, not migrated historical row. Focused138+Web25 and Reports build pass; final Web build and single-site scheduler retry proof pending. No complete R13 or R03 family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/scheduler-recipient-scope-real-owner-2026-10-02T14-55-01.667Z-254e29e8-300c-4864-ad47-7c5eac516e9b.json; limits: Synthetic native Topology inputs, native PDFKit/Mongo/TCP, controlled local immutable object SDK and named fixture Date clock; no external mailbox, physical kill, Gateway/browser or complete family acceptance. Earlier failures retained: anonymous shared clock made native Mongoose clone persist due timestamps as BSON numbers; local named Date correction changes only the fixture clock, not product query/drain/oracles. Fresh Topology/Analytics builds pass.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/generation-delivery-browser-2026-10-02T15-30-30.205Z-5e0c22bd-db30-4198-989a-1a8ab966275b.json; limits: Controlled local E2E/IAM human input leaves, native immutable StorageService with local object SDK transport, actual PDFKit and required native empty legacy Alerts journal. Optional other owners remain unavailable. Web Redis refused and its existing local E2E/rate-limit paths fail open, explicitly not real IAM/session/Redis acceptance. Earlier preflight500 missing Topology IAM constructor and generation500 missing required legacy journal dependencies retained/corrected as fixture wiring only; both behavior cases then passed but cleanup called absent lifecycle method, corrected to close fixture-owned actual clients and final repeat exits0. No product response fulfillment/external send/staging or full-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/recipient-site-authority-after-2026-10-02T15-49-28.798Z-f75296ce-0b67-4899-bbbb-23ccc60ad9ea.json; limits: Fresh isolated native Reports/Topology/Alerts/Mongo with synthetic initial camera/site and loopback storage transport; no public browser/OIDC or full-family acceptance. Exact previous21-case runner preserved971e042...; added no-recipient case only and repinned just reviewed Topology domain optional scope-forwarding source/dist pair, all other guards unchanged. Jev named OpenRouter advisory selected the missing explicit outcome; native execution establishes it.

## R14 — Pass

**Required journey:** Expired artifact URL → refresh; missing stored artifact; cross-tenant download; old report version

**Required result:** Authorized owner refresh and safe error; generated history still readable; no raw storage URL exposure.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [artifact-access-real-owner-2026-10-02T10-54-28.421Z-3e2801a7-06a3-471d-b299-e6fde2bbd593.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/artifact-access-real-owner-2026-10-02T10-54-28.421Z-3e2801a7-06a3-471d-b299-e6fde2bbd593.json)
- [artifact-public-real-owner-2026-10-02T11-29-11.072Z-a68c6566-2136-4228-8411-1ef38f000d51.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/artifact-public-real-owner-2026-10-02T11-29-11.072Z-a68c6566-2136-4228-8411-1ef38f000d51.json)
- [artifact-history-browser-2026-10-02T11-57-37.159Z-43aeff99-60e6-4e14-842d-67d3cf888040.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/artifact-history-browser-2026-10-02T11-57-37.159Z-43aeff99-60e6-4e14-842d-67d3cf888040.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/artifact-access-real-owner-2026-10-02T10-54-28.421Z-3e2801a7-06a3-471d-b299-e6fde2bbd593.json; limits: Controlled SDK/signing expiry leaf and direct owner service, no public HTTP/IAM or genuine storage signer. Original unknown-scope scheduler run cannot serve as positive public permission fixture. Complete R14 acceptance pending.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/artifact-public-real-owner-2026-10-02T11-29-11.072Z-a68c6566-2136-4228-8411-1ef38f000d51.json; limits: Genuine available Topology/Analytics known-site freeze; controlled human/IAM leaves and SDK object Mongo transport, PDFKit. First retained receipt generated PDF; passing rerun reuses it with zero renders/writes. No Web browser/native/real storage signer/deployed or complete family acceptance. Original all-site scheduler still publicly inaccessible.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/artifact-history-browser-2026-10-02T11-57-37.159Z-43aeff99-60e6-4e14-842d-67d3cf888040.json; limits: Native local E2E Web IAM denies viewer report grant; controlled Gateway IAM separately grants general read with zero cameras. These are declared separate fixture layers, not unified real IAM proof. Retained original English PDF is unchanged in Arabic UI. No genuine storage vendor/signing, native phone, deployed or complete family acceptance. Original3/4 fixture failure retained.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/generation-delivery-browser-2026-10-02T15-30-30.205Z-5e0c22bd-db30-4198-989a-1a8ab966275b.json; limits: Controlled local E2E/IAM human input leaves, native immutable StorageService with local object SDK transport, actual PDFKit and required native empty legacy Alerts journal. Optional other owners remain unavailable. Web Redis refused and its existing local E2E/rate-limit paths fail open, explicitly not real IAM/session/Redis acceptance. Earlier preflight500 missing Topology IAM constructor and generation500 missing required legacy journal dependencies retained/corrected as fixture wiring only; both behavior cases then passed but cleanup called absent lifecycle method, corrected to close fixture-owned actual clients and final repeat exits0. No product response fulfillment/external send/staging or full-family acceptance.

## R15 — Pass

**Required journey:** Source text includes instructions, fabricated-number demand; AI timeout/invalid output/Arabic mismatch

**Required result:** Model receives only scoped frozen checked facts, never controls totals. Validate output or deterministic fallback; prompt instructions alone not proof against invented prose.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [R15-R16-cross-locale-real-analytics-2026-10-02T23-41-12.306Z-a39298e2-5645-47e1-8dae-280276c7d58c.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/R15-R16-cross-locale-real-analytics-2026-10-02T23-41-12.306Z-a39298e2-5645-47e1-8dae-280276c7d58c.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/summary-truth-real-owner-2026-10-02T10-14-30.007Z-548bb870-a511-4881-a90b-a39ab21cbfe4.json; limits: Loopback model only. GenerateSummaryInput adapter explicitly uses checked frozen catalogue; original actual runs have Analytics unavailable and null input. Fresh available Analytics admission is unproved; no provider/browser/storage/deployed acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/summary-admission-real-analytics-2026-10-02T11-11-32.936Z-464a76fb-9c0b-44bf-9b4c-88434e1bdef3.json; limits: Unique fixture tenant in native Analytics default database; synthetic camera/worker ACK and loopback model. Actual legacy count_zone path, no V2/native worker/media/Gateway/browser/PDF/recipient or complete family acceptance. Dictionary key order canonicalized only after deep equality; original fixture failures retained.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/R15-R16-cross-locale-real-analytics-2026-10-02T23-41-12.306Z-a39298e2-5645-47e1-8dae-280276c7d58c.json; limits: Synthetic initial camera/worker and capped loopback model transport permitted fault boundary, no external model inference/browser/PDF/vendor/staging claim. Native owner facts/freeze/validation/fallback/readback real. Raw dictionary hash ordering differences resolved by actual cold whole value/array comparison, no discarded metrics. Original10case fixture and first22case expanded receipt preserved.

## R16 — Pass

**Required journey:** Deterministic report with AI off → AI on with same facts → compare authoritative numbers

**Required result:** Exact numbers unchanged; unsupported causal claims/forecasts rejected or omitted; deterministic usable fallback.

**Recorded proof:** Complete stated local sequence, native persistence/authorization/effect observations and independent cold or connected browser reads; each receipt retains its controlled inputs and limits.

**Recorded qualification/limits:** Every stated sequence in this family passed locally. Sink-first provider checks satisfy the first-round matrix; real external messages remain excluded.

Evidence references:

- [R15-R16-cross-locale-real-analytics-2026-10-02T23-41-12.306Z-a39298e2-5645-47e1-8dae-280276c7d58c.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/R15-R16-cross-locale-real-analytics-2026-10-02T23-41-12.306Z-a39298e2-5645-47e1-8dae-280276c7d58c.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/summary-truth-real-owner-2026-10-02T10-14-30.007Z-548bb870-a511-4881-a90b-a39ab21cbfe4.json; limits: Loopback model only. GenerateSummaryInput adapter explicitly uses checked frozen catalogue; original actual runs have Analytics unavailable and null input. Fresh available Analytics admission is unproved; no provider/browser/storage/deployed acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/summary-admission-real-analytics-2026-10-02T11-11-32.936Z-464a76fb-9c0b-44bf-9b4c-88434e1bdef3.json; limits: Unique fixture tenant in native Analytics default database; synthetic camera/worker ACK and loopback model. Actual legacy count_zone path, no V2/native worker/media/Gateway/browser/PDF/recipient or complete family acceptance. Dictionary key order canonicalized only after deep equality; original fixture failures retained.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/enterprise-pdf-visual-baseline-9f1735c1.json; limits: New diagnostic renderer PDFs, not replacement artifacts/upload/delivery or full family. Numeric source facts preserved. Timezone formatting and alias-count questions traced separately; no incident-count defect inferred. Native PDFKit artifacts remain untouched. Repair source trace underway.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/enterprise-pdf-visual-after-a81e4e59.json; limits: Diagnostic new7page PDFs only, originalfacts/artifact/history unchanged. Independent glyph/font/bounds extraction does not prove completevisualacceptance. Frozen ownerstatements preserved. Phone/zoom/screenreader/browser/staging and fullR18 remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/enterprise-pdf-visual-final-8f4cdc06.json; limits: Diagnostic unchanged native snapshots; original committed artifacts/history/facts untouched. Some unused page4 space and retained English owner narratives declared. Multi-digit ratio is source-test evidence only. Complete R18 phone/zoom/keyboard/screen-reader checks remain pending.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/shared-clock-proof-audit.json; limits: Only the scheduler BSON type fault is currently established by an actual cold raw read and clone diagnostic, and scheduler reproof now passes with local named Date. Earlier numeric counts/event-times/identity/unchanged readbacks remain observations; affected native Date persistence/history/recovery claims need targeted cold inspection or reproof. A source exposure is not proof that every Date field was persisted as a number; no blanket withdrawal or promotion. Owned raw-date inspection prepared next.
- artifact: artifacts/workflow-recovery-20261001/execution/baseline/native-date-type-inspection-2026-10-02T15-10-15.110Z-baf1d16f-37ff-42eb-af78-4dd4b16eb324.json; limits: Bounded100 documents per tenant/collection, metadata projection only, no Mongo writes/indexes/cleanup or rerun. Recovery receipt omitted tenant; root uniquely binds the source-declared synthetic fixture-decisions UUID tenant inside its receipt-owned isolated database, fails if ambiguous, then exact tenant predicates. Optional missing fields remain missing. First inspector preflight failure retained: summary uses checks.passed instead of checks.pass; exact schema corrected, original script preserved. No whole-family or new history-query acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/R15-R16-cross-locale-real-analytics-2026-10-02T23-41-12.306Z-a39298e2-5645-47e1-8dae-280276c7d58c.json; limits: Synthetic initial camera/worker and capped loopback model transport permitted fault boundary, no external model inference/browser/PDF/vendor/staging claim. Native owner facts/freeze/validation/fallback/readback real. Raw dictionary hash ordering differences resolved by actual cold whole value/array comparison, no discarded metrics. Original10case fixture and first22case expanded receipt preserved.

## R17 — Pass

**Required journey:** Insufficient/incomplete forecast history; sufficient seasonal golden data with held-out evaluation

**Required result:** Explicit Forecast unavailable reason when inadequate; otherwise stored method/training range/error/horizon/interval/quality. Time-ordered backtest, no leakage, accepted error baseline before display.

**Recorded proof:** Complete stated local sequence through actual native owners and frozen persistence, independent cold and compiled Web/PDF; controlled inputs and identity/storage seams explicit in qualification index.

**Recorded qualification/limits:** Complete native R17 epoch/lifecycle, inadequate and seasonal golden forecast, chronological held-out baseline, stored metadata, compiled Web/PDF and independent cold workflow qualified against isolated source5587e6f39. Main legacy private-read failure remains failed; normal initialized cold consumer proves unknown history unavailable.

Evidence references:

- [R17-final-independent-verification.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/baseline/R17-final-independent-verification.json)
- [R17-qualification-index-20261005.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/reports/R17-qualification-index-20261005.json)

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/R4-FORECAST-HELPER-EVIDENCE.md; limits: Helper evidence only; actual owner coverage authority, frozen integration, renderer and browser gates remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/r3-r4-real-owner.json; limits: Synthetic coverage explicitly fixture-only; product historical authority remains unavailable. Provider/storage seams controlled, no live Web or deployment acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/reports-connected-ui.json; limits: Local identity/IAM fixture seams; no signed artifact, provider, complete accessibility/PDF or staging acceptance.

## R18 — Not run

**Required journey:** Phone/RTL/long names/200% zoom/keyboard, screen reader, multi-page PDF

**Required result:** Scope, freshness, warnings, tables and download/send actions readable; PDF headings/page breaks and font glyphs usable.

**Recorded proof:** Partial evidence recorded; see each artifact for its actual proof layer and limitations.

**Recorded qualification/limits:** Complete family acceptance pending; 6 narrower evidence records exist. Not run refers to the full family, not absence of work.

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/reports-connected-ui.json; limits: Local identity/IAM fixture seams; no signed artifact, provider, complete accessibility/PDF or staging acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/mobile-affected-contracts.log; limits: Contract test substitutions only. No Android/iOS device or full native acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/enterprise-pdf-visual-baseline-9f1735c1.json; limits: New diagnostic renderer PDFs, not replacement artifacts/upload/delivery or full family. Numeric source facts preserved. Timezone formatting and alias-count questions traced separately; no incident-count defect inferred. Native PDFKit artifacts remain untouched. Repair source trace underway.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/enterprise-pdf-visual-after-a81e4e59.json; limits: Diagnostic new7page PDFs only, originalfacts/artifact/history unchanged. Independent glyph/font/bounds extraction does not prove completevisualacceptance. Frozen ownerstatements preserved. Phone/zoom/screenreader/browser/staging and fullR18 remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/enterprise-pdf-visual-after-bda05e80.json; limits: Diagnostic renderer only on unchanged originalnativeaccepted snapshots; originalartifact/facts/history untouched. Missingratio bidi repair underway. No completeR18/nativephone/staging/zoom/screenreader claim.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/enterprise-pdf-visual-final-8f4cdc06.json; limits: Diagnostic unchanged native snapshots; original committed artifacts/history/facts untouched. Some unused page4 space and retained English owner narratives declared. Multi-digit ratio is source-test evidence only. Complete R18 phone/zoom/keyboard/screen-reader checks remain pending.

## P01 — Not run

**Required journey:** Each real role opens sidebar, direct URL and read/write API for every applicable discipline

**Required result:** Expected grants from real IAM configuration; exact 2xx/denial status and schema; an authorized 403 fails, not “below 500 passes”.

**Recorded proof:** Partial evidence recorded; see each artifact for its actual proof layer and limitations.

**Recorded qualification/limits:** Complete family acceptance pending; 1 narrower evidence records exist. Not run refers to the full family, not absence of work.

Partial evidence remains partial:

- staging-connected route-read subset; artifact: artifacts/workflow-recovery-20261001/execution/baseline/staging-readonly-route-sweep.json; limits: One principal only; no read/write permission matrix, denied-scope probes, or direct owner API schema assertions. Face Search job submit was intentionally blocked.

## P02 — Not run

**Required journey:** Assigned-site role guesses other-site/tenant IDs for rules/visits/jobs/media/reports; empty camera set

**Required result:** No record, count, cache or error detail leakage; all forbidden writes leave owner state unchanged.

**Recorded proof:** Partial evidence recorded; see each artifact for its actual proof layer and limitations.

**Recorded qualification/limits:** Complete family acceptance pending; 15 narrower evidence records exist. Not run refers to the full family, not absence of work.

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/scope-negative-2026-10-02T09-11-46-889Z-f3c55ab0.json; limits: Controlled human identity/IAM and synthetic retained records; no staging, native or complete permission/notification-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/scope-negative-2026-10-02T08-53-37-301Z-8645366e.json; limits: Synthetic retained fixtures and controlled human identity/IAM leaves. Missing source-object authorization is a reproduced local defect; cause repair underway. No full permission or notification-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/notifications-ui/scope-negative-2026-10-02T09-39-43-644Z-68310538.json; limits: Controlled identity/IAM and synthetic Alert read fixtures. No staging/device or complete family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/artifact-public-real-owner-2026-10-02T11-29-11.072Z-a68c6566-2136-4228-8411-1ef38f000d51.json; limits: Genuine available Topology/Analytics known-site freeze; controlled human/IAM leaves and SDK object Mongo transport, PDFKit. First retained receipt generated PDF; passing rerun reuses it with zero renders/writes. No Web browser/native/real storage signer/deployed or complete family acceptance. Original all-site scheduler still publicly inaccessible.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/artifact-history-browser-2026-10-02T11-57-37.159Z-43aeff99-60e6-4e14-842d-67d3cf888040.json; limits: Native local E2E Web IAM denies viewer report grant; controlled Gateway IAM separately grants general read with zero cameras. These are declared separate fixture layers, not unified real IAM proof. Retained original English PDF is unchanged in Arabic UI. No genuine storage vendor/signing, native phone, deployed or complete family acceptance. Original3/4 fixture failure retained.
- artifact: artifacts/workflow-recovery-20261001/execution/reports/recipient-site-browser-2026-10-02T14-00-16.066Z-a6ee352d-1b47-400b-8439-b3abf98d55da.json; limits: Controlled native E2E session/IAM/legal and separate Gateway grants, two synthetic native sites and no cameras; no Keycloak/native-device/SMTP/full-family proof. First4/5 retained: viewer test expected Settings denial panel but native MenuRouteGate redirects to Dashboard; exact documented redirect asserted without changing any write-denial oracle.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/operator-fact-scope-real-owner-2026-10-02T14-32-28.398Z-fa45c080-1481-42ef-b6aa-6e5e47c25cc4.json; limits: Controlled human identity/grant resolver, real current Gateway guards/resolver call/owner filters and Mongo; no actual IAM/OIDC/cache/socket/native-device proof. First focused Topology59/60 retained: existing calibration call had a third undefined argument; only exact stale test expectation corrected. Current after HTTP/privacy proof pending; no complete A08 acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/operator-fact-scope-real-owner-2026-10-02T15-04-36.775Z-cf19c89a-7e6e-400e-84dd-ef04e4679048.json; limits: Exact original failing baseline and after runner retained; controlled grants corrected to native IAM canonical IDs only, never widened with aliases; golden count7/status/privacy unchanged. Additional date oracle failed optional projection.createdAt assertion: corrected only optional field presence and adds native schema-required event.tsDate Date check, no runtime reproof yet. Minimum binding implementation underway with Sol6.1high; no full A08 acceptance/cache/socket/OIDC.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/IAM-SCOPE-CALLER-CORRECTION.md; limits: Read-only source classification correction, not native IAM runtime acceptance. Earlier count7 failure and receipts remain visible with narrowed provenance; no fictional public bug or alias widening. Native IAM/controller/reference/Mongo evidence is being prepared; same count/privacy and role separation oracles stay binding.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/iam-scope-real-owner-2026-10-02T15-40-35.619Z-0b07c3bf-8f90-4b2b-a665-e184d8634c07.json; limits: Declared synthetic initial native custom role/binding/camera/site inputs in fresh isolated UUID database, no manufactured resolution outputs. Unsigned internal authentication, no OIDC/session/signed cache/mTLS/principal lifecycle/policy mutation proof. Native source and compiled hashes captured, separate tokens stay process memory. Public A08 integration is next; no full-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/operator-fact-scope-real-owner-2026-10-02T15-53-57.522Z-d6091768-2601-48f1-8ce0-c33e94b24eac.json; limits: Synthetic human identity middleware and initial native role/binding/camera/frame/worker inputs; actual native permission/camera responses, no manufactured grant outputs. Local audit leaf, unsigned separate internal tokens, signing/cache disabled; no real OIDC/mTLS/Redis cache/browser/socket/device or full-family acceptance. Exact pre-IAM runner retainedac81d699...; current frozen runner1eb88fc.../helper872f5fc...199 hash/freshness records verified, only two reviewed original pins advanced. Speculative mapping absent; earlier canonical-only diagnostic remains narrowed by full caller correction.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/signed-authorization-fail-closed-2026-10-02T16-32-37.129Z-90721941-f84b-4509-8183-2a47a4cd0566.json; limits: Process-only generated signing secret and internal tokens never retained, snapshot/session/signature bytes omitted from receipt copies; originals passed unchanged to native verifier. Native subscriber actually attempts refusedRedis51471, no fake health setter/revocations or fabricated signatures. Synthetic human identity/native initial roles/camera/frame inputs and local audit leaf. Proves verification and unhealthy-stream fail-closed behavior, not healthy cache hits/revocation eviction/real OIDC/mTLS/socket or full-family acceptance. All199 reviewed guards unchanged, unsigned helper unmodified.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/signed-cache-revocation-2026-10-02T17-24-21.328Z-5fdae93c-f979-4f2f-bcef-ca73029a0f5e.json; limits: Concrete native invalidation defect; no private-facts leak claimed. Outbox stream publication is real, unserved Signaling delivery remains pending/retry, no forged acknowledgment. Source unchanged during reproduction. Minimal existing-contract IAM repair across role/binding/catalog mutation siblings is executing; conservative live/AI reconnect on general reduction is disclosed.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/signed-cache-revocation-after-2026-10-02T17-50-53.073Z-2ca209e4-170c-4bfd-9542-40f4beb25734.json; limits: Focused89/nativeIAMbuild pass across five mutation siblings. Shared native Redis stream constant unchanged, unique tenant/event/signing identity and dedicatedDB isolate fixtures. Initial retained-old-job/globalDB and connection-assertion failures preserved with original runner. Actual Signaling unserved: both outbox dispatches retain retry/fetch_failed while stream publication/consumption is proved; no sessionclosure/fakeACK/fullP02 claim. Wider native mutation siblings executing separately.
- artifact: artifacts/workflow-recovery-20261001/execution/analytics/iam-permission-mutations-connected-2026-10-02T18-01-18.774Z-6d93086a-e8b6-483c-a61b-cc1fbd4eba8e.json; limits: Dedicated UUID IAM authority/outbox; configured signed transport/sharednativeRedisstream unchanged. Syntheticinitialidentity/role/binding/site inputs and actual controlledIO fault. Actual Signaling unserved remains retry and sessiondrain unproved; no forgedACK/no fullP02/A08 cache/socket authorization claim. Earlier deletion21 stream-loss/IAMoutage proof remains separate and immutable.

## P03 — Not run

**Required journey:** Session expires/role revoked during edit, save, publish, download and socket stream

**Required result:** Clear auth recovery; stale grant cannot complete forbidden action; preserved recoverable draft, no duplicate resubmission.

**Recorded proof:** None

**Recorded qualification/limits:** No execution evidence recorded in this ledger; prior source or mocked checks are not promoted.

## P04 — Pass

**Required journey:** Machine certificate calls human action; human session attempts machine intake; revoked machine association

**Required result:** Separate authentication/capability systems remain enforced; no credential interchange shortcut in test harness.

**Recorded proof:** Actual registered-machine positive snapshot, machine-to-human401, genuine OIDC admin-to-measurement-intake403, native revocation and natural cache expiry403; unchanged protected owners and independently verified cleanup.

**Recorded qualification/limits:** Actual isolated native Gateway with registered TLS peer and genuine OIDC human session. Human intake denied by native ingress guard before handler; machine denied human action; native association removal takes effect after unmodified cache TTL. Controlled loopback certificates, not staging verification. Historical MR07 cleanup oracle failure is retained and independently reconciled; later D21 publication fixture failure is retained and does not invalidate the earlier negative intake check. No successful P04 transition replayed.

Evidence references:

- [P04-root-qualified-boundaries-20261006.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/applying-human/P04-root-qualified-boundaries-20261006.json)

## P05 — Not run

**Required journey:** Keyboard/screen-reader journey through each changed confirmation/settings/detail panel

**Required result:** Labels, focus order/return, error announcement, status changes and visible actions work; automated accessibility scan plus observed task completion.

**Recorded proof:** Partial evidence recorded; see each artifact for its actual proof layer and limitations.

**Recorded qualification/limits:** Complete family acceptance pending; 1 narrower evidence records exist. Not run refers to the full family, not absence of work.

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/recipient-site-browser-2026-10-02T14-00-16.066Z-a6ee352d-1b47-400b-8439-b3abf98d55da.json; limits: Controlled native E2E session/IAM/legal and separate Gateway grants, two synthetic native sites and no cameras; no Keycloak/native-device/SMTP/full-family proof. First4/5 retained: viewer test expected Settings denial panel but native MenuRouteGate redirects to Dashboard; exact documented redirect asserted without changing any write-denial oracle.

## P06 — Not run

**Required journey:** Multiple tabs, rapid scope switching, long content, RTL, zoom and phone touch

**Required result:** No stale-response cross-scope overwrite; no hidden primary action; consistent empty/loading/error/retry language and navigation.

**Recorded proof:** Partial evidence recorded; see each artifact for its actual proof layer and limitations.

**Recorded qualification/limits:** Complete family acceptance pending; 1 narrower evidence records exist. Not run refers to the full family, not absence of work.

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/reports/recipient-site-browser-2026-10-02T14-00-16.066Z-a6ee352d-1b47-400b-8439-b3abf98d55da.json; limits: Controlled native E2E session/IAM/legal and separate Gateway grants, two synthetic native sites and no cameras; no Keycloak/native-device/SMTP/full-family proof. First4/5 retained: viewer test expected Settings denial panel but native MenuRouteGate redirects to Dashboard; exact documented redirect asserted without changing any write-denial oracle.

## C01 — Not run

**Required journey:** Create types → empty-camera Drawing → shared geometry/two rules → draft reload → publish → worker HTTPS apply → O1 → Alerts/detail/media → sandbox delivery → Analytics → frozen report

**Required result:** Single manifest proves all IDs/versions, independent counts, report values and scope. No mocked product response anywhere in path.

**Recorded proof:** None

**Recorded qualification/limits:** No execution evidence recorded in this ledger; prior source or mocked checks are not promoted.

## C02 — Not run

**Required journey:** C01 with connection loss after publish commit, worker offline/reconnect, duplicate ingress and delayed callbacks

**Required result:** Last valid revision remains active; one logical event/effect; truthful partial/stale/unknown states; final owner/UI/report reconciliation.

**Recorded proof:** None

**Recorded qualification/limits:** No execution evidence recorded in this ledger; prior source or mocked checks are not promoted.

## C03 — Not run

**Required journey:** LPR known visit → six decisions and policy lifecycle → effects failure/restart → clip handoff → Analytics → report

**Required result:** Decision/policy distinction, durable history, secondary-delivery truth and per-fact audit match across screens.

**Recorded proof:** Partial evidence recorded; see each artifact for its actual proof layer and limitations.

**Recorded qualification/limits:** Complete family acceptance pending; 10 narrower evidence records exist. Not run refers to the full family, not absence of work.

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-baseline-real-mongo.json; limits: Baseline failure, repair underway. Actual Mongo/TCP owners with synthetic recognition/topology and controlled notifier; no external send or full-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/analytics-lease-baseline-real-mongo.json; limits: Baseline failure, existing attempt/lease fencing repair underway. Local synthetic owners, no deployed/external effects or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-real-mongo-2026-10-02T09-34-53.292Z-9296f260-ea89-4c23-aa23-a844e9bdff04.json; limits: Synthetic recognition and controlled notifier only. Initial retest camera fixture lost its id to a Mongoose virtual; diagnosed and corrected in fixture, failures retained. Automatic recovery and complete-family acceptance remain outstanding.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-lost-ack-real-mongo-2026-10-02T09-35-12.451Z-55d1e680-a4e5-4c13-8f68-2ee307354a65.json; limits: Controlled transport fault/notifier, no external delivery. Human-triggered recovery only, not autonomous worker recovery or complete LP05/LP06.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/analytics-lease-real-mongo-2026-10-02T09-27-07.877Z-1f030162-99fc-415f-adf1-dd6bf6bd0df0.json; limits: Owner/dispatcher contract proof with explicit clock advancement, no physical worker crash or deployed complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/recovery-conflicts-real-mongo-2026-10-02T09-35-31.720Z-ab42d116-4813-487b-9b74-fc25546c4282.json; limits: Failure retained; distinct action causation repair and older-row compatibility checks underway. Supported tenant purge proves disappearance only; no closed visit seeded.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/escalation-autonomous-real-mongo-2026-10-02T09-56-06.720Z-4ecc6e45-9a83-4010-a00b-28a4c7a403f2.json; limits: Connection/owner reconstruction and explicit process-local clock, not physical worker kill; controlled notifier only. No real provider, browser or complete-family acceptance.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/legacy-action-summary-real-mongo-2026-10-02T09-55-27.547Z-9b3ad312-bf61-49d1-8005-6ab30601f04b.json; limits: No historical backfill or fabricated old record; compiled baseline bytes and current bytes recorded separately. No deployed rollout/browser proof.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/recovery-conflicts-real-mongo.json; limits: Controlled unavailable Alerts leaf, actual Analytics TCP/Mongo; owner recreation/clock not physical kill. Scoped tenant purge is disappearance, not supported visit closure. Complete family/browser/deployed proof remains pending.
- artifact: artifacts/workflow-recovery-20261001/execution/lpr-effects/recovery-conflicts-real-mongo-2026-10-02T10-03-40.288Z-88e92c54-b76c-4746-b539-8838713f843f.json; limits: Controlled unavailable Alerts leaf, actual Analytics TCP/Mongo; owner recreation/clock not physical kill. Scoped tenant purge is disappearance, not supported visit closure. Complete family/browser/deployed proof remains pending.

## C04 — Pass

**Required journey:** Watchlist create → sync → match/non-match → incident/media/delivery → edit/disable → late result → report

**Required result:** Versioned profile scope, single qualifying outcome, no revoked config use, correct profiles/matches facts.

**Recorded proof:** Complete controlled local native workflow with retained create/sync/private-image SDK, match/nonmatch/incident/media/sandbox delivery, versioned edit/disable/late suppression, frozen owner/raw report and independent cold durable-state/PDF/scope checks. Human OIDC, machine mTLS, device, staging and external delivery remain separate requirements.

**Recorded qualification/limits:** Root verified joined receipt hashes, main12/cold8 passed, whole durable graph and original103/Legal/IAM custody unchanged, full4-camera report access accepted and missingone denied; all owned resources closed. Explicit controlled principal/AI/storage boundaries retained.

Evidence references:

- [C04-ed921b8f-qualified-workflow-final-20261005.json](E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/C04-ed921b8f-qualified-workflow-final-20261005.json)
- [C04-ed921b8f-df47-409c-91fe-4acc330295d4-report-only-closure-ejson-main.json](E:/vw/veyviz-mobile-app-v2/E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/C04-ed921b8f-df47-409c-91fe-4acc330295d4-report-only-closure-ejson-main.json)
- [C04-ed921b8f-df47-409c-91fe-4acc330295d4-report-four-camera-cold-cold.json](E:/vw/veyviz-mobile-app-v2/E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/C04-ed921b8f-df47-409c-91fe-4acc330295d4-report-four-camera-cold-cold.json)
- [C04-ed921b8f-report-four-camera-cold-20261005.monitor.json](E:/vw/veyviz-mobile-app-v2/E:/vw/veyviz-mobile-app-v2/artifacts/workflow-recovery-20261001/execution/lpr-watchlist/C04-ed921b8f-report-four-camera-cold-20261005.monitor.json)

## C05 — Not run

**Required journey:** Real clip ingest → index → Face Search job → partial/final/cancel/retry → exact playback → report

**Required result:** Same owned media bytes/offset; job/attempt lifecycle and availability/coverage figures agree.

**Recorded proof:** Partial evidence recorded; see each artifact for its actual proof layer and limitations.

**Recorded qualification/limits:** Complete family acceptance pending; 2 narrower evidence records exist. Not run refers to the full family, not absence of work.

Partial evidence remains partial:

- artifact: artifacts/workflow-recovery-20261001/execution/owners/forensics-retry-interval-real-pg.json; limits: Synthetic inference and edge/signer fixture seams; complete UI, all opposite concurrent schedules and staging remain unproven.
- artifact: artifacts/workflow-recovery-20261001/execution/face-connected-ui/forensics-connected-ui.json; limits: Native local E2E human identity/Gateway IAM leaves and storage/worker/edge fixture seams. No staging/native/inference proof; initial missing provider and task-row-order fixture failures retained.

## C06 — Not run

**Required journey:** C01–C05 permitted/denied portions by role, second tenant, phone/Arabic and affected native consumer

**Required result:** Explicit expanded coverage set; no administrator reused as viewer; device-specific results separate from responsive web.

**Recorded proof:** None

**Recorded qualification/limits:** No execution evidence recorded in this ledger; prior source or mocked checks are not promoted.

## C07 — Not run

**Required journey:** Concurrent editors/schedulers plus process crash at commit/claim boundary; narrow rollback/redeploy

**Required result:** No partial revision, lost decision, double delivery or unreadable report; exact compatibility evidence.

**Recorded proof:** None

**Recorded qualification/limits:** No execution evidence recorded in this ledger; prior source or mocked checks are not promoted.

## C08 — Not run

**Required journey:** Bounded repeat/soak across sync, outbox, playback and report schedules using isolated run data

**Required result:** Track failure rate, duplicate/lost IDs, backlog recovery and latency against predeclared SLOs; resource health supplemental. Stop criteria and cleanup explicit.

**Recorded proof:** None

**Recorded qualification/limits:** No execution evidence recorded in this ledger; prior source or mocked checks are not promoted.

