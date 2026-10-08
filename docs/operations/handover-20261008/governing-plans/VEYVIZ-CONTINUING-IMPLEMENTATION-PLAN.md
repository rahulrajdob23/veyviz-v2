# Veyviz Continuing Implementation Plan

## 1. Starting point

Source baseline: `codex/release-v2` at `6bc5e37147744eeb200f8805b7eb78d335a330f3`.

Staging baseline: Helm revision 137, built from `66d2aab4fa97bd824c4fd9cdc55b9aca645eb655`.

Already complete and retained:

- Repeated detections group into incidents using the two-minute quiet period.
- Alerts owns grouped incidents and incident totals.
- Analytics asks Alerts for queue-incident totals.
- Incident, detection, new-incident and continuing-incident figures are separate.
- Dashboard System Incidents and its Alerts destination use the same period and membership rule.
- The existing AI payload remains unchanged; `observationId` is not required.
- AI reader v0.2 is merged in source.
- The desktop sidebar obstruction fix is merged in source.
- The primary checkout and remote release branch are reconciled.

The sidebar and AI reader source additions in `6bc5e371` have not been deployed to staging.

## 2. Pending work summary

| Order | Workstream | Current state |
| --- | --- | --- |
| 0 | Deploy and verify the reconciled baseline | Source ready; staging still on revision 137 |
| 1 | Alert detail usability and filter persistence | Pending |
| 2 | LPR Visit Inspector without Operations Ledger | Pending |
| 3 | Drawing rule to Alert Type mapping | Pending |
| 4 | Independent queue and crowd rules | Pending |
| 5 | AI topology synchronization, readiness and MQTT wake-up | Partially present; completion pending |
| 6 | WhatsApp and email delivery truth | Submission exists; final delivery proof pending |
| 7 | Watchlist controlled workflow | Pending acceptance |
| 8 | Recording ingest, indexing, playback and handoffs | Pending acceptance |
| 9 | Face-search owner adapters and workflow | Backend owner connection and acceptance pending |
| 10 | Complete Analytics validation | Queue ownership fixed; remaining metrics unverified |
| 11 | Site-wide Reports repair and redesign | Pending |
| 12 | Genuine multi-role UAT | Pending separate role accounts |
| 13 | Connected final acceptance | Pending all earlier slices |

## 3. Common delivery method

Every slice follows this sequence:

1. `investigate`: reproduce the current behavior and prove the cause.
2. `design-consultation`: define what the operator should see and do.
3. `plan-design-review`: check wording, layout, loading, empty, error, mobile, keyboard and RTL states.
4. `spec`: freeze the user journey, service contract, permissions and acceptance examples.
5. `plan-eng-review`: confirm the owning service, transaction boundary, compatibility, migration and rollback.
6. Implement with Ponytail: reuse existing contracts and components; add the smallest complete change.
7. `review`: inspect the final diff before landing.
8. Run unit, contract and service-integration checks.
9. `qa --exhaustive`: run controlled end-to-end and role tests.
10. `design-review`: inspect the deployed experience at desktop, phone width, zoom, keyboard and RTL.
11. `deploy-test`: use the canonical staging deployment, build only affected images, and run runtime and authentication checks.
12. `canary`: observe affected services before starting the next slice.

Each slice gets its own commit range, deployment run ID, Helm revision and rollback revision. Do not combine unrelated slices into one deployment.

## 4. Shared staging fixture pack

Build one reusable fixture pack instead of separate ad hoc mocks.

The pack contains:

- One test tenant and site.
- One floor.
- One authorized camera and one unauthorized camera.
- One drawn area.
- Independent queue and crowd rules over that area.
- Four Alert Types: medium Operational, medium Suspicious, high Suspicious and critical Suspicious.
- One plate and visit.
- Two consented synthetic faces.
- One short owned playable recording.
- Fixed timestamps covering normal and timezone-boundary cases.
- One authorized email recipient and one authorized WhatsApp recipient.
- A `uat-<run-id>` on every created record.
- A manifest containing every created ID and cleanup status.

