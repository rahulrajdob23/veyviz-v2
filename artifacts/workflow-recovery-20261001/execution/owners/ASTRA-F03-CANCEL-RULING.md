# F03 / C05 bounded owner ruling

Astra medium reviewed the current owner/state-machine/store/AI application sources against the agreed matrix. Implement additive human cancel/retry routes; cancellation fences future result acceptance and does not promise to stop already-dispatched computation.

- Use current execution permission and committed job camera/site authority. Caller scope is not authority.
- Lock the search before choosing the race winner. Preserve completed tasks and already committed partial history. Cancel remaining active tasks with durable timestamp/actor/reason. Repeated cancel is idempotent; terminal final committed first is returned unchanged.
- Pending/retry dispatch suppression is in the same transaction. Recheck before dispatch and fence later dispatch ACK/retry against cancellation. Network in-flight races cannot guarantee physical abort.
- Both legacy callback and AI owner application must check cancellation inside the locked transaction before result payload, receipt or application writes. Internal cancelled-status preservation alone does not prevent result merging.
- Retry failed/timed-out/cancelled attempts through current start authority with new search/task/request identities and a predecessor link. Revalidate current scope, face, recording and execution configuration. Keep previous attempt immutable; a stable client retry key must have durable replay semantics.
- Existing internal cancelled enum and cancelledAt support additive cancellation metadata with public error/code without widening the public status enum.
- New recording jobs may add an optional owner-derived committed interval using actual authenticated Recordings tStart/tEnd. Ignore client authority claims. Enforce established boundary convention; older jobs without snapshot stay interval-unverified.

Required actual checks: cancel before claim, processing, in-flight/final race, late partial/final, restart, repeated cancel/retry, old callback/new attempt, revoked/foreign permission, exact/outside interval boundaries and legacy no-snapshot behavior.

Final ordered-lock amendment: AI enqueue, claim, result persistence and owner application acquire AI job then search. They check the authoritative cancelled search inside that transaction before committing work or results. Cancellation updates the search and legacy dispatch suppression in one transaction, then performs idempotent AI cleanup after commit with the same job-to-search order. Correctness does not depend on that cleanup completing. A pre-query of job IDs cannot fence a later enqueue. Legacy callback receipt, deduplication, projection and audits share one search-locked transaction. This amendment releases the backend implementation hold; required runtime races remain unproven until measured.
