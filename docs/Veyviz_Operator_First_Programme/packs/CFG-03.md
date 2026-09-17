# CFG-03 — Provider certification and per-camera activation trial

**Release:** R3 | **Classification:** CORE / FIX

## Product problem and result
A checkbox is not proof a feature works on the particular camera/provider.

## Position in the product tree
```text
Operator-first programme
  -> R3: Existing Drawing -> form-based Rules -> Alert Taxonomy -> Alerts -> Notifications
     -> CFG-03
        -> Provider/service-client qualification -> operator offers feature -> assigned camera -> measured checks -> exact applied revision -> trial -> active
        -> automatic checks -> staging proof -> manual product walkthrough
```

## Execution dependencies and exclusive ownership
Dependencies: CFG-01.
Resource leases: topology, identity. Actual files resolve through controls/RESOURCE_OWNERSHIP.json and the execution-time source inventory. No package can guess an external connector repository.
Branch/worktree: one lane on the selected integration branch; record branch/base SHA/worktree/lease before editing. Global contract/permission/lockfile edits go through the single steward.

## Concrete implementation steps
Implement check request/result/expiry records with version, value/bound, evidence, producer and safe remedy. Provider capability manifest declares outputs/scopes/taxonomy and measured limits; qualification evidence tied to model+recipe+cell. Veyviz requests camera tests via approved provider job/pull route, Connector checks source metrics; if absent registered capability return not-supported, not pass. Trial protocol has known expected fixture or operator observation and latency/schema/media readback. Profile gates unknown/fail; warnings allowed only if explicit policy and logged acknowledgement. Invalidate affected checks on model/view/frame/privacy/config change. Display blocked reason and Retry; feature cannot self-assert ACTIVE.

## Data owners, storage and query/command consequences
Topology camera assignments/readiness/config operations; provider certification owner under existing operator administration; all commands identity-authenticated. New supplier endpoints TARGET_NOT_DEPLOYED until advertised.

## Existing UI, controls and image-to-code acceptance
Readiness panel: measured result vs required value, check time, remedy, trial status; operator certification is Web-first; customer cannot select uncertified provider.

## Required automated tests
Provider lies applied mismatch; sensor connected but no frame; poor image; unsupported metric; expired test; fail before paid grant irrelevant; removed capability midtrial; race revision changes.
Every test records command, commit, inputs, expected, actual, output and evidence class. A unit fixture is not a provider certification. Include tenant/site/camera negatives on every data-return path.

## Staging and manual product verification
Operator certifies test provider; admin tests one camera; deliberately lower frame quality; get blocked remedial UI; restore and see active after recorded trial.
No later phase is made customer-visible before earlier release gates. R8 is explicitly held. Package creation does not execute these tests.

## Failure / rollback
Set assignment setup-required/degraded; stop new configured inference according to revocation; keep last valid evidence.

## Exit handoff
Product outcome; changed files; source requirements covered; desired/applied/migration versions; actual tests; image paths/maps/design approval; permission negatives; data deletion proof; known blockers; merge order; rollback; exact source and deployed SHA separately. Re-run tests after merge. See controls/COMMON_AGENT_CONTRACT.md.