Simulated AI proves contracts, storage, UI, retries and permissions. It does not prove recognition accuracy. Model accuracy remains a separate benchmark.

## 5. Release 0: deploy the reconciled baseline

### Operator outcome

The sidebar no longer places an invisible layer over the page after navigation. Existing incident behavior remains unchanged.

### Development

- Confirm the Web image is the only Hub image affected by the sidebar change.
- Do not install or update AI reader software on any camera host in this release.
- Keep `tools/ai-reader_v2.zip` outside the deploy input.

### Tests

- AI reader unit checks remain 12/12.
- AppShell source checks remain 6/6.
- At 1366 and 1536 pixels: expand sidebar, navigate Alerts to Analytics and click a page control immediately.
- Recheck Dashboard incident total, Alerts destination total, Analytics queue incidents and detection count.
- Run runtime smoke, authentication entry and the protected-route matrix with genuine roles where available.

### Deployment and rollback

- Build and deploy the Web image through the canonical staging script.
- Roll back to Helm revision 137 if navigation or existing incident behavior regresses.

## 6. Release 1: alert operator experience

### Design

The opened alert should show, in this order:

1. What happened.
2. Camera and place.
3. Event time.
4. Observed value and configured limit.
5. Alert Type and severity.
6. Image and recording availability.
7. Open camera, view rule and find recording actions.

Raw IDs, hashes and payload details move into a collapsed Technical details section.

### Development

- Fix wrapping in `IncidentSummaryDetails` and every parent flex/grid container.
- Keep full content in opened details; clamp only list previews.
- Make category, severity, site, camera, Alert Type, time, search, sort and page URL-backed.
- Restore the tenant's last Alerts URL only when an incoming link does not provide an explicit scope.
- Reset clears both URL and remembered state.
- Tenant change and logout clear tenant-scoped state.
- An invalid or unauthorized camera shows an error and never silently becomes All cameras.

### Tests

- Widths: 320, 375, 768 and 1280 pixels.
- 200% zoom, long translations, RTL, long camera/rule names, URLs and IDs.
- Keyboard open, close and focus return.
- Operational → Analytics → Alerts preserves the previous view.
- Reload, Back, Forward, pagination and direct links restore the expected state.
- Explicit Dashboard and Analytics links override remembered filters.

### Rollback

Web-only rollback; no data or API migration.

## 7. Release 2: LPR Visit Inspector without Operations Ledger

### Design

Selecting a visit decision opens one confirmation dialog containing plate, visit, selected decision, consequence, scope and optional note.

Only the selected action says Saving. Other actions remain readable but disabled. A saved result shows decision, operator, time, note and secondary delivery status.

Required states:

- Confirming.
- Saving.
- Saved.
- Saved; latest details unavailable.
- Checking whether the decision saved.
- Rejected.
- Retry available.
- Decision unavailable for older records.
- Evidence: None, Processing, Available, Link expired, Access denied and Unavailable.
- Stale totals with last-updated time and Retry.

### Development

- Add `LPR_OPERATIONS_LEDGER_ENABLED=false` for this deployment.
- Apply it to client creation, new decisions, saved-receipt replay and background Ledger effects.
- Leave historical pending Ledger effects inactive.
- Save the LPR decision durably before returning success.
- Read the saved record back before showing a final success state.
- Keep notification and Analytics effects asynchronous and secondary.
- Preserve one idempotency key through an uncertain timeout and retry.
- Give a newly confirmed operator action a new key.
- Fix the vehicle-policy Mongo upsert so `createdBy` is not present in both `$set` and `$setOnInsert`.
- Derive evidence badges from actual owner metadata and openability.
- Use phone-sized visit cards that retain camera, time, state and primary action.

### Tests

