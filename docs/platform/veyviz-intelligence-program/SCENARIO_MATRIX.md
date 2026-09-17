# VIP1 Scenario Matrix — all 50 assigned

Every scenario S01-S50 from section 18 of the architecture document, assigned to one owning
pack and one owning lane, with the kind of proof it needs. **50 assigned, 0 unassignable.**

The implementing lane owns its scenario tests; Pack 11 certifies them. A scenario is not
done because a lane says so — it is done when its named proof runs and is recorded.

## LIVE-NOTIFICATION RISK

**Staging WhatsApp and email are LIVE** (`alerts-notification-provider-mode: live`,
`alerts-aisensy-dry-run: 'false'`). 4 scenarios can dispatch a real message to a real
person if driven end to end on the cell: **S05, S06, S07, S21**.

Each of them must force dry-run or dedicated test recipients, and **prove which before
firing**. Blasting the owner's contacts is a program failure, not an accident.

## The matrix

| ID  | Scenario                                      | Required truth                                                | Pack | Lane              | Proof       |
| --- | --------------------------------------------- | ------------------------------------------------------------- | ---- | ----------------- | ----------- |
| S01 | Whole-scene crowd/occupancy                   | No drawing required                                           | 02B  | topology          | integration |
| S02 | One polygon, two rules                        | Rules remain independent                                      | 02B  | topology          | unit        |
| S03 | Measurement only                              | History/report, no incident or notification                   | 03   | analytics         | integration |
| S04 | Rule without drawing                          | Camera health/whole-scene smoke works                         | 03   | analytics         | integration |
| S05 | Direct external AI incident                   | Same incident/alert/delivery path                             | 03   | analytics         | integration |
| S06 | Sustained queue condition                     | One incident, not one alert per frame                         | 03   | analytics         | integration |
| S07 | Severity rises while open                     | Transition and idempotent escalation                          | 03   | analytics         | integration |
| S08 | Rule schedule closed                          | Observation stored; no incident                               | 03   | analytics         | unit        |
| S09 | Camera dead during absence rule               | "Cannot tell"/health incident, not false absence              | 03   | analytics         | integration |
| S10 | Same event/hash over Redis and HTTP           | One accepted result                                           | 02C  | analytics         | integration |
| S11 | Same event/different payload                  | Conflict; zero business mutation                              | 02C  | analytics         | unit        |
| S12 | Counter restart                               | New epoch; no double count                                    | 02C  | analytics         | unit        |
| S13 | Camera moved                                  | Readiness/config invalidated; reports caveat                  | 02B  | topology          | integration |
| S14 | Provider model changes                        | Period split/caveat; no silent baseline mix                   | 06   | intelligence      | integration |
| S15 | Poor data coverage                            | Finding suppressed or clearly caveated                        | 06   | intelligence      | integration |
| S16 | LLM unavailable                               | Deterministic report succeeds                                 | 07   | intelligence      | integration |
| S17 | LLM invents a number                          | Validator rejects                                             | 07   | intelligence      | unit        |
| S18 | Previous summary conflicts with current facts | Current facts win                                             | 07   | intelligence      | unit        |
| S19 | Unapproved summary                            | Never used as memory                                          | 07   | intelligence      | unit        |
| S20 | Alert Type renamed                            | Historical alert snapshot unchanged                           | 02D  | alerts            | unit        |
| S21 | Recipient preference changes                  | New alerts use new preference; old audit remains              | 02D  | alerts            | integration |
| S22 | Tenant suspended                              | Observations/incidents continue; external delivery suppressed | 02D  | alerts            | integration |
| S23 | Tenant deleted                                | Mongo, ClickHouse, object storage, and summary memory purged  | 02E  | intelligence      | integration |
| S24 | Cross-tenant query                            | 403/zero results; no existence leak                           | 10   | reports-forensics | integration |
| S25 | Warehouse unavailable                         | Operational path remains healthy; durable backlog             | 04   | intelligence      | chaos       |
| S26 | Mongo unavailable during ingest               | No ack; retryable failure                                     | 02C  | analytics         | chaos       |
| S27 | LPR unreadable                                | could_not_read, never denied                                  | 01   | contracts         | unit        |
| S28 | No physical calibration                       | No people/m2, metres, or km/h claim                           | 02B  | topology          | unit        |
| S29 | Feature paid, camera unsuitable               | setup_required, never active                                  | 09   | commerce          | integration |
| S30 | Payment webhook replay                        | One payment event/entitlement                                 | 09   | commerce          | integration |
| S31 | Notification disabled                         | Incident remains; no delivery                                 | 02D  | alerts            | unit        |
| S32 | Whole-scene and polygon heatmap               | Independent scopes and distributions                          | 04   | intelligence      | integration |
| S33 | Multi-site comparison                         | Coverage-normalized and tenant-safe                           | 06   | intelligence      | integration |
| S34 | Overnight schedule/DST/timezone               | Correct tenant-local period                                   | 04   | intelligence      | unit        |
| S35 | Late event after daily run                    | Reconciliation/versioned rerun                                | 04   | intelligence      | integration |
| S36 | Evidence URL expired                          | Opaque reference re-signed after auth                         | 10   | reports-forensics | integration |
| S37 | 1,000-camera synthetic ingest                 | Core API latency stays within target                          | 11   | certification     | scale       |
| S38 | 5,000-camera synthetic analysis               | Runs outside core workload                                    | 11   | certification     | scale       |
| S39 | Finding unresolved over weeks                 | Continuity without copying stale numbers                      | 06   | intelligence      | integration |
| S40 | Customer marks recommendation completed       | Later report measures outcome                                 | 08   | reports-forensics | integration |
| S41 | ClickHouse raw TTL runs                       | Rollups/facts remain                                          | 04   | intelligence      | integration |
| S42 | Rule deleted                                  | Audit remains; provider config removes it                     | 02B  | topology          | integration |
| S43 | Scope revision changes                        | Existing rule requires review/rebind                          | 02B  | topology          | integration |
| S44 | AI provider sends wrong tenant                | Rejected with zero mutation                                   | 02C  | analytics         | integration |
| S45 | Provider reports calibrated density           | Unit accepted with calibration lineage                        | 02C  | analytics         | unit        |
| S46 | Provider loses calibration                    | Physical metric becomes unavailable, not zero                 | 05   | intelligence      | unit        |
| S47 | LLM output has causal language                | Rejected unless explicitly supported                          | 07   | intelligence      | unit        |
| S48 | Report requested while summary pending        | Deterministic content returned                                | 08   | reports-forensics | integration |
| S49 | Two workers claim same analysis               | Lease/idempotency creates one result                          | 02E  | intelligence      | integration |
| S50 | Purge re-drive after partial failure          | Idempotent completion with counts                             | 02E  | intelligence      | chaos       |

