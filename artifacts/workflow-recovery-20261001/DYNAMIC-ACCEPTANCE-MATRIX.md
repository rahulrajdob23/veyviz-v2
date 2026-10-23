# Dynamic workflow acceptance matrix

Date: 2026-10-01. **All scenarios below are proposed and Not run in this investigation.** Existing source or mocked test passes do not change that status. Execution must write an actual result/evidence row for every required scenario and expanded variant.

Use with [implementation plan](./IMPLEMENTATION-AND-RECOVERY-PLAN.md). Requirements originate in the two September 26 plans. IDs identify scenario families, not the number of executed tests. A family such as six LPR actions × three fault points expands into multiple cases; report the expanded denominator.

## 1. How a scenario becomes accepted

Each execution row contains: scenario ID/variant, requirement reference, setup/principal, action sequence, fault point, expected visible state, expected owner state, forbidden effect, source SHA/digests/Helm revision, fixture IDs/interval/timezone, proof layer, actual result, trace/readback/log links, issue/owner, cleanup status. Result is Pass, Fail, Blocked, Not run or Not applicable with explicit reason. Missing credential, skipped case or unavailable environment cannot become Pass.

Every write success requires a fresh owner readback and a browser cold reload or independent session read. Every denial requires the actual API response plus unchanged owner state; hiding a button is insufficient. Every asynchronous effect requires correlation and a bounded wait against the configured contract, with last observed state captured on timeout. A refresh that temporarily hides stale state does not prove recovery.

Reuse Playwright, existing service test runners and runbook. Add connected specs under a clearly separated path/project. Test mocks may synthesize inputs or external faults; product success responses, persistence and playable media must remain real in connected runs. Pure mocked UI suites remain useful but are labeled as such. Required role and schema prerequisites fail preflight clearly instead of triggering silent `test.skip`.

## 2. Fixture and independent oracle

| Fixture dimension | Required setup and reason |
|---|---|
| Identity/scope | Tenant A with sites A1/A2, two floors, assigned/unassigned/disabled cameras; Tenant B with similar names. Distinct admin, operator, viewer, site-limited user, no-access and tenant-B principals. Machine service client has only assigned camera/capabilities and its own certificate. |
| Drawing | Empty camera; existing camera with several shapes; shared area with queue and crowd conditions; separate area/line; counting-only rule; untouched legacy rule. Persisted unique geometry/rule/revision IDs and hashes recorded. |
| Taxonomy | Operational and Suspicious types with medium/high/critical examples and different enabled delivery channels; disabled/out-of-scope type; saved key whose display label changes. Never select a default implicitly. |
| Time | Recorded base T in UTC with site timezone, reporting-day boundaries, interval start/end, two-minute incident quiet boundary, midnight and a DST timezone if supported. Include arrival time different from event time. Do not change host clocks. |
| Business data | One LPR visit with known plate and separate vehicle policies; two owned synthetic face profiles; one valid short clip with known duration/frame timestamps; forensics job; fixed manual/scheduled report period; complete and partial owner datasets. |
| Isolation/delivery | Run namespace on supported fields or manifest mapping; per-lane records; sink/sandbox first. Real WhatsApp/email only to explicitly authorized recipients, capped per run with no ordinary customer recipients. |
| Audit | Before-state owner reads, expected facts with provenance, IDs, source watermarks/data-through, expected media availability, receipt/idempotency keys, generated artifacts and cleanup ledger. Never include secrets/tokens in evidence. |

### O1: incident/detection oracle

Freeze this small table before running. Both rules enabled, schedules active, queue threshold >10, crowd >15, distinct rule IDs; episode policy configured to permit the listed emissions under the existing contract. Send one supported event per named rule, not an invented multi-rule payload. A conceptual shared observation does not require an `observationId` field.

| Step | Event time / source input | New detections | Full-window cumulative detections / incidents |
|---|---|---:|---:|
| O1.0 | T, queue 9 and crowd 14 | 0 | 0 / 0 |
| O1.1 | T+10s, queue 12 → E-Q1; crowd below limit | 1 | 1 / 1 |
| O1.2 | T+20s, crowd 18 → E-C1; queue below limit | 1 | 2 / 2 |
| O1.3 | T+30s, both above limit → E-Q2 and E-C2 | 2 | 4 / 2 |
| O1.4 | Replay exact E-Q2 and E-C2 IDs/payloads | 0 | 4 / 2 |
| O1.5 | T+50s, new qualifying queue event E-Q3 | 1 | 5 / 2 |
| O1.6 | T+171s, queue E-Q4, 121s after previous queue detection | 1 | 6 / 3 |

