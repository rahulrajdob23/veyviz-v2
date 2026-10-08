<!-- /autoplan restore point: "C:\\Users\\rahul\\.codex\\visualizations\\2026\\09\\26\\01a0def6-b8a4-7713-8fcc-155b764d4c74\\VEYVIZ-CONNECTED-WORKFLOW-FIX-PLAN.restore.md" -->
# Veyviz Connected Workflow Fix Plan

## Implementation plan

### Goal and acceptance outcome

Make the operator journey consistent from Drawing through AI processing, Alerts, notifications, Analytics, LPR, Watchlist, Recordings, and face search. A saved choice must survive publishing, remote AI synchronization, incident creation, navigation, refresh, and retries. The same incident must produce the same count in Alerts and Analytics. An unavailable optional service must never turn a successfully saved operator decision into a failed action.

The release is accepted only after the feature-specific staging journeys pass on `veyviz-staging`; local unit or mocked browser checks alone are insufficient.

### Revision 136 baseline

Preserve these merged capabilities instead of rebuilding them:

- Alerts now groups repeated detections into incidents with a two-minute quiet window, exposes incident history and shared incident summaries, and uses the external camera identifier for camera counts.
- Dashboard and Alerts reuse the incident data, and camera cards can show active incident counts for the site's reporting day. This camera-card value is not the same metric as Analytics' selected-period queue incidents.
- Meta WhatsApp Cloud API delivery and staging configuration exist. Remaining work is live delivery acceptance, failure-state proof, and safe rollback of queued provider-specific jobs.
- These changes do not repair Analytics' separate alert collection, the first-match queue/crowd evaluator, Drawing taxonomy selection, MQTT synchronization, LPR's Ledger coupling, face-search owner adapters, Alerts URL persistence, or the desktop sidebar backdrop present on the merged target ref.
- Dashboard currently mixes two alert units. On staging, **System Alerts** showed 309 while the side panel showed 27 grouped incidents. The card and floor badges use raw critical/high alert rows from `/api/alerts/stats`; the side panel uses grouped incidents. Clicking the card added `severity=critical,high`, so Alerts showed only four qualifying incidents while Category still displayed All.

### Current incident-reconciliation release

- Implemented without changing AI ingestion, notification routing, detection IDs, or the two-minute incident grouping writer.
- Added an explicit grouped-incident view to Alerts statistics. Its response names the metric, time basis, grouped incident total, raw detection total, newly opened incidents, continuing incidents, open incidents, completeness, breakdowns, and drill-down items.
- Changed Analytics queue figures to read that Alerts-owned grouped view. The screen now says **Queue incidents** and shows raw detections separately.
- Changed Dashboard **System Alerts** to **System Incidents**, removed the hidden critical/high restriction from its click-through, and sends the same detection-event time basis to Alerts so the destination list uses the same membership rule.
- Kept the old Analytics copy writer in place for rollback safety. It is no longer the authority for the corrected incident count and can be removed in a later cleanup after caller inventory.

### 1. Drawing rule names and Alert Type mapping

- Keep the free-text field but relabel it **Rule name**. It remains a human description such as “Main gate evening queue.” Do not reinterpret existing text as an Alert Type key.
- Add an **Alert Type** selector beside every alert-producing condition. Load the current tenant’s enabled Alert Types, group them as Operational and Suspicious, and show severity and delivery channels in the option summary. Counting-only rules do not require an Alert Type.
- Order the editor as Rule name → condition/threshold → Alert Type → schedule. Loading taxonomy disables selection and publishing; failure shows Retry; no enabled types links to Settings. Never auto-select the first type. Keep a now-invalid saved selection visible with the reason it blocks publishing.
- Use the existing stable `alertTypeKey`, not the display name, as the stored reference. Reuse the existing Drawing rule activation route and its tenant, enabled-state, and camera-scope validation. Do not add a second taxonomy store to Topology.
- Represent queue depth and crowd occupancy as two independent rules over the same geometry. Each rule receives its own `ruleId`, limit, schedule, episode policy, and `alertTypeKey`. Alert Type supplies category, severity, and notification settings; retain a legacy criteria severity only as a migration fallback. The existing `ruleId` is the condition identity; do not add a second `conditionId`.
- The Drawing editor currently saves the older `AiRuleCriteria` object. Update its save/publish adapter to create or revise the corresponding Drawing V2 rule records and include their resolved condition and Alert Type mapping in the published topology projection consumed by AI. Preserve the older criteria read path during migration, but stop treating its hardwired type names as the source for newly saved rules.
- Existing rules continue using an explicit legacy mapping until an operator edits them. Publishing freezes the selected key in that rule revision. Renaming an Alert Type display label remains safe; disabling or deleting a referenced type is refused or requires the rule to be remapped first.
- Publish all rules for one Drawing revision atomically from the operator’s point of view. If either queue/crowd rule or Alert Type validation fails, keep the last complete published revision active and show the draft error; AI must never receive half of the intended pair.
- Show the selected Alert Type, category, limit, schedule, published version, AI-applied version, and readiness per rule in the Drawing review panel. Use separate persistent states: **Draft saved**, **Published · version N**, and **AI applied · version N**.

