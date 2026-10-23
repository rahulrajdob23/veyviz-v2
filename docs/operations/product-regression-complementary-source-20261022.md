# Complementary product source sweep — 22 October 2026

Six actionable source findings were identified across Inventory, Analytics, Watchlist and Settings. All are **SOURCE_DEMONSTRATED**, none is **CONFIRMED_RUNTIME**. This report is a finite source review, not whole-product runtime acceptance, a new acceptance ledger, or proof that a recent release introduced these behaviors.

## Scope, custody and oracle

- Started at HEAD `2f5ea024260fd40d96e0a54704d769f722bdbb56`; later observed HEAD `ec5ebfdd8d4967dcb37456cf05ed2657e7742a08`, final observation `e841db4df961978b43a8b91bcca44a9d7259b013`. A scoped `git diff --name-only 2f5ea024 HEAD` was empty for every finding source file named below, including the final observation. Concurrent changes were preserved. The original worker handoff was saved under the ignored `artifacts/product-regression-sweep-20261022/` path without a Git mutation; root subsequently preserved this durable documentation copy.
- Read-only owner: complementary product journey/request-contract/update/validation/display/error review. Coordinator retains Inventory site/header/timezone source and separate authorization/create-context tracing. Root retains labels L01–L26, releases, Cloud, browser and phone. No other agent was spawned.
- Original oracle: a basic permitted user action with valid authorized input succeeds, preserves unrelated saved state, and retains security boundaries. Source evidence does not establish current deployed actor, image, database, response ordering or result.
- Only write: this report. No code or Git mutations, tests, builds, Cloud jobs, browser/login, device/network calls, secrets, routing changes or provider sends.
- `agent-orchestrator` read. RTK callable and used for shell commands; exact source reads used after compressed output was insufficient. Parent-established unusable Archex/stale QMD states were reused, without rebuilding indexes. Headroom and Jev callable tools discovered, but not invoked because this lane prohibits network calls and source output was bounded. No evaluator judgment or automatic compression claimed. Ponytail is required for implementation; this lane implements nothing. Missing i-have-adhd guidance is applied directly as concise, outcome-first output.

## Findings

### S01 — Editing an existing camera can create a different registry row

- **Area/action:** Inventory → edit an existing camera name or floor/camera fields → Save.
- **Severity/status:** P1; SOURCE_DEMONSTRATED for a valid non-derived existing registry ID. Runtime prevalence is unknown.
- **Concrete input:** existing `{id:"registry-17",agentId:"floor-a",cameraId:"cam-a",name:"Lobby",site:"site-a"}`; change only name to `Lobby east`. Arbitrary nonblank registry IDs are accepted by the existing API; the owner uses an explicit ID when supplied.
- **Call chain:** `apps/web/app/[locale]/inventory/page.tsx:2211` builds sanitized form → `:2227–2235` creates normalized object and unconditionally sets `id: agentId-cameraId` at `:2230` → `:1491–1507` POSTs that ID to `/web-api/cameras/register`. Generic proxy preserves raw body (`apps/web/app/web-api/[...path]/route.ts:349–359`). Gateway parses and forwards (`services/api-gateway/src/api/cameras/cameras.controller.ts:84–113`; service `:98–116`). Topology receives it (`services/topology/src/domains/topology/topology.service.ts:293–314`), chooses supplied ID (`services/topology/src/services/cameras.service.ts:118–128`) and upserts by `{tenantId,id}` (`:232–247`).
- **Expected:** update `registry-17`; retain its identity and downstream references, or explicitly refuse/offer a supported move operation.
- **Observed source behavior:** request names `floor-a-cam-a`. Owner targets that row, not `registry-17`; if absent it inserts it. The original row is not removed or migrated by this path. Changing floor/camera components has the same identity-reconstruction problem even for originally derived IDs. Consequences for actual recordings/rules/stream grants need runtime proof; no cross-tenant bypass is asserted.
- **History:** narrow `git log -L 2227,2235:.../inventory/page.tsx` traces this logic to initial commit `3ec1ec8e3`. No previously correct version or recent introducing commit was established.
- **Next runtime assertion:** use an already authorized reversible fixture with known native registry ID differing from the derived string; capture cold owner preimage, rename once through UI, verify same ID/row count and references, then restore exact name. Do not create an alternate ID merely to make the test pass. Check derived-ID floor move separately under explicit effect ownership.
- **Original mapping:** B04 affected-existing-journey regression; B05 old/new persisted-record compatibility impact. Not an Lxx label finding; L14/L17 only overlap the affected visible surface. No family award.
- **Suggested owner:** existing coordinator Inventory source owner for this shared page; a separate Topology owner may review preservation contract without editing the page. Root owns any release/runtime effects.