For selected interval [T+25s,T+60s), expected members are the first queue and crowd incidents: two continuing incidents, zero newly opened, three detections in interval, assuming the recorded detection-event contract. Full [T,T+200s) expects six detections and three newly opened incidents. Verify exact endpoint inclusivity separately; never move fixture timestamps to make a failed assertion pass. Compare record membership, not only count. If configured episode semantics cannot emit this table, revise the fixture specification before execution with planner approval and explicit reason.

### O2: recording coverage oracle

Known requested window [0s,100s). Available segments [0,40) and [30,60) yield **60 seconds** covered, not 70. An indexed but unavailable segment [80,100) gives indexed union coverage 80 seconds if that metric includes unavailable objects, but playable/available coverage remains 60; label these metrics separately. Gaps are [60,80) for indexed coverage and [60,100) for available coverage. Cross-camera overlap is never unioned as if one camera. Play the known object and assert decoded frames plus advancing playback time and correct event offset.

### O3: report and measurement oracle

Build a checked-in golden dataset for each metric: observations/gauges, crossings/deltas, dwell durations, incidents/detections, LPR visits/policies/decisions, Watchlist profiles/matches, camera health, recording coverage, forensics jobs and delivery outcomes. Define unit, time basis, aggregation, scope and correction behavior independently of product code. Directly measured headcount is a last valid measurement, never entry-minus-exit; utilization uses the scope's configured capacity; density unavailable without supported physical area/calibration. Inventory existing derived-estimate fields separately; do not relabel them measured occupancy or restore retired customer-facing wording. Their retention/presentation must reconcile with OCCUPANCY-001 and current product terminology before acceptance. Gauges, unique counts, percentiles and coverage unions cannot use an additive bucket shortcut.

## 3. Baseline and navigation

| ID | Dynamic sequence and variants | Required oracle / evidence |
|---|---|---|
| B01 | Record clean source and deployed digests → sign in → cold-open each affected route → reload | UI/backend revision maps to release manifest. Dirty local changes never counted as deployed. |
| B02 | At 1366/1536 px, expand sidebar → Alerts → Analytics → click primary page control immediately → Back | No invisible backdrop intercepts input; focus and navigation work. Mobile drawer still traps/returns focus and closes correctly. |
| B03 | Logout → direct protected URL → login → intended destination; repeat expired session during read and write | Real auth status and scopes; no local seeded-session bypass. Unsaved action has clear recovery without duplicate save. |
| B04 | Run baseline smoke/auth/matrix before and after slice → compare affected service restarts | Existing journeys remain functional; failures linked to exact revision and known cause. Health alone cannot accept feature. |
| B05 | Narrow compatible rollback → reopen old and new persisted records → redeploy correction | Old records and newly written compatible data readable; no effect replay/duplication or stale code/digest ambiguity. |

## 4. Dashboard and Alerts

| ID | Dynamic sequence and variants | Required oracle / evidence |
|---|---|---|
| DA01 | Load O1 full-window dashboard → click System Incidents → inspect list IDs → open detail → Back | Count and exact membership agree with explicit scope/time basis; incident vs detection labels clear; no hidden severity restriction. |
| DA02 | Select category/severity/site/camera/type/time/search/sort/page → Analytics → return via sidebar → reload → Back/Forward | URL and visible controls agree; remembered tenant state restores only without explicit incoming scope. |
| DA03 | Set remembered filters → follow explicit Dashboard and Analytics links → Reset → return | Explicit link overrides memory; Reset clears URL and stored state, including pagination. |
| DA04 | Change tenant/logout → reopen saved link; invalid or unauthorized camera ID | No old tenant filters/data leak; invalid scope is an error, never silent All cameras. |
| DA05 | Open incident with repeated detections, long rule/camera name, missing/processing/expired/denied evidence → retry owner refresh | Incident summary/values/limit correct; readable text; evidence states reflect owner metadata and actual openability. |
| DA06 | Stream new detection while list/detail open → disconnect → reconnect → delete/modify permitted filter | No duplicate rows; stable selected record; last updated/stale marker; counts reconcile after catch-up. |
| DA07 | Read-only user and denied site directly access detail/count endpoints and socket subscription | Data scope enforced across REST and real-time updates; denied count cannot expose hidden-site totals. |
| DA08 | Phone/RTL/200% zoom/keyboard open and close detail, camera/rule/recording handoff | Primary actions reachable, content wraps, technical IDs secondary, Escape/focus return correct; destination preserves relevant scope. |