Public contract changes:

- The published rule/criteria projection exposes the existing `alertTypeKey` for each independent rule.
- Preserve the current accepted AI event contract in this release. Recent stored staging replay events contain `eventId`, `ruleId`, `criteriaRevisionId`, `criteriaHash`, `calibrationVersion`, `topologyCursor`, observed values, and `sourceMessageId`; they do **not** contain `observationId`. The strict AI-measurement route would currently reject an extra `observationId` field. Making it mandatory therefore requires a separately versioned AI and Hub rollout, not a backward-incompatible change inside this incident-count fix.
- A future version may add optional `observationId` after raw sender payload capture and a compatibility period. AI still must not choose the final Alert Type: Hub resolves the immutable published rule's `alertTypeKey` and derives severity and recipients.
- Alert creation resolves `alertTypeKey` against Alerts-owned taxonomy and derives category/severity/recipients from the saved configuration.

### 2. Multiple conditions in one source observation

- Do not change the working AI ingress or incident identity as part of the Analytics reconciliation. The currently observed event already identifies one rule with `eventId`, `ruleId`, revision, hash, calibration version, topology cursor, and values. Hub evaluates that named rule and must never guess a sibling rule from geometry.
- Product rule: one source observation may qualify more than one rule. Queue depth 12 against 10 and crowd occupancy 18 against 15 produces two deduplicated rule detections. Each detection opens or updates that rule's grouped incident. Repeated same-rule readings inside the two-minute quiet window update the existing incident rather than increasing the incident total.
- Preserve current detection idempotency: tenant plus the explicit alert/event ID. On the strict rule-measurement route that alert identity is derived from `eventId`. Preserve grouped-incident identity based on tenant, site, camera, rule, rule revision, geometry or zone, and subject. The two-minute quiet window does not use `observationId`, so this release does not alter grouping behavior.
- Design a future multi-rule contract separately. If `observationId` is later added, accept it as an optional versioned field first, dual-read it without changing existing IDs, prove retry/replay behavior, then consider tenant + observation + rule as the next contract's idempotency key.
- Keep episode suppression, schedules, and alert-type delivery rules per condition. Do not merge two conditions merely because they use the same Alert Type.

### 3. AI service synchronization without an inbound AI address

The existing architecture already supports AI-initiated HTTPS, but snapshot watermark consistency and cursor-expiry behavior still need implementation:

1. AI authenticates as a scoped service client and pulls `GET /api/topology/snapshot` on first start or when Hub explicitly reports that its cursor can no longer continue. Make snapshot data and its returned watermark one consistent state; events after that watermark must remain replayable without gaps.
2. AI pulls `GET /api/topology/changes?after=<cursor>` for later changes using `topology.sync.read`.
3. Treat cursors as opaque client values even though the current Topology implementation uses numeric strings. Add a defined cursor-expired response and snapshot fallback; today Topology only rejects malformed cursors and has no expiry response.
4. AI stores a **last received cursor** separately from the **last applied configuration revision**. A rejected revision is retained with its error while the worker can still fetch a later correction; the last valid configuration remains active.
5. AI posts the exact applied version, rule hashes, per-rule status, errors, worker identity, and observation time to `POST /api/topology/calibration-readiness` using `topology.calibration_readiness.write`. Attribute the report to the authenticated service client; submitted worker names are descriptive metadata.
6. AI sends one event per published rule through the existing authenticated machine intake, carrying the currently supported stable `eventId`, rule ID, revision, hash, calibration version, topology cursor, and values. Hub validates tenant, camera scope, published revision, exact rule, and hashes before evaluating it. Add `observationId` only through a later versioned compatibility rollout.