## Notes worth carrying

- **S01** (topology / 02B): Matches Pack 02B exit 'whole-scene queue/occupancy setup works without geometry'. Contributor: analytics (Pack 03 subject resolution reads a whole-scene signal, not a scope polygon).
- **S02** (topology / 02B): Matches Pack 02B exit 'one polygon supports multiple measurements/rules'.
- **S03** (analytics / 03): Pack 01's 'measurable:false is first-class' rule is the contract; Pack 03 rule engine is where 'no incident is opened' is actually proven.
- **S04** (analytics / 03): Contributor: topology (02B whole-scene scope must exist for the rule to bind to).
- **S05** (analytics / 03): NOTIFY RISK: this scenario, if run for real on staging, can dispatch a live WhatsApp/email. Must run with dry-run or dedicated test recipients. Contributor: alerts (02D) owns the delivery half of the path.
- **S06** (analytics / 03): Exact Pack 03 exit criterion. NOTIFY RISK if driven to a real send — force dry-run/test recipients.
- **S07** (analytics / 03): Exact Pack 03 exit criterion. Contributor: alerts (02D) owns escalation delivery idempotency (the delivery-outbox dedupe-on-alert-id defect from session 22 is the precedent to re-test). NOTIFY RISK — dry-run/test recipients required.
- **S08** (analytics / 03): Exact Pack 03 exit criterion.
- **S09** (analytics / 03): MOST DANGEROUS SCENARIO IN THE PRODUCT. A dead camera satisfies 'nobody has been at reception for ten minutes' (shape 6, affirmative absence) perfectly. This is the one place 'unknown' must escalate rather than stay quiet — the opposite of every other rule shape. Exact Pack 03 exit criterion; needs its own adversarial test, not a shared fixture.
- **S10** (analytics / 02C): Exact Pack 02C exit criterion (dedupe across both ingest transports).
- **S11** (analytics / 02C): Exact Pack 02C exit criterion.
- **S12** (analytics / 02C): Direct salvage target: isFrameNewerThanState from mtp/pack14-phase-c-ingest (44 mutations RED) is the code to carry forward, per REPO_RECONCILIATION.md salvage table.
- **S13** (topology / 02B): Owner is readiness invalidation (02B). Contributor: intelligence (Pack 06 must exclude/caveat the affected period so it doesn't silently mix pre/post-move baselines).
- **S14** (intelligence / 06): Exact Pack 06 exit criterion.
- **S15** (intelligence / 06): Exact Pack 06 exit criterion.
- **S16** (intelligence / 07): Exact Pack 07 exit criterion. Contributor: reports-forensics (08 exit 'report renders with LLM disabled') proves it at the report surface.
- **S17** (intelligence / 07): Exact Pack 07 exit criterion (numeric validation).
- **S18** (intelligence / 07): Exact Pack 07 exit criterion.
- **S19** (intelligence / 07): Exact Pack 07 exit criterion (rejected summary never retrieved).
- **S20** (alerts / 02D): Matches Pack 02D's 'preserve Alert Type as business name/category/default profile/ceiling' plus the existing AlertTaxonomySnapshotV1 pattern.
- **S21** (alerts / 02D): Exact Pack 02D exit criterion. NOTIFY RISK if driven to a real send — dry-run/test recipients.
- **S22** (alerts / 02D): Exact Pack 02D exit criterion. Contributor: analytics (03) proves incidents keep opening. This is the scenario that PROVES suppression works, so the pre-check for the live provider must confirm delivery is actually blocked, not merely intended, before the test tenant is suspended.
- **S23** (intelligence / 02E): SPANS LANES — do not let this collapse to one team's checkbox. Owner: intelligence (02E), because the new Intelligence service is where warehouse+summary-memory purge coordination lives and REPO_RECONCILIATION.md sec.6 states 'S23 extends purge to ClickHouse + object storage + summary memory'. Contributors, each purging ITS OWN Mongo authority per libs/data-authority: topology (02B), analytics (02C/03), alerts (02D), commerce (02A/09), reports-forensics (08/10 report artifacts); deploy (02G) for object storage bucket keys. Precedent: the runtime-config purge-delegate bug (session 22) — an un-declared collection silently survives deletion — is exactly the failure mode this scenario exists to catch. Every new collection MUST be in a service's tenant-purge declaration or this test must fail.
- **S24** (reports-forensics / 10): Exact Pack 10 exit criterion ('cross-tenant search fails'). Tenant isolation is absolute per standing rules — treat any leak here as a stop-ship finding, not a backlog item.
- **S25** (intelligence / 04): Pack 04 exit 'warehouse outage drains later' combined with Pack 02C exit 'ClickHouse unavailable does not stop accepted current state'. Contributor: analytics (02C) owns the operational-path-stays-healthy half.
- **S26** (analytics / 02C): Fail-closed requirement on the ingest door itself.
- **S27** (contracts / 01): This is the DataQualityV1 contract distinction ('unknown, no-match, and could-not-read are different') — a Pack 01 negative-test obligation. Contributor: topology (02B), which is where the LPR feature recipe actually produces the reading.
- **S28** (topology / 02B): Exact Pack 02B behaviour ('reject physical units without valid provider calibration'). Contract origin is Pack 01 ('physical units require provider-confirmed calibration').
- **S29** (commerce / 09): Exact Pack 09 exit criterion. Contributor: topology (02B readiness status is the signal commerce reads).
- **S30** (commerce / 09): Exact Pack 09 exit criterion. REPO_RECONCILIATION.md names mtp/razorpay-adapter(-r2)'s 7 open HIGH money defects (double mandate on raced retry, second charge discarded as duplicate, dunning tie) as effectively the test plan for this scenario — do not treat it as a fresh design, use those defects as the seed cases.
- **S31** (alerts / 02D): Safe scenario for the live cell — proves suppression, produces no send.
- **S32** (intelligence / 04): Pack 04 owns heatmap-cell storage. Contributor: topology (02B) for the two scope definitions being compared.
- **S33** (intelligence / 06): Pack 06 exit includes cross-site findings. Contributor: reports-forensics (08 comparison views render it).
- **S34** (intelligence / 04): Daily rollup period-boundary correctness is a Pack 04 concern. Contributor: analytics (03) for schedule evaluation crossing DST.
- **S35** (intelligence / 04): Uses Pack 04's 'backfill/rebuild command'.
- **S36** (reports-forensics / 10): Exact Pack 10 exit criterion.
- **S37** (certification / 11): HARNESS: the deploy lane builds the synthetic-camera load generator (salvage candidate: mtp/synthetic-camera, mtp/chain-proof-harness per REPO_RECONCILIATION.md sec.2), in collaboration with analytics (02C) since it drives the real ingest door. Certification (11) owns the pass/fail gate and the run itself, on staging only, sized against the CELL'S measured quota (RETENTION-001/sec.5) — never assume headroom.
- **S38** (certification / 11): HARNESS: same load generator as S37, scaled up, built by deploy lane; the analysis half is driven against intelligence (04/06), not the operational path — the scenario's own truth is that this must NOT touch core-product latency. Certification (11) owns the gate. Isolation depends on Pack 02G's dedicated node pool/network policy actually holding.
- **S39** (intelligence / 06): Close match to Pack 06 exit 'resolved finding remains linked to history' (the unresolved-carry-forward half of the same mechanism).
- **S40** (reports-forensics / 08): Exact Pack 08 work item (accepted/completed recommendation tracking).
- **S41** (intelligence / 04): Exact Pack 04 exit criterion. Sizing/TTL values must follow RETENTION-001's measured-usage rule, not an assumed figure — re-derive against the cell before setting any TTL.
- **S42** (topology / 02B): Owner is the provider configuration outbox (02B). Contributor: analytics (03) owns the rule-revision audit trail itself.
- **S43** (topology / 02B): Exact Pack 02B concern (scope revisions + measurement bindings).
- **S44** (analytics / 02C): Tenant isolation is absolute (standing rule) — this is a fail-closed test on the ingest authority check, treat any pass-through as a stop-ship finding.
- **S45** (analytics / 02C): Observation lineage (provider/model/config) is a Pack 02C ingestion property; the calibration-lineage contract itself is Pack 01.
- **S46** (intelligence / 05): Exact Pack 05 critical rule ('no physical-density/speed fact without provider validation'). This is the 'Data unavailable must never render as zero' language rule made concrete — contributor: web (02F) must render it as unavailable, not 0, on every surface.
- **S47** (intelligence / 07): Exact Pack 07 work item (causal-language validation); matches Pack 06's 'associations never claim causation' exit criterion too — one validator, two exit lines.
- **S48** (reports-forensics / 08): Direct extension of Pack 08 exit 'report renders with LLM disabled' to the async-pending case rather than the outage case.
- **S49** (intelligence / 02E): Exact Pack 02E exit criterion (scheduled-job leasing). Precedent already exists on the live cell for the same race shape (D15 module-composition idempotency key, session 20) — reuse that pattern rather than inventing a new one.
- **S50** (intelligence / 02E): Owner is Pack 02E because its exit criterion is 'purge covers all collections' and it is the coordination point for the S23 multi-store purge this scenario re-drives. REPO_RECONCILIATION.md sec.2 records a LIVE precedent to reuse: the current tenancy purge already parks honestly at device-identity/forensics pending a credential lane and resumes cleanly — that resume behaviour is the pattern to extend, not replace. Contributors: every lane that owns a purged collection (same list as S23).

## Load per lane

| Lane              | Scenarios |
| ----------------- | --------- |
| intelligence      | 18        |
| analytics         | 13        |
| topology          | 6         |
| alerts            | 4         |
| reports-forensics | 4         |
| commerce          | 2         |
| certification     | 2         |
| contracts         | 1         |