## 5. Drawing and taxonomy

| ID | Dynamic sequence and variants | Required oracle / evidence |
|---|---|---|
| D01 | Empty camera → draw polygon → finish → name → choose condition/limit/type/schedule → save draft → cold reload | New shape selected; real ID shown; Alert Type visible without guessing; geometry and all fields persist independently. |
| D02 | Create polygon A, polygon B and line C → select A/B/C repeatedly → save/reopen | Unique rule/geometry IDs where required; no shared-state field bleed; line/polygon constraints and coordinate normalization preserved. |
| D03 | On one area add queue and crowd as separate rules → different mappings/limits/schedules → move shared area → save/reload | One shared geometry reference, two independent rule identities; both follow same geometry revision; settings remain separate. |
| D04 | Save multi-rule draft → publish once → close browser → new session reads owner projection | Complete intended revision active; exact geometry/rules/keys/limits/schedules match reviewed draft and new session. |
| D05 | Open published revision → rename/move/change threshold/type of A → publish → inspect B | B unchanged; new immutable revision for intended edits, old history readable. Display-label rename never changes stable taxonomy key. |
| D06 | Duplicate rule → edit duplicate; separately duplicate shape → edit geometry → delete original → publish/reload | Rule duplication allocates new rule ID on the SAME geometry. Shape duplication allocates new geometry and rule IDs. Copied values explicit; no dangling active criteria prevents delete or resurrects removed rule. |
| D07 | Disable/delete one of two rules → keep geometry/other rule → publish → sync worker | Withdrawn rule excluded/tombstoned correctly; unaffected rule stays active; stale events cannot evaluate replacement identity. |
| D08 | Draw → drag → rename → threshold edit → delete → undo each → redo → new edit | Control semantics match label; geometry/selection/fields/dirty state restore; new edit invalidates redo. D0 freezes required editing-history scope. Labeling an existing “remove last” control honestly is an interim correction, not a waiver of required undo/redo. |
| D09 | Escape unfinished shape; Delete while typing name vs selected shape; cancel destructive edit | No accidental deletion from text input; incomplete geometry never silently published; focus and selection clear. |
| D10 | Taxonomy delayed loading → failure/timeout/403 → Retry → success | Selection and applicable publication blocked while unknown; reason readable; Retry retains drawing and drafts. |
| D11 | No enabled types → Settings link → create/enable valid type → return | Clear next action; unsaved work recoverable; no auto-selection; counting-only rule still usable without alert mapping. |
| D12 | Saved type renamed, disabled, removed, wrong camera scope → open editor → remap | Invalid saved key remains visible with reason; server validates; user cannot publish orphan mapping. Group/category/severity/channel summary correct. |
| D13 | Untouched legacy rule publish/read → edit condition or mapping → clear key → attempt publish | Untouched legacy behavior explicit; edited/new alert rule requires valid mapping. Counting-only exemption not confused with legacy escape hatch. |
| D14 | Save A delayed → switch camera B → edit B → receive A response; repeat publish and failed response | B stays B; no stale geometry/selection/clean flag overwrite. A durable result remains discoverable when returning. |
| D15 | Edit again while save in flight → response returns → navigate away/reload | New edits remain dirty; user gets consistent leave warning or recoverable draft, not false “saved”. |
| D16 | Lose connection before save vs after server commit → retry stable identity → reload | No silent loss or duplicate active rules; unknown result reconciled by owner readback; retry retains fields. |
| D17 | Two sessions A/B edit same draft; A saves → B changes → A publishes reviewed version | Stale save/publish conflict explicit; no publication of B's unseen draft under A's confirmation. Preserve recoverable edits. |
| D18 | Invalid second rule/storage/outbox failure during publish → restart → retry | Real transaction proof: previous complete revision remains active; no half pair in snapshot/change feed; one committed new revision after recovery. |
| D19 | Taxonomy disable races publication; concurrent publish requests same revision | Reference validation and publication remain consistent; safe conflict or defined winner; no orphan references or duplicate revisions/effects. |
| D20 | Phone touch/stylus and mouse draw/select/drag/finish; keyboard editing; RTL; zoom | Real input path works, coordinates stable after resize; responsive screenshot alone insufficient. Per-rule fields and primary publish action reachable. |
| D21 | Publish → worker applies later while editor open → partial reject → corrected publish → stale acknowledgement | Draft, Published N, AI applied N/older, Partial and Stale update truthfully without erasing edits. Show current selection/rule list after publish. |

