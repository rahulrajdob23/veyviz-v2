Contract-change requests to L0. One file per request: <lane>-<n>.md with what/why/exact types or commands/consumers. L0 implements on mtp/l0-contracts and merges first in the next train.

## Closure ledger

L0 closes requests on `mtp/l0-contract-closures`. A request file usually lands with its own
lane's branch, so a request can be closed here before its file is visible in this directory —
which is exactly why the ledger is kept separately from the files.

| Request | Part                                                  | State                                                                                                                                                                                     |
| ------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `l1-1`  | §1 IAM refuses `platform.*` outside governance tenant | **Not L0.** L2's.                                                                                                                                                                         |
| `l1-1`  | §2 breaker failure-classification hook                | **Closed.** `InternalRpcOptions.recordFailure`. Default unchanged, so L1's `KNOWN LIMITATION` test stays green until L1 adopts it.                                                        |
| `l3-1`  | gateway `GET /api/platform/tenants`                   | **Not L0.** L1's, and L1 reports it merged.                                                                                                                                               |
| `l3-1`  | second ask: browser-safe subpath on `@veyviz/shared`  | **Closed.** `exports` map with `./domain/*`; both legacy `dist/` forms kept as passthroughs.                                                                                              |
| `l4-1`  | Part 1 `TenancyModule` import                         | **Not L0.** L1's module boundary.                                                                                                                                                         |
| `l4-1`  | Part 2 `tenancy.ai-integration.*` names and types     | **Closed in contract.** Names and wire shapes declared. The generated catalog cannot move until L4's controller merges — it is generated from handlers, and hand-editing it is forbidden. |
| `l4-1`  | Part 3 operation-type seam in the saga engine         | **Not L0.** L1's engine.                                                                                                                                                                  |
| `l4-1`  | Part 4 service-client purpose vocabulary              | **Closed.** `SERVICE_CLIENT_CAPABILITY_PURPOSES`, names only, gate-pinned to device-identity's private map.                                                                               |
| `l4-1`  | Part 5 register `ai_integrations`                     | **Closed**, plus the `tenant_create_requests` gap the request flagged.                                                                                                                    |

### Handoff to L4 when it adopts the shared types (Part 2)

The shared `AiIntegrationReadinessGate.at` is an **ISO string**, not the `Date` the aggregate
stores — the Nest TCP transport JSON-serializes the payload, so a `Date` would be a contract that
is false at the reader. L4's module compiles today only because it keeps duplicate local wire
types; the moment it imports `AiIntegrationRecord` from `@veyviz/contracts`, the stored `Date`
stops being assignable. So when L4 adopts these types:

1. At the serialization boundary (`ai-integration.service.ts`, where the record is built for the
   RPC response — the review pointed at ~line 472, the unchanged `...gate` spread), call
   `gate.at?.toISOString()` so the wire value is a string.
2. Delete the local `AiIntegrationRecord` / `AiIntegrationReadinessGate` / `AiCameraAssignmentView`
   / `CreateAiIntegrationInput` copies and import them from `@veyviz/contracts`.

`tools/contracts/ai-integration-serialized-shape.assert.test.mjs` proves the serialized (Date →
string) shape is assignable and a `Date` gate is not, so a regression on this is caught in L0's
own suite rather than at L4's build.

### Open, recorded, not decided

- **`ai_integrations` inside a purge survivor** (raised in `l4-1` §5). Tenancy survives tenant
  purge because it keeps the tombstone, but `ai_integrations` holds tenant BUSINESS data — which
  cameras a customer bought AI for. Pack 06's deletion chain owes an answer: exempt the collection
  and purge it with the tenant, or state the retention deliberately. Recorded on
  `TENANT_PURGE_SURVIVORS` in `libs/contracts/src/tenancy-commands.ts`. Nothing purges it today,
  because tenancy has no purge command at all.
- **Nothing enforces `ownsCollectionsOrTables` against the collections a service actually
  declares** (also raised in `l4-1` §5). `tenant_create_requests` was missing from the list from
  the day L1's scaffold merged and no gate noticed. The list is now correct; the missing gate is
  L10's to build.
