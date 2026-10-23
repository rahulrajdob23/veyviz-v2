**R1 and R5 contracts approved with constraints below. Drawing publication needs corrections; canonical V2 migration remains blocked. R2 additive owner APIs approved within bounded leases.** Read-only review; no files changed, agents spawned, tests run, or deployment approved.

1. **R1 — approve narrow legacy compatibility.**

   Current [snapshot reader](/E:/vw/veyviz-mobile-app-v2/services/reports/src/services/report-snapshots.service.ts:11) rejects unequal scope strings. Domain constructs `relativeWindow` itself; caller context contributes only named metadata fields. That boundary supports this repair.

   Required invariants:

   - Preserve exact-match fast path. Compatibility applies only to internally constructed relative requests under the tenant-scoped top-level idempotency identity.
   - Parse both scopes strictly. Legacy object must contain exactly `site,windowMs,locale,timezone,from,to`, with no `mode`. Require finite, safe integer timestamps, positive duration, `to > from`, and `to-from === windowMs`.
   - Match site, duration, resolved locale and normalized timezone exactly. Reject missing fields, coercions, unknown modes and extra identity fields.
   - Never infer relative origin from duration alone. Restrict fallback to the internally generated idempotent-run namespace; absolute/scheduled request paths remain strict. If a historical absolute writer could use that namespace, require stored origin evidence before accepting it.
   - Return existing row unchanged: frozen facts, interval, generated time, run metadata and saved summary remain authoritative. No scope rewrite, owner reread, or replacement snapshot.
   - Apply identical compatibility after `freeze()` loses an insert race. Preserve unique tenant/run key and insert-only first-writer behavior.

   **Missing runnable cases:** forged marker through gateway/internal context; malformed/extra-field legacy scopes; invalid interval; every identity mismatch; absolute/scheduled rejection; tenant isolation; legacy winner during concurrent freeze; preview/run/summary preserving old interval and metadata without owner rereads.

   Saved Mongo log records **1 passing persistence/concurrency test**. Legacy compatibility still has its own failing reproduction; that pass does not cover this repair.

2. **Drawing — CAS foundation approved; exact retry not yet approved.**

   [Owner publication](/E:/vw/veyviz-mobile-app-v2/services/topology/src/services/camera-calibrations.service.ts:139) now validates required token/key, checks committed request before draft lookup, and performs guarded draft write, publication, rebind and outbox work within transaction helper. Keep those changes.

   Required corrections:

   - **Read receipt first at gateway readback too.** `getForCamera()` currently reads draft/latest publication before finding requested publication. A failed current-draft read can defeat a committed retry.
   - **Freeze response receipt.** `findPublication()` serializes the publication row, but `deletePublished()` mutates that row’s status/audit fields. Original retry therefore cannot return exact original result. Persist immutable result with request identity; retry must neither resurrect deleted state nor return a newly derived response.
   - **Bind complete accepted request semantics.** Current comparison covers timestamp only; accepted `changeReason` is ignored. Persist/compare its normalized value, or remove it from accepted contract. Same key with altered accepted payload must conflict.
   - **Guard must consume reviewed token.** Current `$set:lastPublishedRequestId` leaves `updatedAt` unchanged. A second request ID can publish the same reviewed draft again. Either advance draft token monotonically or explicitly enforce one publication for that reviewed token.
   - **Require real session.** Transaction helper permits explicit nontransactional fallback. Reviewed publication must reject that mode if atomicity is contractual.
   - Browser key survives retries only within component lifetime. Persist pending request identity across reload if reload recovery is required. Unknown outcome must retain original key until resolved.

   Added unit cases cover stale review and simple retry branches. Mongo test source adds rollback injections and old-key retry after replacement; inspected execution logs do **not establish those Drawing cases passed**.

   **Required cases:** concurrent save during publication; concurrent identical key; concurrent different keys/same reviewed token; altered reason; retry after newer publication, deletion and unavailable draft lookup; rollback after criteria/outbox failure; nontransactional fallback refusal; browser timeout then reload recovery. Assert exact saved response and unchanged event/revision counts.

   **V2 execution blocker:** [projection producer](/E:/vw/veyviz-mobile-app-v2/services/topology/src/services/drawing-revisions.service.ts:990) writes projection rows; gateway exposes read API. Repository search found no dispatch/Analytics handler for `analytics.measurement-config.project`. Actual path remains gateway validation → legacy criteria lookup/schedule check → Analytics legacy threshold evaluator. V2 compound conditions and episode policy are not established on that path.

   Approve additive persisted `drawingRuleSet` draft using existing V2 schemas, stable IDs and complete lists. Hold migration/publication activation until either:

   - exact, tested derivatives cover every enabled rule’s semantics through existing legacy execution; or
   - real V2 consumer/evaluator and worker application chain exist and pass owner integration.

   Unsupported semantics must block publication with explicit reason. No approximate conversion, selected-rule-only migration, or browser activation loop.