Implement MQTT only as a small wake-up signal. Reuse `libs/contracts/src/ai-wakeup-v1.ts`, which is currently marked `TARGET_NOT_DEPLOYED`:

- Hub publishes `ai.sync.changed` to `tenants/{tenantId}/agents/{connectorAgentId}/ai-notices/{serviceClientId}` with QoS 1, retain false, maximum 2 KB, expiry, association version, and family `topology`, `watchlist`, or `observation_configuration`.
- The MQTT payload contains no rules, media, credentials, arbitrary URL, or executable instruction. It only tells AI to call the existing HTTPS API.
- The existing broker contract authorizes the connector identity, not the HTTPS service-client identity, to subscribe. Keep the connector’s MQTT certificate with the connector and use the existing authenticated local-relay manifest to notify the AI worker through a named pipe, Unix socket, or authenticated loopback. Do not share connector credentials with the worker or silently grant the service client broker access.
- The external connector/worker installation makes outbound MQTT and HTTPS connections. Hub never needs to open a connection to the AI machine or know a public AI IP.
- Broker ACLs allow the Hub publisher to publish only approved topics and the connector identity to subscribe only to its current tenant/agent topic. Revoke or rotate the association version to invalidate old notices.
- On startup/reconnect, AI always pulls from its last received cursor even if no MQTT message arrives. Coalesce repeated notices and run a bounded periodic recovery poll so a missed notice cannot permanently stall synchronization.
- MQTT delivery means “wake-up delivered,” not “configuration applied.” Operator readiness separately reports Hub-published version, AI-applied version, last AI contact, last result, evidence status, and per-rule errors. Use **Partial** when some rules fail and **Stale · last confirmed <time>** when freshness expires. An older acknowledgement must never overwrite the status of a newer version.
- Add a contract-version handshake to onboarding/diagnostics. Publish required rule fields only to a compatible worker. Unsupported schema or rule capability keeps the last valid configuration active and creates a persistent blocked readiness reason.

Machine onboarding must document the complete developer journey: local key/CSR creation, one-time bootstrap exchange, issued certificate storage, least-privilege capabilities, association with tenant/connector/installation, advertised endpoints, diagnostic checks, rotation, revocation, and expiry. Errors must distinguish TLS trust/certificate failure, 401/403 permission or scope denial, 400 schema/cursor error, 429/backoff, temporary network/5xx, unsupported configuration, and MQTT-unavailable HTTPS recovery mode.

### 4. Alerts and Analytics incident-count ownership

Confirmed design cause: Alerts and Analytics read different alert stores after revision 136. Alerts is the complete owner used by the Alerts screen and by grouping; Analytics depended on a second copy that some valid alert entry paths never created. That allowed Alerts to show incidents while Analytics reported zero. The fix removes that split for incident metrics: Analytics asks Alerts for the grouped incidents instead of counting its own incomplete copy.

- Alerts is the only owner of incident records and incident counts. Its grouped aggregation applies tenant and authorized-camera scope plus site, floor, agent, camera, zone, rule intent, rule ID, geometry, calibration version, Alert Type, status, and time filters. An empty authorized-camera set means no results, never unrestricted results.
- The Analytics queue panel calls that Alerts aggregation. Analytics keeps measurements, occupancy, crossings, dwell facts, and trends; it no longer treats its secondary alert copy as the authority for incident totals.
- Define the selected-period metric in ordinary language: an incident is included when at least one of its detections occurred inside the selected period. Return `timeBasis: detection_event_time` so the Dashboard/Analytics link opens the same members in Alerts. Also return how many were newly opened during the period and how many were already open and continued into it.
- Use condition identity for queue/crowd classification, with an explicit legacy-type mapping for old incidents. A custom Alert Type selected for a queue condition remains a queue incident in Analytics.
- Label the operator metric **Queue incidents** and define it in the UI. Keep three different things separate: grouped incidents, raw detections within those incidents, and the measured queue length. Repeated detections inside one incident increase only the detections number. Link to Alerts with the identical time basis and scope.