## 6. Multi-rule ingestion and incidents

| ID | Dynamic sequence and variants | Required oracle / evidence |
|---|---|---|
| MR01 | O1 neither/queue-only/crowd-only/both through actual machine intake | 0/1/1/2 rule detections with correct type/severity; no first-match suppression or inferred sibling rule. |
| MR02 | Replay exact event; same event ID changed payload; new event ID same reading | Existing idempotency/conflict contract honored; retry no duplicate; legitimate distinct readings handled by episode policy. |
| MR03 | Two rules share same Alert Type, geometry and timestamp | Distinct rule identity survives detections/incidents; no merging solely by taxonomy or geometry. |
| MR04 | Below/equal/above each limit; schedule closed/open; independent cooldown and reset | Comparison boundary and schedule timezone explicit; suppress only intended rule; no cross-rule policy bleed. |
| MR05 | Repeat within quiet window → at exact boundary → after quiet window; delayed/out-of-order event | Independent expected membership fixed from contract. Detect nondeterministic grouping or arrival-time drift; no unexplained count growth. |
| MR06 | Wrong hash/revision/calibration/cursor/rule/camera/tenant; valid old event during migration | Rejected with actionable reason or documented compatibility handling; no incorrect-rule evaluation. Supported strict payload unchanged. |
| MR07 | Crash after durable detection before outbox ack → replay → owner/API/UI/notification | One detection/effect under idempotency contract; grouped summary and raw records reconcile. |

## 7. AI synchronization and onboarding

| ID | Dynamic sequence and variants | Required oracle / evidence |
|---|---|---|
| AI01 | New assigned worker creates key/CSR → bootstrap → stores issued certificate → HTTPS snapshot | Least privilege and complete documented setup; no human token/machine certificate substitution or inbound AI address requirement. |
| AI02 | Publish while snapshot runs → request changes after returned watermark | Consistent snapshot plus replayable changes: no gap/duplicate application; exact complete revision. |
| AI03 | Change pages with nominal limit 1 across multi-rule transaction | No visible half revision; correlation group boundary handled before apply. |
| AI04 | Receive bad revision → record rejection → fetch later valid correction | Received cursor can advance independently from applied version; last good configuration active; rejection remains diagnosable. |
| AI05 | Stop worker/network → publish several revisions → restart/reconnect; expired cursor → snapshot | Durable checkpoint recovery, no missing withdrawals; current configuration fetched even without wake. |
| AI06 | MQTT duplicate/out-of-order/expired/missed notice; broker unavailable; association rotated | Notice coalescing/scoping; HTTPS recovery works; old association ignored; no credentials/rules/media embedded in wake. |
| AI07 | Connector receives valid broker notice → authenticated local relay → worker HTTPS pull | Actual broker/certificate/relay proof, not mock ACK; connector credentials never shared with worker. |
| AI08 | New applied report then older report; partial rule rejection; same cursor conflicting hash | Per-rule exact revision/hash and authenticated identity checked; UI never promotes “received” to “applied”; older report cannot regress newest valid status. |
| AI09 | Unsupported contract version/capability → diagnostic → compatible worker/config | Persistent blocked reason; last valid rules continue; handshake documents required schema without breaking old strict ingress. |
| AI10 | Expired/revoked certificate, bad trust, missing capability, 400/401/403/429/5xx/timeout | Distinct diagnostic and bounded retry/backoff; no credential leakage; scope denied on every owner endpoint. |
| AI11 | Worker alive but no successful apply → readiness expires → reconnect/apply | Contact, delivery, readiness and application shown separately with timestamps; stale status not silently green. |

## 8. LPR visits and policies

Run LP01–LP06 with each current action: **Denied entry** (`denied_entry`), **Authorized once** (`authorized_once`), **Authorized by manager** (`authorized_by_manager`), **False read** (`false_read`), **Escalated** (`escalated`), **Resolved** (`resolved`). These are visit decisions; do not imply physical gate control or automatic verification of a manager.