- Exercise all six decisions with Operations Ledger unavailable.
- Cancel writes nothing.
- Duplicate click and timeout retry create one saved decision.
- Saved decision remains saved when immediate readback fails.
- Vehicle policy create, update and delete succeed.
- Notification or Analytics side-effect failure does not erase the decision.
- Mobile, keyboard and stale-data states pass.

### Rollback

Roll back Analytics, Gateway and Web together. Stored LPR decisions remain valid. Do not delete or replay Ledger records.

## 8. Release 3: Drawing rule to Alert Type mapping

### Design

For each alert-producing rule, present:

1. **Rule name**: free text such as “Main gate evening queue.”
2. **Condition and limit**.
3. **Alert Type**: enabled tenant Alert Types grouped as Operational and Suspicious.
4. **Schedule**.

The selected Alert Type summary shows category, severity and enabled delivery channels. Never automatically choose the first type.

Required states:

- Loading types.
- Failed to load with Retry.
- No enabled types with a Settings link.
- Saved selection was disabled or deleted.
- Draft saved.
- Published version N.
- AI applied version N.
- AI applied an older version.
- Partial rule failure.
- Stale readiness with last confirmed time.

### Development

- Relabel Intent Name as Rule name.
- Reuse Drawing V2's existing stable `alertTypeKey`.
- Do not create a second taxonomy or mapping database.
- Resolve category, severity and recipients from Alerts-owned taxonomy.
- Keep existing rules working through explicit legacy mapping until edited.
- Publish the complete rule set atomically. A failed rule keeps the previous complete published revision active.
- Prevent disabling/deleting an Alert Type that remains referenced, or require remapping first.

### Tests

- Create Alert Type → select in Drawing → save draft → publish → controlled AI applies exact revision → event creates incident → configured delivery runs.
- Cover empty taxonomy, disabled type, deleted type, unauthorized camera and load failure.
- Verify renaming the display label does not break the stable key.

### Rollback

Keep old readers and the last valid published projection. Disable V2 for the tenant if required; do not rewrite immutable revisions.

## 9. Release 4: independent queue and crowd rules

### Product rule

One area may contain independent queue and crowd rules.

Example:

- Queue reading 12, limit 10: queue rule fires.
- Crowd reading 18, limit 15: crowd rule fires.
- If both are true, both rules fire.

Each rule has its own rule ID, threshold, schedule, Alert Type, detection and incident.

### Development

- Evaluate the exact published rule named by each AI event.
- AI sends one event per published rule with a stable `eventId`.
- Preserve the current strict payload and current event-id idempotency.
- Do not require `observationId`.
- Preserve incident identity and the two-minute quiet period.
- Never infer another rule merely because it shares a geometry.

### Tests

| Input | Expected result |
| --- | --- |
| Neither limit crossed | No detection or incident |
| Queue only | One queue detection and incident |
| Crowd only | One crowd detection and incident |
| Both crossed | One detection and incident for each rule |
| Same-rule repeats inside two minutes | Detection count rises; incident count remains one |
| Same rule after quiet period | New incident |
| Retry same `eventId` | No duplicate detection |

### Rollback

Republish the last valid rule set as a new revision. Never decrement cursors or rewrite rule history.

## 10. Release 5: AI topology synchronization and readiness

### Connection model

- AI or its local connector makes outbound authenticated HTTPS calls to Hub.
- First start downloads a complete snapshot.
- Later requests fetch changes after the stored cursor.
- MQTT contains only a small wake-up notice.
- The connector then retrieves authoritative rules over HTTPS.
- Startup and periodic polling recover from missed MQTT notices.

### Development

