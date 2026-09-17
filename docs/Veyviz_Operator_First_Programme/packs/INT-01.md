# INT-01 — Business Meaning, quality-aware EDA and action tracking

**Release:** R6 | **Classification:** CORE / FIX

## Product problem and result
Customers need trustworthy recurring findings and action outcomes, not disconnected numbers.

## Position in the product tree
```text
Operator-first programme
  -> R6: Business Meaning, daily/optional six-hour analysis, advisory findings and reports
     -> INT-01
        -> Owner facts -> qualified comparable windows -> deterministic facts/baselines -> findings -> advisory proposals -> staff action -> outcome review
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: R1D, FEAT-01.
Resource leases: intelligence. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Version metric definitions units/method/scope/quality and forbidden claims. Daily/default optional six-hour weekly/monthly tenantlocal; no hourly LLM job. Bounded owner queries/prepared event histories off realtime; compare same periods, exclude unreliable or configuration-changed windows. Store repeat fingerprints and lifecycle new/ack/investigating/actionplanned/unresolved/resolved/dismissed/reopened, append status events. Recommendation links customer action and outcome data. Advisory-only rule patch with historical coverage caveat/backtest; human click creates normal new rule revision. Model cannot auto-tune. EDA parameter minimum history thresholds approved in profile, insufficient data explicit.

## Data owners, storage and query/command consequences
Intelligence metricdefs, analysisruns, facts, baselines, findings, statusEvents,recommendations,actions,customer_recorded_actions,claimpolicies. No raw vision perframe corpus. Retention and purge all stores.

## Existing UI, controls and image-to-code acceptance
Finding page fact/change/coverage/evidence/recordaction buttons, comparison chart; reports read actual data or unavailable; generated beforecode.

## Required automated tests
Known counts/source100 query fixtures, model/configuration change, low coverage, late events fact revision, same finding repeats, completed action outcome vs false causation, cross-site permissions.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Manager opens recurring queue finding, records staffing action, marks it done; next interval current data recalculated with previous finding context; no rule changed until admin applies.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Pause scheduler; preserve factversions/actions; deterministic metrics remain; no impact live alerts.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