| ID | Dynamic sequence and variants | Required oracle / evidence |
|---|---|---|
| LP01 | Open visit → choose each action → inspect confirmation → Cancel → confirm with note | Cancel writes nothing; confirmation identifies visit/plate/action/consequence/scope; exact decision saved with authenticated actor/time/note. |
| LP02 | Double click/conflicting action during pending → success → refresh/new session | Only selected button says Saving; one decision for confirmed action; other controls retain correct labels and safe disabled state. |
| LP03 | Timeout before commit vs response lost after commit → readback → Retry | Same idempotency key for uncertain action; one durable result. A newly confirmed identical action receives a new key/history entry. |
| LP04 | Save succeeds, immediate readback fails → Retry details | “Saved; latest details unavailable”; saved result never relabeled Failed; note/focus retained. |
| LP05 | Ledger disabled/unavailable; notification/Analytics effect unavailable → restart effect worker | Decision durable and successful; no Ledger client/claim/retry/new pending effect when disabled; secondary outcomes truthful and recoverable. |
| LP06 | Crash after effect claim, duplicate effect, concurrent operators, visit deleted/closed during confirmation | Defined receipt/conflict behavior; no lost decisions or duplicate escalation; history ordering and actors valid after restart. |
| LP07 | Create/update/delete future-visit vehicle policy → new matching visit → inspect old visit | Real Mongo upsert succeeds; policy inventory distinct from historical decision; no retroactive gate/action claim. |
| LP08 | Historical entry lacks decision; empty note; long/Arabic note; stale totals | Decision unavailable shown without inference; no substituted note; stale marker and last-updated time, readable retry. |
| LP09 | Evidence None/Processing/Available/Expired/Denied/Missing → owner URL refresh → play | Badge reflects actual metadata/openability; exact clip/time/tenant; refresh expiry once through owner, no unrelated fallback media. |
| LP10 | Assigned operator, viewer and other-site user invoke direct decision/policy routes | Exact grants enforced at backend; no writes or history leakage on denial; keyboard/phone confirmation and focus usable. |

## 9. Notifications: email and WhatsApp

| ID | Dynamic sequence and variants | Required oracle / evidence |
|---|---|---|
| N01 | Known mapped alert → outbox → provider acceptance → callback → UI history | Correct authorized recipients, template fields/site/camera/time/type and channel policy; IDs correlated. Accepted remains distinct from Delivered/Read. |
| N02 | Duplicate alert/effect and retry after ambiguous provider timeout | One logical delivery intent; provider dedupe/reconciliation behavior documented. If exactly-once physical sending cannot be guaranteed by provider, expose uncertainty and block any stronger claim. |
| N03 | 408/429/5xx/transient network vs permanent credential/template/recipient failure | Correct retry/backoff class; bounded attempts and understandable final state; no retry storm. |
| N04 | Valid callback repeated/out of order; late failed vs delivered; unknown message | Stored provider ID and forward transition policy enforced; stale events cannot overwrite newer truth; unknown callback does not create a delivery. |
| N05 | Bad signature/body tamper/wrong phone identity/cross-tenant provider ID | Rejected without state change; raw request body validated as required; secret/body private data absent from logs. |
| N06 | Callback never arrives; provider accepts but handset not reached | Submitted/unknown remains truthful; no invented delivered state. Email transport acceptance likewise not proof of inbox receipt. |
| N07 | Missing/expired/non-JPEG/oversized evidence; provider media upload failure | Defined text/media fallback or explicit failure; no broken attachment presented as successful; no raw private storage URL. |
| N08 | Recipient configuration changes, provider switch, queued old-adapter job, worker crash | Snapshot/routing policy explicit; old job still processable; retry does not fan out to unintended recipients. |
| N09 | Controlled actual email and WhatsApp to designated authorized recipients | Provider reference + authenticated callback where supported + recipient receipt evidence; delivery UI correct. No authorization means Blocked, not simulated Pass. |

## 10. Watchlist

| ID | Dynamic sequence and variants | Required oracle / evidence |
|---|---|---|
| W01 | Create enabled profile with owned image → save/reopen → worker sync | Profile ID/version/image ownership persist; correct tenant/site scope, exact worker applied version. |
| W02 | Positive, no-match, below-threshold and indeterminate controlled results | Only qualifying authorized match produces expected incident/effect; person/camera/time/evidence/type preserved. |
| W03 | Duplicate match and delayed old-version result after profile edit | No duplicate logical incident/delivery; defined version behavior, never use newer identity without provenance. |
| W04 | Edit/disable/delete profile → reconnect worker → attempt old-profile match | Change/withdrawal propagates; no active matching from revoked configuration; historical retention policy explicit. |
| W05 | Invalid image, oversized upload, missing storage object, signed-link expiry, denied site | Validation and owner evidence availability states correct; retry preserves form and scope, no private bytes leaked. |
| W06 | Match detail → Alert → recording → Analytics → report; viewer/second tenant repeat | Same owned records and checked aggregates, denied links/APIs rejected; profile totals distinct from period matches. |