- Return snapshot data and its watermark from one consistent state.
- Add cursor-expired response and snapshot fallback.
- Track last cursor received separately from last configuration successfully applied.
- Retain the last valid configuration when a new revision fails.
- Report per-rule readiness and rejection reason.
- Bind readiness to the authenticated service client and camera scope.
- Add worker contract/capability reporting.
- Prove HTTPS recovery before enabling MQTT.
- Keep connector MQTT identity separate from human and service-client identities.
- MQTT carries no rules, media, credentials or alert payloads.

### Tests

- First startup and incremental update.
- Missed and duplicate wake notices.
- Disconnect and reconnect.
- Expired cursor and snapshot recovery.
- Out-of-order acknowledgement.
- Partial rule failure.
- Unsupported worker capability.
- TLS failure, 401/403, 400, 429, timeout and 5xx.
- Negative proof that Hub never opens an inbound connection to the AI machine.

### Rollback

Disable MQTT publishing and subscription. HTTPS polling remains authoritative.

## 11. Release 6: WhatsApp and email delivery truth

### Development

- Reuse the existing Meta adapter and durable outbox.
- Verify Meta challenge requests and `X-Hub-Signature-256`.
- Resolve tenant from the configured phone-number identity.
- Match callbacks by stored provider message ID.
- Apply only forward status changes: Submitted → Sent → Delivered → Read, or Failed.
- Missing callback remains Submitted/unknown.
- Keep provider-specific adapters until their queued jobs finish.
- Display provider time and readable failure reason.

### Tests

- One WhatsApp message to the authorized test recipient and one test email.
- Record alert, incident, job and provider message IDs.
- Prove submission response, callback and final UI state.
- Test missing/expired/non-JPEG/oversized image.
- Test invalid credentials/template.
- Test 408, 429, 5xx, ambiguous timeout, duplicate callback, out-of-order callback, unknown message and provider switch.
- Never treat API acceptance as phone delivery proof.

### Rollback

Disable callback processing or route new jobs through the previous provider. Do not remove an adapter while its jobs remain queued.

## 12. Release 7: Watchlist, Recordings and face search

### Watchlist

Development and acceptance:

- Create an enabled profile with owned reference image.
- Verify AI synchronization.
- Submit positive, non-match, below-threshold and duplicate results.
- Positive result shows person, camera, time, evidence, Alert Type, one incident and one notification.
- Disable, edit and delete propagate to AI.
- Verify image validation, permissions, site scope and second-tenant denial.

### Recordings

Development and acceptance:

- Upload and index a real short clip through the recording owner.
- Find it by exact site, camera and time.
- Play the same asset from Recordings, Dashboard alert, Alert detail and LPR.
- Test pending/partial indexing, missing object, expired signed URL, access denial, playback failure and retry.
- Verify alert time selects the correct recording bucket and offset.
- No raw storage URL may reach the client, logs or export.

### Face search

Development and acceptance:

- Replace unconfigured AI job-source and result adapters with owner-backed authorization and result application.
- Submit a real search job.
- Controlled AI returns partial, final, no-match and error results.
- Test cancel, retry, duplicate and late result, worker restart, permission/site isolation, evidence and recording handoff.
- A flag that still returns 503 is not acceptance.

### Rollback

Fixtures are isolated by run ID and removable. Feature flags return workflows to the previous state without deleting normal tenant data.

## 13. Release 8: complete Analytics validation

### Ownership rule

- Alerts owns incidents and incident counts.
- Analytics owns measurements, people, crossings, occupancy and trends.
- The UI names these metrics separately.

### Truth table

Use known source events and calculate expected values before the test for:

- People estimate.
- Entry, exit and crossing counts.
- Queue, crowd, dwell and restricted area.
- Hot and cold zones.
- Camera history and trends.
- Site, floor and camera rollups.
- LPR and vehicle summaries.
- New and continuing incidents.
- Raw detections and measured values.
- Custom Alert Types mapped to rules.

### Tests