### S02 — Camera name Save clears labels and resets `permitted` to true

- **Area/action:** Inventory → edit only camera name → Save.
- **Severity/status:** P1 for unrequested `permitted` change, P2 for label loss; SOURCE_DEMONSTRATED. The meaning of `permitted` is not expanded into an unproved authorization-bypass claim.
- **Concrete input:** existing derived-ID camera with `labels:["front-door"]`, `permitted:false`; valid retained required fields, changed name only.
- **Call chain:** Inventory request `apps/web/app/[locale]/inventory/page.tsx:1494–1507` omits `labels` and `permitted`. `services/api-gateway/src/dto/common.ts:125–146` uses `CameraSchema` and picks both fields; `labels` is overridden optional at `:127`, whereas `permitted` retains the shared default true (`libs/shared/src/domain/camera.ts:32–33`). `services/api-gateway/src/common/zod.pipe.ts:11–17` returns parsed data, so the default enters the forwarded payload. Gateway/Topology chain is as S01. Owner `services/topology/src/services/cameras.service.ts:125–127` uses `[]` for absent labels; payload writes `labels` and `Boolean(input.permitted)` at `:164–165`; update is `:235–243`. Redis registry projection includes permitted (`services/topology/src/services/ai-camera-registry.service.ts:122–123`, `:192`).
- **Expected:** unrelated saved labels and permitted value survive a name-only edit; creating a camera may use defaults.
- **Observed source behavior:** name-only Save sends no labels, so owner constructs `labels:[]`; schema supplies `permitted:true` and owner writes it. Existing owner lookup is present but these two fields do not use it, unlike LPR/AI-intent preservation at `cameras.service.ts:129–152`.
- **History:** label omission fallback traces to initial commit `3ec1ec8e3` via narrow `git log -L 125,127`. No recent regression commit established for either branch.
- **Next runtime assertion:** existing admitted fixture with nonempty labels/false permitted; cold preimage → name-only UI Save → cold owner read of labels/permitted and registry projection → exact inverse. A secure test must retain ordinary role/tenant denials. Do not infer deployed failure from source alone.
- **Original mapping:** B04 regression and B05 persisted-state preservation; label *data deletion* is distinct from L14/L17 display labels and must not be counted as a new Lxx. No acceptance awarded.
- **Suggested owner:** same Inventory page owner as S01; Topology preservation-contract owner disjoint from the page. Root effects only.

### S03 — Opening camera Edit assigns a zone the user did not choose

- **Area/action:** Inventory → edit unassigned camera → change name → Save.
- **Severity/status:** P2; SOURCE_DEMONSTRATED when its floor has registered zones.
- **Concrete input:** camera has no `zoneId`, floor `floor-a` has zones `[zone-a,zone-b]`; operator changes name only.
- **Call chain:** `apps/web/app/[locale]/inventory/page.tsx:2174–2188` builds/sorts floor-zone options. Effect `:2191–2204` runs on form/options and substitutes `currentZones[0].id` when current zone is missing/unknown; `:2216` retains it; `:1499` sends it. Schema explicitly allows no zone (`libs/shared/src/domain/camera.ts:29`; Gateway pick `common.ts:134`). Topology assigns supplied `zoneId` at `services/topology/src/services/cameras.service.ts:162` and updates at `:235–243`.
- **Expected:** optional unassigned zone survives unrelated edits; changing floor or repairing a deleted-zone association requires a visible deliberate selection.
- **Observed source behavior:** merely opening the edit form converts an unassigned/unknown zone to the first sorted zone; Save persists it. A named zone display does not prove this was the operator's intent.
- **History:** no introducing change established; no recent-regression attribution.
- **Next runtime assertion:** existing unassigned camera on floor with two zones, preimage/read-only form inspection, then authorized name-only Save and cold zone readback/inverse. Compare create defaults separately; a useful create default cannot establish correct edit semantics.
- **Original mapping:** B04 journey-preservation impact, C06 connected scope/context impact if confirmed; distinct from L14/L17 visible-name cleanup. No family award.
- **Suggested owner:** current Inventory page owner, combined with S01/S02 to avoid competing edits.