## 11. Recordings and media

| ID | Dynamic sequence and variants | Required oracle / evidence |
|---|---|---|
| V01 | Upload real owned clip through recording owner → index → find exact camera/time | Stored object and owner metadata real; lifecycle processing/ready clear; no assumed readiness from URL assignment. |
| V02 | Play from Recordings, Dashboard detail, Alerts, LPR and Face Search | Same asset/camera/time; decoded frames, ready state and advancing position; event offset within configured tolerance. |
| V03 | Clip outside current list page; list empty but exact linked ID exists → Back | Deep link resolves exact owner ID without changing camera/time filters or substituting first result. |
| V04 | Index partial/pending; missing/corrupt object; decoder/network failure → retry | Honest processing/unavailable state; no endless spinner or false Available; error retry opens same intended asset. |
| V05 | Signed access expires before open and mid-play → owner refresh; revoked permission | Expiry can refresh via media owner; denial cannot bypass through cached/new URL; no raw storage path in UI/log/export. |
| V06 | Range/seek near beginning/end/bucket boundary; overlapping/gapped segments | Correct HTTP/media behavior and selected offset; O2 coverage uses union duration and separate availability. |
| V07 | Wrong tenant/site/camera/object ID, copied link in another session, logged-out user | Backend enforces scope for metadata and byte requests; no cache/key collision leakage. |
| V08 | Phone browser and affected native player background/foreground, orientation, slow network | Real playback/resume and accessible controls; report device/browser evidence separately. |

## 12. Face Search / Forensics

| ID | Dynamic sequence and variants | Required oracle / evidence |
|---|---|---|
| F01 | Submit valid owned image/search interval/site → owner creates job → controlled worker claims | Real owner authorization/assignment; durable job and correlation; enabled flag alone insufficient. |
| F02 | Partial results → more partial → final; empty final; worker error | State/progress and evidence accurate; no duplicate rows or disappearance of prior valid results without reason. |
| F03 | Cancel before claim, while processing, race with final; late result after cancel | Defined terminal state wins; no resurrected cancelled job or unauthorized storage/application. |
| F04 | Retry failed job; double submit; duplicate/out-of-order result; worker restart | Stable attempt/job identity policy, no duplicate effects; resumable claim/result contract proven. |
| F05 | Wrong tenant/site/service client; expired result URL; job permission revoked mid-run | Owner verifies both job and evidence scope; readable denied/expired states, no media leak. |
| F06 | Search result → exact frame/recording → Alert/context → report outcome | Correct owned clip/offset, result/job lineage, aggregate outcomes and return navigation. No claim of recognition accuracy from synthetic worker results. |

## 13. Analytics

| ID | Dynamic sequence and variants | Required oracle / evidence |
|---|---|---|
| A01 | Replay O1 → Alerts/Analytics/Dashboard at identical filters → compare members | Incidents/detections/new/continuing measured separately; selected detection-event interval and scope identical. |
| A02 | Known measured people/occupancy/crossings/dwell/restricted/queue/crowd/hot-cold/trends → query each widget | Independent O3 oracle and units; no invented physical density, last measurement freshness shown. |
| A03 | Camera → floor → site → All-sites; custom Alert Types, geometry/calibration versions, disabled camera | Exact membership/aggregation per metric; no duplicated rollup or omitted valid entry path. |
| A04 | Owner success returns empty; owner returns partial; owner unavailable; secondary copy non-empty | Empty remains zero/empty; failure/partial explicit; stale secondary counts never silently replace authoritative empty data. |
| A05 | Late/duplicate/corrected/deleted source event → restart/recompute → compare frozen interval | Supported correction semantics applied once; unsupported correction rejected clearly; no ad hoc manual database rewrite. |
| A06 | Interval endpoints, site timezone midnight, DST if supported, arrival/event disagreement | Contract-defined period boundaries; timezone labels and report values agree; no accidental double count at adjacent windows. |
| A07 | Stream stops → reload → reconnect; missing source/camera; no events vs unknown source | Last value and data-through retained truthfully; stale/partial/no-data distinct; reset does not manufacture zero. |
| A08 | Empty allowed camera set; other-site guessed filters; cross-tenant cache request/socket | Empty authorization means no data, never unrestricted query; no cached metric leakage. |
| A09 | LPR visits/policies/decisions, Watchlist matches, forensics outcomes and delivery aggregates | Metric owner and period semantics documented; figures match their original screens and report facts. |
| A10 | Filters/time period changed quickly with in-flight requests; phone/RTL and keyboard | Late response cannot repaint new scope; all controls usable; drilldown returns to same view. |