- Compare API and UI against the fixture truth at camera, floor, site and All-sites scope.
- Cover reporting timezone and boundary timestamps.
- Cover no data, late event, duplicate, corrected event, disabled camera, unauthorized camera and partial source failure.
- Show freshness and completeness. Stale values must never appear current.
- Empty permission scope returns no results, never unrestricted results.
- Reconcile Analytics incident widgets with Alerts using identical permissions, filters and `detection_event_time`.

### Cleanup

Remove the old Analytics alert-copy path only after caller inventory and frozen-period reconciliation prove it is unused. Do this as a later cleanup release, not during metric repair.

## 14. Release 9: site-wide Reports

Reports describe the complete site, not only alerts.

### 14.1 Investigate the current 400

Trace one report request through:

- Web request payload.
- Gateway validation.
- Tenant/site resolution.
- Reporting period and timezone.
- Every owner-service request.
- Report-run record.
- Storage and delivery attempt.

Fix the measured cause before changing architecture.

### 14.2 Frozen report run

Create an immutable report-run record containing:

- Tenant and site scope.
- From, to and timezone.
- Generation time and contract version.
- Each source owner and watermark.
- Data-through time and completeness.
- Exact metric values.
- Artifact and delivery status.

### 14.3 Owner-supplied checked facts

Every fact contains metric key, value, unit, scope, interval, timezone, source owner, source watermark, calculated time, data-through time, completeness, estimation method and evidence reference.

Owners:

- Alerts: incidents, detections, category, severity and delivery outcomes.
- Analytics: occupancy, people, crossings, queue, crowd, dwell, restricted measurements and trends.
- Topology/live state: configured cameras and health.
- LPR: visits, policies and operator decisions.
- Watchlist: profiles and matches.
- Recordings: coverage and availability.
- Forensics: jobs and outcomes.
- Notifications: submitted, delivered and failed messages.

Use `REPORT_FACT_SOURCE=legacy | shadow | owner`:

1. Keep legacy output working.
2. Shadow-read owner facts and reconcile.
3. Switch to owner facts after equality is proven.
4. Do not delete legacy collections during this programme.

### 14.4 Event-driven summaries

Create Reports-owned hourly/daily buckets keyed by tenant, site, timezone period, metric, dimensions and source contract version.

- Apply additive changes by delta.
- Incident corrections invalidate the affected bucket and trigger owner recomputation.
- Deduplicate by owner event ID.
- Store the latest owner watermark.
- Repair gaps, out-of-order events and contract changes through bounded owner snapshots.
- Manual and scheduled reports read buckets plus current owner health snapshots.
- Every report exposes freshness and missing-data warnings.

### 14.5 AI summary and forecast

- Give the language model only the frozen verified facts.
- The model explains changes and unusual patterns; it never supplies authoritative totals.
- Deterministic fallback text remains available when AI is disabled or fails.
- Use DSPy only for offline prompt/evaluation work against golden report fixtures.
- Start forecasts with deterministic seasonal-naive or exponential-smoothing baselines.
- Require sufficient complete history and backtesting.
- Store method, training range, error, horizon, confidence band and data quality.
- Show Forecast unavailable when the evidence is insufficient.
- The language model may explain a computed forecast but cannot invent it.

### 14.6 Report tests

- Preview, generated artifact, stored artifact, downloaded artifact and emailed artifact use the same tenant, site, period and figures.
- Missing owner data creates an Unavailable or Partial section, never a false zero.
- On-demand and scheduled runs are idempotent.
- Concurrent scheduler claim, retry and crash recovery work.
- PDF storage, signed URL expiry, recipient scope and email history work.
- Every figure reconciles against the fixture oracle and source screen.
- Test prompt injection in source text, invented-number refusal, AI timeout fallback and deterministic non-AI report.
- Backtest forecasts separately from report generation.

### Rollback

- Disable event consumers.
- Return fact source to legacy.
- Disable AI summaries.
- Existing generated reports and delivery history remain readable.

## 15. Multi-role and tenant acceptance