No historical Analytics copy backfill is needed because Alerts already owns the incidents. Keep the old write path unchanged during this safe release; remove it only in a later cleanup after every caller has been inventoried and staging has reconciled across a frozen interval.

Keep camera-card semantics separate: it counts active incidents observed during the site's configured reporting day and may use `lastSeenAt`; Analytics counts incidents first seen in its selected interval. Compare the two only when status, interval, timezone, and scope are deliberately aligned.

### 5. LPR Visit Inspector without Operations Ledger

Reuse LPR’s current durable decision record, idempotency key, principal validation, receipt, and history. Remove Operations Ledger from the synchronous request path:

- Add an explicit deployment capability `LPR_OPERATIONS_LEDGER_ENABLED`, default false while Operations Ledger is not being rolled out. Apply it to fresh decisions, historical receipt replay, background effect processing, and client initialization. When false, do not create the client, claim or retry `ledgerDelivery`, call it, or report a new pending Ledger effect. Leave existing pending Ledger effects inactive; do not backfill or replay them in this release.
- Return success immediately after the LPR decision is durably stored and can be read back. A disabled optional Ledger is not an error.
- Send escalation notification intent and Analytics summary through LPR-owned durable effects/outbox with retry. Delivery failure is shown as a secondary delivery status and cannot erase or fail the saved decision. Recover effects left in `processing` after a crash.
- Add one confirmation dialog showing visit/plate, selected decision, consequence, scope, and optional note. Cancel writes nothing. Start the pending state only after confirmation, return focus correctly, and clearly separate this current-visit decision from a future-visit vehicle policy.
- Preserve one idempotency key across ambiguous timeout and retry. After a timeout, read the visit before enabling resubmission; if the decision exists, show it as saved. A newly confirmed operator action receives a new key even when its decision and note match an earlier action.
- Track the pending decision value in the UI rather than one boolean. Only the selected button says Saving; conflicting controls disable without changing their labels. On failure, keep notes and focus, show a readable cause, and offer Retry. On success, refresh and display decision, actor, time, note, and delivery state from backend readback. Do not substitute the decision label as the operator’s note.
- If the durable save succeeds but immediate readback fails, show **Saved; latest details unavailable** with Retry. Never turn the saved result back into Failed. If both save and readback are uncertain after timeout, retain the pending action and same idempotency key.
- Records that lack a historical decision value display **Decision unavailable**. Do not infer a value from a generic operator action.
- Evidence badges come from actual snapshot/recording references plus successful media availability metadata. Use the explicit states **None**, **Processing**, **Available**, **Link expired**, **Access denied**, and **Unavailable**. Refresh an expired signed URL through the media owner before declaring the evidence unavailable.
- Retain stale totals during network loss but add **Last updated <time>**, a stale marker, and Retry.
- Keep policy actions separate from physical gate control. “Allow future visits” must not imply that the current gate was opened.
- Include the already identified Mongo fix for vehicle-policy upsert: never update `createdBy` in both `$set` and `$setOnInsert`; cover it with a real Mongo integration check.

### 6. Meta WhatsApp delivery proof

- Keep the revision 136 Meta adapter, JPEG validation, media upload, approved template, provider-specific outbox jobs, and retry classification.
- Treat the synchronous Meta response as **Accepted by Meta**, not delivered to the phone. Persist its provider message ID on the existing delivery attempt.
- Add the Meta status callback on the Alerts owner if delivered/failed/read truth is required in product UI. Verify Meta challenge requests and `X-Hub-Signature-256`, resolve the tenant from the configured phone-number identity, and update the matching provider message ID monotonically through accepted, sent, delivered, read, or failed. Reject unsigned, replayed, unknown-tenant, and unknown-message callbacks without exposing recipient data.
- Show separate **Submitted**, **Delivered**, and **Failed** states with provider time and readable failure reason. An absent callback remains Submitted/unknown, never Delivered.
- Controlled staging proof sends one alert to the authorized test recipient. Capture alert ID, incident ID, delivery job ID, provider message ID, submission result, callback result when available, and final UI state. Do not send bulk messages.
- Exercise missing/expired/non-JPEG/oversized snapshots, invalid credentials/template, 408/429/5xx retry, ambiguous timeout, duplicate callback, and provider switch with queued Meta jobs.

