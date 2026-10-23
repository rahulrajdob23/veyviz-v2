# Human cancellation and retry packet

Frozen human RPC packet. The final ordered AI-lock amendment in `ASTRA-F03-CANCEL-RULING.md` releases backend implementation. Cancellation source compiles and passes76 focused checks; actual PG races remain pending. Root is implementing Gateway/public contracts and browser actions while the owner prepares durable retry and committed interval authority.

Canonical command envelopes:

```json
{"command":"forensics.searches.cancel","payload":{"tenantId":"fixture-tenant","id":"owned-search-id","body":{"reason":"Optional human reason"},"internalToken":"<verified purpose-pinned internal JWT>"}}
{"command":"forensics.searches.retry","payload":{"tenantId":"fixture-tenant","id":"owned-predecessor-id","body":{"retryKey":"stable-client-key"},"internalToken":"<verified purpose-pinned internal JWT>"}}
```

`id` is the canonical existing lookup field. Cancel accepts an empty strict body or optional trimmed reason up to 500 characters. Retry requires a trimmed nonempty key up to 128 characters. Both require a verified human principal, current execution permission and committed camera/site authority. No caller source, person, interval, configuration or scope claim is accepted as authority.

Both return the existing `{data: projection}` response. Proposed additive projection fields for root-owned public contracts are `cancellation?: {code: 'user_cancelled', cancelledAt: ISO string, cancelledBy: string, reason?: string, cancelledTaskCount: nonnegative integer}` and `predecessorSearchId?: string`. Public status enums remain unchanged. Durable cancelled task JSON keeps existing internal `cancelled`/`cancelledAt` and adds actor/reason. Completed/failed/timed-out tasks and committed results remain intact. A final commit that acquires the search lock first wins; repeated cancellation replays existing state.

Cancellation locks the search and suppresses its pending/retry/processing dispatch attempts in one transaction. Dispatch checks current claim/task state immediately before external submission and fences stale ACK/retry/dead writes afterward. Already-dispatched computation may continue; cancellation does not claim physical worker abort.

AI result persistence currently locks AI job then search. Cancellation must avoid the inverse search-to-AI-job order. The owner application checks cancellation while holding the existing search lock; throwing rolls back AI payload, receipt and owner result application together. Legacy callback acceptance and projection currently use separate transactions; those operations must be combined under one search lock with cancellation checked before application/receipt persistence.

Retry creates fresh search/task/AI request identities through a shared post-verification start-authority routine; prior attempt stays immutable. For registered recordings, the new start request uses only prior committed recordingId/personIds and rehydrates faces, signed media URL, permission and execution configuration from current owners. Legacy approvedUrl sources have no canonical refresh contract and must not be claimed freshly available by copying an expiring URL. A durable tenant/predecessor/key receipt must replay an existing new attempt after lost response/double click; actor binding and predecessor metadata persistence need the exact migration lease.

Required proof remains actual PostgreSQL owner/transaction/dispatch tests for pre-claim, processing, in-flight/final race, late result, restart, repeated cancel/retry, old callback/new attempt, and foreign/revoked scope. Existing successful TLS/controlled synthetic worker proof is prerequisite evidence, not cancellation or inference-accuracy acceptance.
