# TPC Ledger Restart And Readback Proof

Status: `PASS` for public API persistence, Helm-only restart, post-restart readback, and tenant isolation.

- Revision 218 changed only the Operations Ledger pod template through `operationsLedger.rolloutNonce`.
- Ledger pod UID changed after Helm upgrade.
- KGF and Pukalakkatt each created a disabled context, disabled rule, and non-email report preview through authenticated product APIs.
- Same IDs remained readable after restart.
- Cross-tenant context, rule, and report checks returned no leakage.
- No direct database mutation or kubectl mutation was used.

This closes restart/readback persistence proof. Durable outbox duplicate/dead-letter replay still needs a current business-event replay proof before final GO.