### 7. Watchlist, Recordings, and face-search acceptance harness

Create a small, reusable staging test pack with one test site, one authorized camera, short owned synthetic media, two consented synthetic faces, fixed timestamps, and bounded test notification recipients. Give every fixture a run ID and cleanup record.

- **Watchlist:** create an enabled profile and reference image; verify AI sync; submit positive, non-match, below-threshold, and duplicate match results; verify person, camera, time, evidence, configured Alert Type, single notification, disable behavior, edit/delete synchronization, and tenant isolation.
- **Recordings:** ingest a real short playable clip through the supported recording owner upload/index route; find it by site/camera/time; open the same clip from Recordings, Dashboard alert, Alerts detail, and LPR; verify signed-access expiry, denied access, missing upload, partial indexing, and absence of raw bucket URLs. Reuse the merged incident evidence selector and history rather than adding a second evidence renderer.
- **Face search:** index the known faces; submit a real search job; let the controlled AI simulator consume it and return partial, final, no-match, and error results; verify pending, complete, cancelled, retry, permissions, source camera/time, evidence, and recording handoff.
- Before that face-search journey can pass, replace the current unconfigured Forensics AI job-source and result adapters with owner-backed authorization and result application. Enabling the AI inbox flag alone still returns 503 and is not acceptance.
- Separate workflow acceptance from model-accuracy benchmarking. Simulated AI can prove contracts, storage, UI, retries, and permissions; it cannot prove recognition accuracy.

### 8. Operator UI fixes

- **Dashboard System Alerts count and navigation:** use grouped incident totals from Alerts owner for the card, header alert summary, and floor badges. The card represents all incidents first seen during the displayed reporting day across every severity and category. Repeated detections inside an incident do not increase this number. Show a separate severity breakdown rather than replacing the total with a critical/high raw-row count. Use the selected site's reporting timezone; for All sites, use the timezone displayed in the Dashboard header and label the interval.
- Build the System Alerts destination from the exact same tenant/site/camera/time scope and incident semantics. Clicking the card opens Alerts with the reporting-day `from` and `to`, category All, and no severity restriction. The destination total must equal the card total before pagination. Do not derive the card from the number of rows loaded into the side panel because that list has a limit.
- Keep Category and Severity independent but make the active result scope explicit. **All categories** must never imply all severities when severity filters are active. Show a persistent summary such as “Today · All categories · High + Critical” whenever filters narrow the result. Dashboard links that intentionally narrow results must use a specific label such as **High-priority incidents**, but the System Alerts card defined here does not narrow them.
- **Dashboard alert overflow:** fix wrapping in the merged shared `IncidentSummaryDetails` component and its parent layouts so Dashboard and Alerts stay consistent. Add `min-w-0`, use `minmax(0,1fr)` for flexible grid columns, and apply `overflow-wrap:anywhere` to long names, IDs, URLs, payloads, and badges. Keep close and primary actions reachable; do not hide content as the fix. Clamp only list previews. Verify 320, 375, 768, and 1280 px widths, 200% zoom, long translations, untranslated IDs, RTL, nested evidence dialogs, keyboard open/close, focus return, and no page-level horizontal scroll.
- **Alerts filter persistence:** make category, site, camera, type, severity, time range, search, sort, and page URL query state. Filter changes reset pagination. Back, forward, reload, and links restore it. When returning through ordinary sidebar navigation, restore the last Alerts URL for the current tenant and browser session only if there is no explicit incoming filter. Reset clears both the URL and saved state; tenant change/logout clears the tenant-scoped state. Invalid or unauthorized camera filters show a clear invalid selection instead of silently expanding to all cameras.
- **LPR pending and stale states:** implement the per-action progress, readback, last-success time, stale label, and retry behavior described above, including phone-sized visit cards that keep camera, time, state, and primary actions visible.
- Use semantic dialog titles, labelled selectors, keyboard operation, visible focus, errors associated with their inputs, `aria-live` status updates, and text alongside color. Toasts supplement persistent state; they are never the only record of success or failure.