## 14. Reports

| ID | Dynamic sequence and variants | Required oracle / evidence |
|---|---|---|
| R01 | Choose tenant/site/period/timezone → preview data + HTML → generate → new source event arrives | Both preview parts and generation share explicit frozen run/facts; later source changes do not silently alter the saved run. New refresh creates a new visible run. |
| R02 | Double generate, response lost, delayed retry, crash after frozen save before artifact | Same logical idempotency key replays fixed scope/run/receipt; moving Date.now window cannot create conflict or duplicate report. |
| R03 | Preview → stored PDF → downloaded PDF → emailed artifact → reopen history | Same run ID, scope, interval and exact metric values. Persist artifact object identity/digest; stored PDF, download and captured outbound attachment for that artifact have identical hashes. HTML vs PDF uses semantic equality; delivery trace real, not canned URL/sent state. |
| R04 | Supply LPR visits + policy inventory/hits + all six decisions | Separate checked facts with clear temporal basis; counts/actors aggregate safely; no inferred decision or physical gate state. |
| R05 | Supply Watchlist profile inventory/changes + matches; Forensics job outcomes | Profiles distinct from matches; current inventory versus period activity labeled; no identifying images/PII in aggregate facts. |
| R06 | Supply overlapping/gapped/unavailable recordings (O2) | Coverage and availability source-backed; segment count cannot stand in for duration/playability. |
| R07 | Camera snapshot now differs from health during period; complete/partial owners with positive counts | Time basis honest; recordCount>0 alone never proves completeness; each claim carries actual supporting evidence/freshness. |
| R08 | Missing owner, valid zero, stale owner, unsupported metric, partial retained history | Unavailable/Partial/Stale/zero clearly different; no invented totals; UI and PDF warnings identical. |
| R09 | Inspect every metric's audit envelope | Metric key/value/unit, authorized scope, interval/timezone, owner/version/watermark, calculatedAt/dataThrough, completeness, estimation method, evidence ref present or explicit unsupported reason. Capture time is not data-through time. |
| R10 | Hourly/daily bucket updates, duplicates, late events, corrections, dimension changes, source contract bump | Correct delta/recompute by metric family; watermark/dedupe retained; bounded snapshot repairs gaps; no blanket additive gauge/coverage math. |
| R11 | Shadow read legacy and owner → reconcile per metric/scope → switch owner → rollback | Named divergence table; equal semantics agree; approved corrected semantics documented; output source explicit; legacy data preserved. |
| R12 | Concurrent scheduler claims, manual/scheduled same period, restart after claim/send | Defined idempotency key per logical run; one artifact/effect per intended run; dead claims recover without duplication. |
| R13 | No recipient, recipient revoked/changed before send, wrong-site recipient, provider retry | Scope rechecked per contract; no unintended destination; delivery state independent from generation success. |
| R14 | Expired artifact URL → refresh; missing stored artifact; cross-tenant download; old report version | Authorized owner refresh and safe error; generated history still readable; no raw storage URL exposure. |
| R15 | Source text includes instructions, fabricated-number demand; AI timeout/invalid output/Arabic mismatch | Model receives only scoped frozen checked facts, never controls totals. Validate output or deterministic fallback; prompt instructions alone not proof against invented prose. |
| R16 | Deterministic report with AI off → AI on with same facts → compare authoritative numbers | Exact numbers unchanged; unsupported causal claims/forecasts rejected or omitted; deterministic usable fallback. |
| R17 | Insufficient/incomplete forecast history; sufficient seasonal golden data with held-out evaluation | Explicit Forecast unavailable reason when inadequate; otherwise stored method/training range/error/horizon/interval/quality. Time-ordered backtest, no leakage, accepted error baseline before display. |
| R18 | Phone/RTL/long names/200% zoom/keyboard, screen reader, multi-page PDF | Scope, freshness, warnings, tables and download/send actions readable; PDF headings/page breaks and font glyphs usable. |

## 15. Permissions and shared user experience