### S04 — Watchlist cannot clear an existing person's notes

- **Area/action:** Watchlist → edit person → delete all Notes text → Save.
- **Severity/status:** P2; SOURCE_DEMONSTRATED.
- **Concrete input:** existing notes `Old instruction`; operator clears the textarea and saves otherwise valid unchanged person.
- **Call chain:** editor loads existing notes (`apps/web/components/watchlist/watchlist-person-editor-sheet.tsx:163`), accepts edits (`:434–439`), but emits `notes:notes.trim()||undefined` (`:312–318`). Workspace PATCH serializes it (`apps/web/components/watchlist/watchlist-workspace.tsx:757–778`), so JSON omits it. Gateway update schema also turns blank strings into undefined (`services/api-gateway/src/dto/watchlist.dto.ts:73–77`). Owner DTO repeats this (`services/watchlist/src/dto/watchlist.dto.ts:76–80`); boundary parses (`services/watchlist/src/domains/watchlist/watchlist.service.ts:88–97`), service forwards (`services/watchlist/src/services/watchlist.service.ts:98–110`), store uses `input.notes ?? existing.notes` (`services/watchlist/src/services/watchlist.store.ts:683–689`). Workspace shows successful update and closes (`watchlist-workspace.tsx:780–788`).
- **Expected:** blanking a supported editable Notes field removes its prior content; omission in a PATCH may preserve it.
- **Observed source behavior:** UI turns explicit clearing into omission; even direct blank input becomes undefined, and owner preserves old text. A successful response leaves old notes in place.
- **History:** no before/after established.
- **Next runtime assertion:** existing authorized person with approved reversible note; clear through real editor; cold owner/UI read must show no old note; restore original. Retain denied PATCH cases. Do not add/remove faces or trigger search/notifications for this assertion.
- **Original mapping:** P01 existing real allowed Watchlist PATCH+inverse requirement; B04 regression. L25 error-copy work does not repair this successful-write semantic mismatch.
- **Suggested owner:** Watchlist editor plus Gateway/owner DTO contract owner, files disjoint from coordinator Inventory and labels lanes; Root alone admits effects.

### S05 — Analytics history can show an earlier entity/range response under the newer header