### 9. Reapply the sidebar obstruction fix to the merged target

Revision 136's merged target ref contains the blocking backdrop again. Apply the narrow correction to that ref:

- In `apps/web/components/layout/app-shell.tsx`, remove only the conditional full-screen sibling backdrop rendered when the desktop sidebar expands: the `fixed inset-0 z-30 2xl:hidden` div between the sidebar and page content. It was invisible but intercepted clicks after navigation.
- Preserve mouse-leave collapse, the actual sidebar, the mobile drawer, focus behavior, and accessibility labels.
- Port the focused AppShell assertion that the blocking backdrop is absent and the responsive browser test that expands/navigates and clicks page content on the first attempt.
- Verify below and above the responsive breakpoints, including 1366 and 1536 px: open the sidebar, navigate Alerts to Analytics, click Last 7 days, and confirm there is no full-screen invisible hit target.
- Do not transplant unrelated files from commit `264127fe90438612e11d09a37036f9e6bd4bdcd4`.

### 10. Test and rollout order

0. Freeze revision 136 as the baseline and regression-check incident grouping, shared summaries, external camera-ID counts, and Meta adapter wiring before changing consumers.
1. Release the isolated operator-shell fixes first: sidebar replication, Dashboard System Alerts count/navigation, alert overflow, filter persistence, LPR Ledger decoupling, decision confirmation/state/readback, policy save, and stale/evidence truth.
2. Extend Alerts-owned incident aggregation and reconcile it against the old Analytics count for a frozen interval before removing the old read and second-write paths.
3. Release Drawing rule-to-Alert-Type mapping, independent queue/crowd rules, atomic publication, and backward-compatible consumers; then enable outbound AI synchronization and MQTT wake-up.
4. Run the combined Watchlist, recording, face-search, notification, and connected Drawing-to-Analytics acceptance pack, then declare the overall product journey accepted.

Release gates:

- Drawing publishes selected configured Alert Types and AI reports the exact applied version.
- One source observation creates one deduplicated detection per qualifying independent rule. Each detection opens or updates the correct grouped incident; repeated same-rule detections inside the quiet window do not inflate incident totals.
- Alerts and Analytics reconcile exactly when the same tenant, camera scope, filters, and detection-event interval are used. This is a grouped incident count, not the number of detections or measurements. The response reports the raw detections separately and distinguishes incidents opened during the interval from older incidents that continued into it.
- All six LPR decisions save and read back with Operations Ledger absent.
- Watchlist, recording playback, and face-search journeys use real owner storage and controlled AI responses.
- Meta WhatsApp proves accepted submission and, where Meta status callbacks are available, delivered or failed outcome for one controlled recipient. Missing, expired, non-JPEG, or oversized evidence; invalid credentials/template; 408/429/5xx retry; and ambiguous timeout all produce truthful delivery state without bulk sends.
- Alert text never escapes the fly-in; Alerts filters survive navigation; stale data is labelled; sidebar content is clickable on the first attempt.
- With a fixture containing medium Operational, medium Suspicious, high Suspicious, and repeated detections, System Alerts counts three grouped incidents. Clicking it opens the same three incidents with Category All and no severity selection; pagination, refresh, back/forward, and site switching preserve the same scope.
- Runtime smoke, authentication entry, protected-route matrix, tenant isolation, and relevant service checks pass on `veyviz-staging`.

### Assumptions and deliberate exclusions

- Implementation starts from a clean worktree at merged commit `eadb4096a193e0832fb54d895d244e1822ce5eb4` or its successor. The current checkout is behind the remote and contains unrelated uncommitted work; do not overwrite or fold those edits into this program.
- Operations Ledger remains disabled and unrequired for this release; its future replay integration is outside this plan.
- MQTT carries wake-up notices only. Authoritative configuration and results continue over authenticated HTTPS.
- The direct-alert route’s unverified claimed Drawing rule remains a backlog item as previously agreed.
- “What to do next” recommendations in alert details and public Acknowledge/Resolve actions remain outside this release.
- Real AI accuracy measurement is a separate benchmark; this plan proves the product workflow with controlled inputs.
- Deploy compatible Hub readers/validators and owner adapters before upgrading workers. Prove HTTPS recovery before enabling MQTT wake-up. Roll back MQTT by disabling wake publishing while keeping HTTPS polling; roll back configuration by publishing the last valid content as a new revision rather than decrementing cursors or rewriting history.
- Meta rollback must keep the Meta adapter available until persisted Meta jobs finish or are explicitly migrated; switching the active provider must not strand provider-specific queued jobs.