| ID | Dynamic sequence and variants | Required oracle / evidence |
|---|---|---|
| P01 | Each real role opens sidebar, direct URL and read/write API for every applicable discipline | Expected grants from real IAM configuration; exact 2xx/denial status and schema; an authorized 403 fails, not “below 500 passes”. |
| P02 | Assigned-site role guesses other-site/tenant IDs for rules/visits/jobs/media/reports; empty camera set | No record, count, cache or error detail leakage; all forbidden writes leave owner state unchanged. |
| P03 | Session expires/role revoked during edit, save, publish, download and socket stream | Clear auth recovery; stale grant cannot complete forbidden action; preserved recoverable draft, no duplicate resubmission. |
| P04 | Machine certificate calls human action; human session attempts machine intake; revoked machine association | Separate authentication/capability systems remain enforced; no credential interchange shortcut in test harness. |
| P05 | Keyboard/screen-reader journey through each changed confirmation/settings/detail panel | Labels, focus order/return, error announcement, status changes and visible actions work; automated accessibility scan plus observed task completion. |
| P06 | Multiple tabs, rapid scope switching, long content, RTL, zoom and phone touch | No stale-response cross-scope overwrite; no hidden primary action; consistent empty/loading/error/retry language and navigation. |

## 16. Connected runs and fault campaigns

| ID | Full sequence | Completion evidence |
|---|---|---|
| C01 | Create types → empty-camera Drawing → shared geometry/two rules → draft reload → publish → worker HTTPS apply → O1 → Alerts/detail/media → sandbox delivery → Analytics → frozen report | Single manifest proves all IDs/versions, independent counts, report values and scope. No mocked product response anywhere in path. |
| C02 | C01 with connection loss after publish commit, worker offline/reconnect, duplicate ingress and delayed callbacks | Last valid revision remains active; one logical event/effect; truthful partial/stale/unknown states; final owner/UI/report reconciliation. |
| C03 | LPR known visit → six decisions and policy lifecycle → effects failure/restart → clip handoff → Analytics → report | Decision/policy distinction, durable history, secondary-delivery truth and per-fact audit match across screens. |
| C04 | Watchlist create → sync → match/non-match → incident/media/delivery → edit/disable → late result → report | Versioned profile scope, single qualifying outcome, no revoked config use, correct profiles/matches facts. |
| C05 | Real clip ingest → index → Face Search job → partial/final/cancel/retry → exact playback → report | Same owned media bytes/offset; job/attempt lifecycle and availability/coverage figures agree. |
| C06 | C01–C05 permitted/denied portions by role, second tenant, phone/Arabic and affected native consumer | Explicit expanded coverage set; no administrator reused as viewer; device-specific results separate from responsive web. |
| C07 | Concurrent editors/schedulers plus process crash at commit/claim boundary; narrow rollback/redeploy | No partial revision, lost decision, double delivery or unreadable report; exact compatibility evidence. |
| C08 | Bounded repeat/soak across sync, outbox, playback and report schedules using isolated run data | Track failure rate, duplicate/lost IDs, backlog recovery and latency against predeclared SLOs; resource health supplemental. Stop criteria and cleanup explicit. |

Fault campaigns run incrementally on local real dependencies first. Staging faults use supported test/sandbox controls and canonical deployment mechanisms only; no ad hoc pod/process killing or direct Kubernetes mutation. When a failure cannot safely be injected in staging, record the local owner-level proof and narrower staging claim instead of pretending the failure case ran there.

## 17. Coverage completion and ranking

Run core normal flows first to identify blocked prerequisites, then alternate and negative transitions, then connected/restart/cross-role combinations. This is an execution order, not permission to stop after the happy path.

For each discipline publish: required scenario families, expanded cases, pass/fail/blocked/not-run counts, exact tested revision and highest proven layer. A pass percentage excludes no mandatory missing case from its denominator. Product acceptance requires every hard-gate scenario and every original requirement satisfied; broader test volume cannot compensate for one unproven critical journey.

Use [JEV-ORCHESTRATION-PLAN.md](./JEV-ORCHESTRATION-PLAN.md): tools validate deterministic outcomes; Jev classifies proof scope, identifies uncovered transitions and ranks the most consequential unresolved scenarios from bounded observations. Astra-medium reviews new contracts, consequential/escalated work and release integration instead of repeating a full review for every approved low-risk packet. Executors repair and rerun affected cases. Required tests and independent acceptance remain mandatory. Re-rank on new evidence, not every line edit. Keep original failing traces and prior rankings so “fixed” means demonstrated behavioral change.