- **Area/action:** Analytics → open history → rapidly change Day/Week/Month, or close A/open B before A returns.
- **Severity/status:** P1 for wrong-entity display, P2 for wrong-range display; SOURCE_DEMONSTRATED conditional on response ordering. No cross-scope unauthorized data access is asserted.
- **Concrete sequence:** request A/Day starts; select B/Week and request B/Week starts; B resolves first, then A resolves. Both requests can be valid and authorized.
- **Call chain:** `apps/web/app/[locale]/analytics/page.tsx:1293–1325` calls `fetchWithAuth` for selected entity/range at `:1307–1309`, then unconditionally writes trend/pattern (`:1310–1311`) and loading/access state (`:1312–1322`). Effect has no cleanup, abort signal, or request-generation comparison. Header reads *current* selected entity (`:2856–2860`); range control reads current range (`:2886–2900`); KPI/chart use shared response state (`:2922`, `:2935`, `:2946`, `:2959`). By contrast, conversion nearby uses generation/current checks (`:1238`, `:1257–1259`).
- **Expected:** only the latest entity/range response updates its panel; obsolete successes or failures cannot overwrite current data/access/loading.
- **Observed source behavior:** the older response is allowed to overwrite newer state. An older failure can also empty the newer chart or mark access denied; an older finally can remove the newer loading indicator. For non-403 request failures, `:1318–1319` clears data without a dedicated load-error state, so source also shows an unavailable-versus-empty ambiguity.
- **History:** narrow `git log -L 1293,1325:.../analytics/page.tsx` traces this effect to initial `3ec1ec8e3`. No recent introducing change established.
- **Next runtime assertion:** approved existing entities with clearly different independent known histories; controlled ordering on real staging requests (under browser owner's authorization), record URL/header/range/returned data and final DOM. Repeat old failure after new success and rapid range changes. Keep source-order proof distinct from deployed reproduction.
- **Original mapping:** B04 regression; existing Analytics A01–A10 impact set and C06 consistency. Exact Axx leaf cannot be honestly selected from the bounded crosswalk alone; Root must bind the original ledger assertion before execution. This is not L17 label fallback.
- **Suggested owner:** new Analytics page state owner (single file), separate from current Inventory/site owner. Reuse the page's existing generation pattern rather than adding a parallel data layer.

### S06 — Failed notification-recipient Save leaves rejected settings in the visible saved list

- **Area/action:** Settings → add/remove recipient or change recipient language → request rejected/fails → continue editing.
- **Severity/status:** P2; SOURCE_DEMONSTRATED. Delivery behavior is not exercised or inferred.
- **Concrete input:** saved `[A]`; add B; PUT fails before persistence or returns non-2xx. UI retains `[A,B]`; a subsequent edit sends that whole list.
- **Call chain:** `apps/web/app/[locale]/settings/page.tsx:352–386` optimistically sets `recipients=next` at `:366` before PUT `:368–373`. Non-2xx throws `:374–375`; catch only warns/toasts (`:379–385`), with no rollback/readback/unsaved marker. Child add clears input immediately after fire-and-forget callback (`:814–816`), and remove/language changes build whole lists from that visible state (`:819`, `:828–832`). Gateway route `services/api-gateway/src/api/alerts/alerts.controller.ts:82–90` forwards full recipients; service `:284–295` sends owner command; owner `services/alerts/src/domains/alerts/alerts.service.ts:736–741` delegates; `services/alerts/src/services/notification-routing.service.ts:46–60` replaces saved recipients using `$set`.
- **Expected:** definite failed save restores last confirmed state or marks pending edits clearly and provides retry/reconciliation; uncertain outcome reconciles before claiming a saved list. Subsequent edits must not silently carry a rejected modification.
- **Observed source behavior:** rejected additions/removals/language choices remain in the main list and become the next full replacement body. There is no save-pending serialization in this component, so overlapping PUT/reply ordering is an additional runtime risk, not a separately proven occurrence.
- **History:** no before/after established.
- **Next runtime assertion:** read-only preparation may inspect this state machine; any actual recipient change needs the coordinator's explicit existing routing-change allowance and exact inverse. Current human programme prohibits routing/config changes, so do not run it now. Prefer qualifying a deterministic component/request failure assertion in authorized Cloud checks after a source owner is assigned; real routing runtime acceptance remains held.
- **Original mapping:** B04 regression; N09 routing/delivery precondition impact only, not N09 completion or authorization for sends/config changes. L07 language selection and L25 error wording are related surfaces but do not cover failed-save state.
- **Suggested owner:** Settings notification state owner, disjoint from Inventory/Analytics/Watchlist files. Root alone controls any permitted runtime mutation; current routing-change exclusion remains.

## Finite coverage

“No new mismatch demonstrated” means only the named bounded paths were inspected. It does not mean the area is defect-free or runtime-accepted.

| Assigned area | Paths/actions actually inspected | Result / next assertion |
|---|---|---|
| Inventory floors | AgentDialog → register payload → Gateway AgentRegisterSchema → Topology `AgentsService.create`; floor list/remove behavior read | Examined. No additional fully traced mismatch promoted. Source updates replace multiple fields; heartbeat/capability preservation was not runtime-observed. S01–S03 cover camera update risks. |
| Inventory zones | Zone form POST/PUT, bounds/name/floor payload; Gateway ZoneUpsertSchema/controller/service | Examined, basic request shape matches. No new mismatch demonstrated. Existing zone ownership/security trace left to coordinator. |
| Inventory cameras | CameraDialog edit normalization, optional zone effect, register schemas, proxy, Gateway command, Topology upsert/Redis projection | Examined; S01–S03. |
| Drawing/rules | DrawingRuleSetEditor validation seam; calibration client PUT/POST; publish pending key, draft timestamp, retry/recovery/current request checks in VideoCanvasOverlay3738–3834; shared AI-rule schema | Examined. No new fully demonstrated request mismatch. L24 validation presentation remains existing tracked work. Storage-unavailable/corrupt-pending outcomes need runtime/Cloud cases; no unverified hypothesis promoted. |
| Alerts/inbox | Web exact selection/delivery read seam; mobile useNotifications cursor/cache/read failure flow; mobile port read/read-all payload; Gateway notification routes | Examined. No new mismatch demonstrated. Mobile failure keeps pages/unread state, mark-all error is visible. L08/L10/L11/L25/L26 reused, not relisted. Full incident membership/actions not re-proved. |
| Live | Shared lease tab identity/response parsing, mobile camera-detail live row match and unavailable state; port caller identity seams | Examined. No new mismatch demonstrated. Existing scoped-Live continuation defect remains parent/coordinator-owned; no deep authorization trace duplicated. Actual decoded media/lease survival unobserved. |
| Recordings | Web explicit-linked recording metadata/site check, abort/retry seam; mobile useRecordings paging/retry/refresh; ports → Gateway mobile recordings route/service | Examined. No new mismatch demonstrated. Current code retries failed page rather than skipping it and retains known pages. V02/V05/V08 actual media still required. |
| Analytics | Main section requests and current-generation checks; conversion; entity history; mobile analytics site requirement/port | Examined; S05. No claim that shared history response schema is wrong. |
| People counting | SitePeopleCountingSetup camera selection, load/save/reset/readiness; floor/zone shared shape and decision context | Examined. Load failure hides editable form, save has separate state; no additional mismatch demonstrated. L15/L16/L17 presentation overlaps retained. Original known-source counts/capacities not accepted. |
| LPR | Web policy/visitor-log mutation bodies, conflict guard, decision idempotency flow/context; Gateway LPR decision controller | Examined, no new fully traced mismatch. L18/L25 retained. LP10 permission/decision/media variants not rerun. Clearing optional visitor/policy fields is a follow-up hypothesis only until owner semantics are traced. |
| Forensics | Start-search source/person payload versus strict Gateway schema; response generation guards; retryKey/sessionStorage; cancel reconciliation | Examined. Basic selected-person/source request shapes agree. No new mismatch demonstrated. L13 retained; search/media/runtime outcomes remain unobserved. |
| Watchlist | Create/PATCH faces/threshold/notes/alert-policy request shapes against Gateway/owner DTOs, owner update/store | Examined; S04. Existing explicit null threshold/policy semantics preserved in source. |
| Reports | Report page/run/summary/template builders, optional timezone schema, idempotency/new-request controls, artifact/delivery recovery, owner frozen snapshot and PDF/email separation | Examined. No new mismatch demonstrated. Initial suspicion that blank timezone would violate mandatory schema was rejected: schema optional at reports.controller79. Email toggle is excluded from frozen-data snapshotScope; no unsupported conflict finding. L19–L21 retained; generated PDF/receipt acceptance remains separate. |
| Admin/onboarding | Platform client create/lifecycle accepted-response handling; Gateway platform create fields; frontend validation of optional contacts/idempotency contract | Examined. No new demonstrated mismatch. Deep create-context/auth hierarchy intentionally excluded to coordinator. Provisioning side effects not run. |
| Settings | Taxonomy draft conflict/manual-save sequence; notification routing full PUT and recipient editor | Examined; S06. Existing taxonomy note acknowledges no owner CAS; concurrent-write runtime behavior not promoted as a proven occurrence. L25 existing error-copy scope retained. |

## Runtime ownership and limits

All assigned area categories received a bounded source inspection; no category is silently left as “queued.” Exhaustive route/role/locale/provider/media combinations remain **not executed** under this assignment. S01–S06 are observations to bind into original acceptance families, not six new acceptance families. No L01–L26 status was changed. Historical evidence and exclusions were preserved.

Recommended next order: coordinator/root triage camera identity and unrequested saved-state changes first; Analytics response binding second; Watchlist clear-notes third. Settings routing failure verification stays held under the current routing-change exclusion. Use the original B04 before/after functional oracle and the mapped feature assertions with exact source/image/actor/scope/independent saved-state evidence; Cloud checks or successful Save alone cannot close them.
