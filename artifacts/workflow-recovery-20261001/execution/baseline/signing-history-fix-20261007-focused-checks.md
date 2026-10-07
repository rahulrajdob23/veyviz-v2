# Signing executor historical classification

Local source change only, on `codex/signing-history-classification` in the isolated policy audit review worktree, based on release commit `74c8fa70f34f6bb5fd96482674dea30d91890846`.

Reviewed scope: `astra-terminal-history-20261007.md`; full selected-record review input SHA256 `79c34987bfa315336b6e9ebdb5514ab1270c592e4c557ab4b9a193ec72b421ec`. Every existing source, same-run custody, pin, substitution, native identity and step-input comparison remains enforced. Different image digest is no longer mandatory when the exact reviewed immutable origin/source record is distinct. Identical digest/origin/resolved source, including metadata-only changes, cannot be retired.

Authenticated historical native FAILURE, queue-only EXPIRED and superseded SUCCESS return RETIRED_FAILURE, RETIRED_EXPIRED and RETIRED_SUCCESS respectively. Each preserves nativeStatus and describe path/SHA256; proof is null and proofEligible/retryEligible are false. Historical SUCCESS requires every submitted native step to be SUCCESS, with no nonzero exit code. Old artifacts do not become selected policy evidence.

Queue-only EXPIRED requires native positive queueTtl, parseable create/finish times and elapsed queue TTL, no execution timing/results, absent startTime or startTime exactly equal to finishTime, and no executed/unknown step statuses, pull timing, step timing, exit codes, outputs or step execution timestamps. Equal start/finish timestamps alone cannot qualify. Optional step input fields are read through PSObject properties so the same equality checks work under the executor's StrictMode 2.0.

The focused native PowerShell test exercises accepted FAILURE, queue-only EXPIRED with missing/QUEUED step states, superseded SUCCESS, same digest with distinct origin or source, and absent startTime. It rejects changed/missing custody pins, duplicate IDs, changed source/origin/config/step inputs, pending/unknown states, identical effective records, metadata-only differences, incomplete historical SUCCESS, invalid/missing queue evidence and native execution markers. Three historical outcome types each exercise zero selected coverage, 37 selected proofs remaining incomplete, and all 38 independent selected proofs completing the existing coverage selector.

Final command, exit 0:

```text
rtk proxy node --test --test-name-pattern 'retired signing terminal history|ordinary signing packets|selective signing retries' tools/deploy/invoke-veyviz-product-greenfield-deploy.test.mjs

PASS ordinary signing packets permit absent retirement history under native StrictMode
PASS retired signing terminal history requires exact custody and never provides effective coverage or retry
PASS selective signing retries defer incomplete records, cap effects and exhaust each expired admission once
tests 3; pass 3; fail 0; skipped 0; duration 13976.5651ms

rtk git diff --check
exit 0
```

The selective test retains the existing two-submission budget, original 38-job inventory, ambiguity rejection, exact source/origin retry bindings and exhausted-attempt refusal. Local test adapters use deterministic native records; they are source behavior checks, not authenticated remote admission or completion proof.

No cloud calls, image builds, signing jobs, pushes, rollout, primary index change, integration worktree change, Docker verification or heavy runtime workflows occurred. Root independently owns fresh remote custody/admission and integration. Existing early native WORKING snapshots remain immutable; fresh terminal records must be bound separately. No selected-image policy waiver or full-38 admission is claimed.