Use separate credentials. Never use the administrator account as a viewer.

| Role | Expected access |
| --- | --- |
| Tenant administrator | Configure taxonomy, Drawing, policy and reports across tenant sites |
| Operator | Read and act on assigned sites; LPR actions only where granted |
| Viewer | Read assigned Live, Alerts, Analytics and Recordings; no writes |
| Site-restricted operator/viewer | Other sites absent; direct IDs and APIs denied |
| No-access user | Protected routes and actions denied |
| Second-tenant administrator | No data exposure even with guessed IDs or URLs |

For every role verify:

- Sidebar visibility.
- Direct URL behavior.
- API authorization.
- Site and camera scope.
- Write refusal.
- Deep-link denial.

A hidden button is not permission proof.

## 16. Final connected acceptance

Run one complete controlled journey:

1. Create Alert Types.
2. Draw one area.
3. Configure independent queue and crowd rules with different Alert Types.
4. Save draft and publish one atomic revision.
5. AI pulls the configuration and reports the exact applied revision.
6. Send below-threshold readings: no incidents.
7. Send queue-only, crowd-only and both-threshold readings.
8. Retry the same events: no duplicate detections.
9. Repeat inside the quiet period: detection total rises; incident total remains stable.
10. Verify Alert detail, evidence, camera/rule/recording handoffs and filter persistence.
11. Verify one email and one WhatsApp delivery lifecycle.
12. Verify matching Alerts and Analytics incident membership.
13. Generate a site report with the same checked figures.
14. Repeat the allowed and denied portions for each role.
15. Exercise timeout, stale data, unavailable evidence, partial owner data and rollback.

The product passes only when the owner APIs, UI and report agree for the same tenant, scope and period.

## 17. Hard release gates

Stop a release for any of these:

- Tenant or site data leak.
- Permission bypass.
- Durable operator action reported as failed or lost.
- Wrong incident versus detection count.
- Duplicate detection or notification.
- AI rule version shown as applied without exact acknowledgement.
- Evidence shown as available when it cannot be opened.
- Report figure that cannot be reproduced from the named owner source.
- Broken rollback.
- Existing strict AI payload rejected without a planned version migration.

All P0/P1 and core-flow P2 findings must close. Accepted cosmetic issues require an owner and backlog ID.

## 18. Evidence required for every release

- Git SHA, image digests, deployment run ID, Helm revision and rollback revision.
- Fixture manifest and cleanup ledger.
- Expected-value truth table.
- Unit, contract and integration results.
- Browser traces and screenshots at desktop and phone width.
- Accessibility results.
- Sanitized requests/responses carrying correlation, rule, event, incident, job and provider IDs.
- Readback from the owning service API.
- Alerts versus Analytics reconciliation table.
- Report source versus output table.
- Provider acceptance, callback and final delivery state for the authorized recipient.
- Residual gaps labelled Not Tested rather than Passed.

## 19. Deliberate backlog outside this continuation

- Validate claimed Drawing rules on the direct-alert route.
- Public Acknowledge and Resolve workflow.
- Operator “what to do next” recommendations.
- Real model accuracy benchmarking beyond controlled workflow proof.
- Operations Ledger rollout.
- Mandatory `observationId`; this requires a separately versioned compatibility programme.

## 20. Review record

This continuation plan incorporates:

- Existing gstack autoplan CEO, design, DX and engineering decisions from the connected-workflow plan.
- A new Astra design continuation review.
- A new Astra engineering sequencing and compatibility review.
- A new Astra QA/UAT review.

The reviews agree on these boundaries:

- Preserve current incident grouping and AI payload.
- Release small independently reversible slices.
- Finish operator truth and LPR reliability before Drawing/AI expansion.
- Make owner APIs authoritative.
- Treat simulated AI as workflow proof and real models as a separate accuracy benchmark.
- Require a genuine role matrix and connected staging journey before declaring acceptance.