## Review record

Autoplan review in progress.

<!-- autoplan-accepted:ceo -->
- Define queue Analytics as grouped incidents observed within the same selected detection-event interval and identical scope, with new, continuing, and raw-detection figures reported separately.
- Reuse the Drawing V2 one-rule-to-zero-or-one-Alert-Type contract; queue and crowd are independent rules over a shared published measurement binding.
- Keep the last complete published revision active if a multi-rule update fails.
- Disable Operations Ledger on fresh, replay, background, and client-initialization paths; leave historical pending deliveries inactive.
- Confirm an LPR visit decision before submit, preserve an idempotency key for retry, and allocate a new key for a newly confirmed action.
- Represent saved-but-readback-unavailable, media processing/expired/denied, and stale AI readiness explicitly.
- Release isolated operator and LPR fixes before incident ownership, Drawing/AI synchronization, and the final connected acceptance pack.
<!-- /autoplan-accepted:ceo -->

<!-- autoplan-accepted:design -->
- Order Drawing fields by operator intent and specify taxonomy loading, empty, invalid and retry states without automatic selection.
- Show draft, published, AI-applied, partial and stale readiness as separate timestamped states.
- Name incident, detection and measured-value metrics separately and link Analytics to the equivalent Alerts scope.
- Confirm LPR decisions before submit; expose confirming, saving, unknown, saved, saved/readback-unavailable and rejected states with persistent feedback.
- Derive evidence badges from actual availability and distinguish none, processing, available, expired, denied and unavailable.
- Fix the full Dashboard fly-in content chain for wrap, zoom, RTL, keyboard and focus behavior.
- Make Alerts URL state authoritative, with explicit rules for sidebar restore, deep links, reset, history, pagination, tenant switch and invalid camera scope.
- Preserve the narrow desktop sidebar fix and the mobile modal overlay.
<!-- /autoplan-accepted:design -->

<!-- autoplan-accepted:dx -->
- Keep MQTT subscription on the connector identity and relay locally to the AI worker; do not share connector credentials or silently expand broker principals.
- Make snapshot plus watermark consistent, define cursor expiry and snapshot fallback, and keep received cursor separate from applied revision.
- Add service-client onboarding, least-privilege capability, contract-version, certificate lifecycle and actionable error documentation.
- Bind readiness to authenticated identity and camera scope; worker names remain descriptive metadata.
- Wire Forensics AI job authorization and result application to the real owner before claiming face-search acceptance.
- Roll out compatible Hub readers and owner adapters first, prove HTTPS recovery, then enable MQTT wake-up with a polling rollback path.
<!-- /autoplan-accepted:dx -->

<!-- autoplan-accepted:eng -->
- Treat revision 136 incident grouping, shared summaries, external camera-ID counts, and Meta delivery code as the baseline.
- Separate per-rule event idempotency from grouped incident identity. Preserve the current event ID and grouping contracts; count grouped incidents with at least one detection in the selected interval, and label new versus continuing incidents separately.
- Keep Alerts ownership work because Analytics still reads and writes its own alert collection after the merge.
- Preserve all Analytics filters and enforce empty permission scope as no results.
- Use one validated event per published rule and never infer sibling rules from geometry. Treat a shared source `observationId` as a future versioned compatibility change because recent stored events do not contain it and the current strict route rejects unknown fields.
- Reuse shared summary/evidence components for wrapping and evidence fixes.
- Prove Meta provider delivery and keep provider adapters available for persisted jobs during rollback.
- Replace Dashboard raw-row alert statistics with Alerts-owned grouped incident totals, and make the card and its destination use one visible, identical scope.
<!-- /autoplan-accepted:eng -->