3. **R5 — approve fact-ID selection, with evidence preserved.**

   [Current LLM service](/E:/vw/veyviz-mobile-app-v2/services/reports/src/services/report-summary-llm.service.ts:133) accepts locale-matched prose. Saved R15 log records three failing unsupported-summary cases.

   Approved minimal contract:

   - Build localized sentence catalogue solely from frozen, checked facts.
   - Strictly accept only `{factIds:[...]}`: 2–4 distinct strings, all own keys in catalogue, no extra properties or prose. Reject entire response on any violation.
   - Join stored sentences; never render model text, numbers or explanations.
   - Each sentence retains units, time basis, evidence qualification and estimate wording. Partial counts remain explicitly partial; unavailable facts never become zero.
   - Prevent selection from dropping essential caveats: attach qualification to its sentence or include deterministic mandatory caveat.
   - Disabled/missing configuration, timeout, malformed output or fewer than two eligible sentences → checked localized deterministic fallback. Preserve first saved summary on retry.

   **Evidence correction required:** [claim support](/E:/vw/veyviz-mobile-app-v2/services/reports/src/services/report-evidence.ts:194) must use completeness and claim-specific scope/time coverage across required sources. Complete zero supports a zero claim; partial positive stays partial; absent/invalid evidence stays unavailable. One positive source cannot mask another missing required source. Camera snapshot cannot claim historical “report end” status.

   **Cases:** EN/AR catalogue and fallback; valid 2/4 IDs; duplicate/unknown/non-string IDs; extra prose/numbers/properties; malformed JSON; unavailable/partial facts; complete zero; missing required evidence; concurrent summary selection retaining first saved result. Previously saved unchecked summaries need explicit legacy labeling or separately authorized repair—not silent replacement.

4. **R2 — approve additive owner summaries; separate inventory and period facts.**

   Current [Reports adapter](/E:/vw/veyviz-mobile-app-v2/services/reports/src/services/report-site-facts.ts:160) verifies only LPR tenant, counts recording list metadata, and labels retained Watchlist matches partial. None establishes requested full owner facts.

   Shared constraints:

   - Owner validates trusted tenant/site/camera scope and echoes effective scope; echoing caller input alone proves nothing.
   - Per subsection: `capturedAt`, nullable `dataThrough`, completeness, basis and reason. Capture time is not watermark; latest retained event is not completeness proof.
   - Inventory is current capture-time state. Visits/matches/decisions are separate `[from,to)` facts.
   - Tenant-wide inventory must be labeled tenant-wide or unavailable for site-specific claims when owner lacks site attribution.
   - Aggregate only; no plates, identities, object keys or media URLs. Reports uses owner APIs only.
   - Bound interval/camera limits and processing. Truncation yields explicit partial result, never complete totals.

   **Bounded leases for next Sol worker:**

   | Lease | Scope | Required result |
   |---|---|---|
   | LPR | `domains/lpr-read.service.ts`, controller, narrow contract/schema and specs | Extend visit-summary contract or add sibling report summary reusing aggregation. Separate current policy inventory, entry-time visits, decision-time operator actions. |
   | Watchlist | `watchlist.store.ts`, service/domain wrappers and specs | Extend existing `report_summary` with current profile inventory and independent retained-match completeness. |
   | Recordings | `recordings.service.ts`, domain handler, narrow contract and specs | Add owner aggregate summary; clipped interval unions per camera, indexed coverage, independently evidenced media availability, retention/playback truth. |
   | Reports integration | `report-site-facts.ts`, evidence/localization and focused specs | Validate owner responses, freeze metadata, expose unsupported/partial states. Begin after owner contracts settle. |

   Shared contract files need one exclusive owner. No rewrite of existing list APIs or unrelated mutation paths.

   **Golden expected cases:**

   - LPR: two current policies remain inventory `2` with zero period visits. Visit entered before window but decision made inside → visits `0`, decisions `1`. Two distinct decisions on one visit → decision events `2`, distinct decided visits `1`; idempotent retry counted once. Exclude decision exactly at `to`.
   - Watchlist: three current profiles, two matched records for one profile → inventory `3`, matches `2`. Deleted profile must not erase retained historical matches. Keep below-threshold/indeterminate/unknown separate.
   - Recordings: window `[100,200)`, camera A segments `[90,130)`, `[120,160)`, `[180,220)` → indexed union `80`, gaps `20`; duplicate rows do not increase union. If only first/third media are confirmed available → media union `50`; unknown availability remains unknown. Segments ending at `100` or starting at `200` contribute zero. Union cameras separately.
   - All owners: empty authorized scope, unauthorized camera, mismatched scope echo, retained-history gap, stale watermark, partial positive and complete zero. Storage key or signed-link existence must never establish playback availability.

Saved evidence supports isolated branches and one local Mongo snapshot check. Connected owner acceptance, Drawing runtime migration, and deployment remain unapproved.