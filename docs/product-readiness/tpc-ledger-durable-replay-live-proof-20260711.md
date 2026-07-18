# TPC Ledger Durable Replay Live Proof

## Result

`PASS` on Helm revision `321`.

The production Operations Ledger owner processed a synthetic tenant-scoped LPR
decision once, ignored the identical second delivery, dead-lettered a malformed
cross-tenant envelope, and preserved all records across a Helm-only service
restart.

## Evidence

- First delivery: `processed=1`, `deadLettered=0`, `failed=0`.
- Duplicate delivery: `processed=0`, `deadLettered=0`, `failed=0`.
- Malformed tenant-mismatch envelope: `published=0`, `deadLettered=1`.
- KGF and Pukalakkatt due replay queues: zero failed or pending work.
- Durable event count after restart: exactly `1`.
- Outbox after restart: `processed`, attempts `1`.
- Durable malformed-event dead-letter count after restart: exactly `1`.
- Dead-letter payload scan found no token, credential, authorization, cookie,
  API key, password, secret, or signed-URL material.

The restart was performed by changing the tracked
`operationsLedger.rolloutNonce` and deploying through Helm. No `kubectl`
mutation and no direct database mutation were used. Database access during proof
was read-only verification.
