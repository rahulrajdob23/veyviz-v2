# Rameez dashboard demo seed

## Current live result: prerequisites missing

Read-only Cloud Build `8b869e5b-9403-4c4d-8a8b-d8278baa0377` (asia-south1),
25 October 2026 at 06:21 UTC, confirmed:

- Tenant: `rameez-supermarket`; site: `Supermarket-UK` / Rameez Supermarket.
- Reporting timezone: `Europe/London`; business-day start: `07:00`; policy version: 1.
- Fifteen permitted cameras, including Entrance, Gate and labelled replay/model-test cameras.
- No saved `site_operator_fact_configurations` approval.
- No tenant exact crossings or crossing progress found.
- The live `analytics-exact-crossing-config` ConfigMap contains `{}`.

Authoritative Topology owner read through the deployed Analytics image in Cloud Build
`8b185100-f1bb-4c84-86c0-12e1d9278464` additionally confirmed **no applied exterior
boundary set** and exact crossing **disabled**, at 06:30 UTC. This is more than an
empty dataset. Merely inserting older Redis occupancy messages cannot fill this graph.

The human selected a **demo setup for the sample graph**. No sample data, approval,
calibration-readiness receipt, Helm change or deployment was executed in this task.

## Run from Windows PowerShell

Requires Windows PowerShell 5.1+ and an existing Google Cloud CLI sign-in with staging
Cloud Build submission and cluster access. Node, Python, MongoDB and Docker are not
needed on the laptop. Cloud Build runs contract checks and the deployed Analytics owner.

From `E:\vw\veyviz-mobile-app-v2`:

```powershell
.\tools\operations\Invoke-RameezDashboardSeed.ps1
```

Default is **read-only**. It prints current blockers and saves `cloudbuild.json`, the
Cloud Build ID/metadata, full Cloud log and `result.json` in a fresh directory below
`artifacts\rameez-dashboard\`. A successful job with `ready: false` means the inspection
worked, not that seeding is ready. It creates `seed-plan.json` only when setup is ready.

After all prerequisites below are met, use the exact plan emitted by inspection:

```powershell
.\tools\operations\Invoke-RameezDashboardSeed.ps1 -Execute `
  -PlanPath 'E:\vw\veyviz-mobile-app-v2\artifacts\rameez-dashboard\<inspection-folder>\seed-plan.json'
```

`-PrepareOnly` writes the exact Cloud Build request without submitting it. `-OutputDirectory`
selects a new receipts directory; an existing directory is refused. The launcher never
changes local gcloud account/project defaults and never changes cluster resources.

## One-time demo activation still required

1. Establish a clearly labelled demo person-counting source through the application's
   normal camera, drawing and processor-readiness flow. Its applied entrance line must
   target this site and be classified as a site exterior entry. The source must actually
   acknowledge applying its configuration; the seeder does not manufacture readiness.
2. A genuine Rameez tenant administrator must approve the derived exterior set and a
   synthetic opening baseline in site **People counting**. The baseline must be within
   the active policy and last 24 hours. For the demo, the admin confirms coverage of the
   demo scenario, not an assertion about the shop's physical entrances. Keep labels explicit.
3. Through the canonical staging Cloud Build/Helm release, enable exact-crossing v2 and
   configure every approved demo boundary for dedicated publisher `rameez-dashboard-demo`.
   The source key must be publisher scoped, for example
   `tenant:rameez-supermarket:publisher:rameez-dashboard-demo:analytics:footfall`.
   Use the exact owner-derived camera/boundary IDs and a dedicated publisher generation.
   Preserve other tenants, real AI publishers, all current image digests and runtime settings.
   Ensure this site is admitted by the deployed Dashboard stats stream setting/trial scope.
4. Verify existing exact-crossing indexes/transactions and progress storage through the
   normal owner activation gates. The seeder verifies readiness; it creates no index or TTL.
5. Rerun inspection. Proceed only when `ready: true` and a fresh `seed-plan.json` exists.

These are real application prerequisites. The launcher deliberately cannot substitute a
cloud service account for the human approval or silently perform a shared staging release.

## What execution writes

The fixed plan contains tenant/site, seed ID, approved baseline instant, end instant and
60 observations. It reports entry/exit deltas with stable source IDs, sequences and the
v2 progress contract. Other demo exterior boundaries receive zero-crossing progress.
All source labels say `SYNTHETIC DASHBOARD DEMO`.

The Cloud job calls the **deployed** `ExactCrossingBridgeAdapter`, reusing its scope,
index, transaction, immutable-ledger and progress checks. It verifies results with the
same `SiteEstimateHistoryReader` used by the main chart. It does not write Mongo records
directly, publish alerts, change camera streams or create a human approval. It refuses
existing real/other-seed crossing history and occupancy corrections for these boundaries.

Keep the plan unchanged for retries. A failed/ambiguous write can already have committed;
the same plan replays stable IDs. Do not create a new seed ID/generation to retry a failure.
The script does not reset sequences, append another unrelated run or delete old records.

## Verification and limits

Final-source Cloud Build `638691d2-7a5f-4501-bde6-0597949e3a4e` (asia-south1) passed
all four contract self-checks. Full Windows PowerShell launcher invocation submitted and
retained successful read-only build `11127119-e0a4-49ab-9837-7b61debd371b`, which returned
the same three blockers and `writesAttempted: 0`. Originals are below
`artifacts/rameez-dashboard-seed-20261025/{final-contract-checks,final-inspection}/`.

Cloud-only self-checks cover target refusal, missing/changed setup, refusing a real publisher,
deterministic IDs, exact nonnegative balances, sequence/time/progress coverage, zero samples
and bounded plans. Default inspection is verified against the actual staging owner.

Actual seed writes and browser graph readback remain **not run** while prerequisites are
missing. The main chart shows rolling 24-hour history; a stopped feed eventually becomes
stale. The site follows London time, including DST; plans use unambiguous UTC instants.

Synthetic events can also appear in Analytics and Reports. Mark exported demonstrations
accordingly. Accepted facts are retained history; stopping the script does not remove them.
No destructive cleanup/rollback command is supplied. Remove future demo admission through
a reviewed narrow Helm change when no longer needed, preserving retained facts.

An earlier inspection build `ec6c15e8-2482-4c97-a390-d9e5dbcb0bf6` completed but is
**invalid discovery evidence**: PowerShell expanded Mongo field names before submission.
Corrected inspection transported source as base64; subsequent live owner reads independently
confirmed the actual tenant/site. One oversized prepared submission was rejected before
Cloud execution; the delivered launcher chunks source arguments below the 10,000-character
Cloud Build argument limit. Neither attempt performed data writes.
