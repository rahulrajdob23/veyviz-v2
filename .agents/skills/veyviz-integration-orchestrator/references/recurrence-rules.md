# Veyviz Recurrence Rules

Read only the sections relevant to the change.

## Identity And Tenancy

- Preserve top-level tenant authority through every wrapper and internal message.
- Use canonical camera identity; short IDs need valid floor or agent context.
- Keep public source IDs stable across alerts, deliveries, Watchlist, reports, and evidence.
- Treat client certificate activity, SAN, token scope, guard, port, policy, and IAM as one contract.

## Service Boundaries

- Keep business decisions and durable state with the domain owner, not API Gateway.
- Model both ends of every extracted dependency: caller mount/token, DNS, egress, target ingress, port, protocol, and guard.
- Make owner migrations reversible and prove tenant readback before removing a fallback.

## Media And Events

- Do not expose direct signed browser read URLs.
- Treat taxonomy, rule criteria, analytics facts, Ledger decisions, and reports as separate roles.
- Keep replay, dedupe, dead letter, and correlation for audit-critical flows.
- Never treat persisted media metadata as proof that the browser route can read/play it.

## Streams And Providers

- A stream is successful only after a usable first frame before the deadline.
- Distinguish transport, auth, ticket, publisher, camera, and resource failures.
- Keep generated credentials separate from operator-owned provider secrets.
- Prove provider acceptance with sanitized IDs; do not fabricate delivery proof.

## Runtime And Evidence

- Use Cloud Build, Terraform, and Helm for production changes.
- Keep source-of-truth configuration aligned with mounted runtime values.
- Do not turn a local/manual correction into a deployment claim.
- Treat evidence as current only when it matches the deployed digest/revision and intended tenant path.
