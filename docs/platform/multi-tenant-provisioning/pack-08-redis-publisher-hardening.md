# Pack 08 — Redis Publisher: Identity Binding, Durability, Truthful Readiness

**Outcome:** an external AI vendor's high-rate event stream is attributable to the
authenticated publisher (not to whatever name it wrote in the message), survives bridge
restarts without loss or duplicate customer outcomes, can be revoked in seconds, and
reports per-publisher readiness that reflects observation rather than configuration.

**Depends on:** nothing — can start in Phase 1. Pack 07 wires it into the Enable-AI flow;
Pack 02 surfaces its per-publisher state in the portal.

## Current state (verified in this repo, 2026-08-04)

What is already good — keep all of it:

- Publisher records are tenant-scoped with hashed passwords
  (`services/redis-publisher-lifecycle/src/models/redis-publisher-access.model.ts:18-87`);
  passwords are 32 random bytes returned exactly once on create/rotate
  (`redis-publisher-access.service.ts:113-118,155-160,626-632`).
- The bridge's 8-step validation chain is a solid cross-tenant defence
  (`services/redis-publisher-bridge/src/redis-publisher-bridge.ts:140-213`): registered
  publisher → active → `tenant:<id>:<stream>` key shape → key-tenant matches publisher
  tenant → stream allowed → payload parses → payload tenant present → payload tenant
  matches key tenant.
- ACL lines are least-privilege: `~tenant:<tenantId>:<stream>` key patterns and only
  `+xadd +ping +hello` (`redis-publisher-access.service.ts:568-576`,
  `redis-publisher-acl-sync.ts:5-9`).
- Gateway Redis is TLS-only with AOF persistence
  (`deploy/helm/veyviz-hub/templates/redis-publisher-gateway.yaml:127-136`).

### CORRECTIONS 2026-08-19 — READ THESE BEFORE THE TABLE BELOW

The gap table was accurate on 2026-08-04 and is now stale in five places. Work shipped against it
in the intervening fifteen weeks. It is corrected here rather than rewritten, because the original
readings are the record of what was found; **a stale gap table is how a future lane rebuilds what
already shipped.** Every correction below was read out of source at `integration/mtp` `31e83123`,
not out of a changelog. See also the pack-14 R3 absorption map, which owns the split from here on.

| Row     | Correction                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **G1**  | **FIXED.** Publisher attribution now comes from the key prefix for `keySchema: v2` and only falls back to the claimed username for v1 — `redis-publisher-bridge.ts:235-238`, with a `key_schema_mismatch` refusal at `:257-263` and the per-publisher field at `redis-publisher-access.model.ts:74` (default `'v2'`). WI-1 is done; do not re-open the key shape.                                                                   |
| **G2**  | **FIXED.** Cursors are no longer in-memory: the bridge runs a consumer group (`XGROUP CREATE` `redis-publisher-worker.ts:446`, `XREADGROUP` `:577`) and acknowledges only after the forward and any dead-letter write have landed (`XACK` `:624`). The code carries the reason at `:621-622` — "Acknowledging first is how G2 lost messages."                                                                                       |
| **G3**  | **HALF FALSE.** The bridge half is fixed (see G2). **The analytics half is exactly as written and is the more serious of the two:** `services/analytics/src/services/analytics.service.ts:477` is still `let lastId = '$'` with a plain `xread` at `:481` — no group, no persisted cursor. Absorbed into pack-14 Phase C.                                                                                                           |
| **G6**  | **STILL OPEN, line reference drifted.** The Helm-boolean fiction is at `templates/extracted-owner-services.yaml:501-503`, not `:407-409`. Substance unchanged: `REDIS_PUBLISHER_DATA_PLANE_ACTIVE`, `REDIS_PUBLISHER_GATEWAY_REACHABLE` and `REDIS_PUBLISHER_ACL_STATUS` are all rendered from chart booleans, and `toRuntimeStatus` reads them back at `redis-publisher-access.service.ts:550`.                                    |
| **G10** | **STILL OPEN, line reference drifted.** `fields_json` is written wholesale at `redis-publisher-worker.ts:725`, under a single shared `MAXLEN ~ 20000` (`DEFAULT_TRIM_MAX_LEN`, `:133`) applied to both the forward `:681` and the DLQ `:729` — not `:250-282`. The per-publisher quota is still missing, which is the half that matters.                                                                                            |
| **G12** | **DECIDED, NOT OPEN.** `img:stream` is refused unless `REDIS_PUBLISHER_BRIDGE_ACCEPT_IMG_STREAM` is set — parsed default-off at `services/redis-publisher-bridge/src/runtime-config.ts:233`, enforced with reject reason `stream_has_no_consumer` at `redis-publisher-bridge.ts:285-291`. "Stop accepting the stream behind a flag" was WI-2's own named option and it shipped. Retirement of the stream itself is pack-14 Phase G. |

Also corrected while checking WI-7: **`context/DECISIONS.md` contains no D4.** WI-7 below cites an
owner decision that has never been taken. That is an owner item, not an engineering gap.

The verified gaps (each independently confirmed against source on 2026-08-04, **five rows since
superseded — see the corrections immediately above**):

| #   | Gap                                                                                                                                                                                                                                               | Evidence                                                                                                          |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| G1  | Publisher attribution is client-supplied: the bridge reads `publisher_username` out of the message fields and uses it to pick the publisher record, then strips it before forwarding                                                              | `redis-publisher-worker.ts:72-90,204-210`                                                                         |
| G2  | Cursors are in-memory only (`lastIds = new Map()`), initialized at `0-0` for every stream including newly registered ones, and advanced **before** `processMessage` is awaited                                                                    | `redis-publisher-worker.ts:135,145,161-164,203-211`                                                               |
| G3  | No consumer groups anywhere on the path: bridge uses `XREAD`; analytics consumes the forwarded streams with `XREAD` from `$`                                                                                                                      | `redis-publisher-worker.ts:188-196`; `services/analytics/src/services/analytics.service.ts:477-481`               |
| G4  | No dedup at the bridge; analytics only derives a fallback correlation id (`sourceStream:sourceMessageId:kind`); operations-ledger does dedup, analytics ingestion itself does not enforce it                                                      | `redis-publisher-worker.ts:229-248`; `analytics.service.ts:1772-1788`                                             |
| G5  | The canary is `PING` only and its result type pins `customerVisibleWrite: false` as a literal                                                                                                                                                     | `redis-publisher-access.service.ts:280-295`; `libs/shared/src/domain/redis-publisher.ts:127`                      |
| G6  | "Runtime status" is fiction derived from Helm booleans: `REDIS_PUBLISHER_ACL_STATUS` is the string `applied` whenever the gateway is enabled; `REDIS_PUBLISHER_LAST_ACL_REVISION` and `..._DEAD_LETTER_COUNT` are never set anywhere in `deploy/` | `templates/extracted-owner-services.yaml:407-409`; grep of `deploy/`                                              |
| G7  | The type declares `lastAcceptedEventAt`/`lastRejectedEventAt` but nothing ever sets them                                                                                                                                                          | `libs/shared/src/domain/redis-publisher.ts:108-109`; `redis-publisher-access.service.ts:475-521`                  |
| G8  | ACL reconciliation is a 60 s periodic sweep with no lock/lease and no event-driven trigger on revoke; it disables any `redis_*` user not in the desired set                                                                                       | `redis-publisher-acl-sync.ts:79-100`; `redis-publisher-runtime-registry-refresh.ts:58-83`; `runtime-config.ts:34` |
| G9  | Gateway Redis and bridge both default to 1 replica; raising the StatefulSet count would create N **independent** Redises, not replication                                                                                                         | `redis-publisher-gateway.yaml:84`, `values.yaml:447,464`                                                          |
| G10 | The DLQ stores the full rejected field array as `fields_json` in a tenant stream capped only by `MAXLEN ~20000`                                                                                                                                   | `redis-publisher-worker.ts:250-282`                                                                               |
| G11 | The canary accepts a full `redisUrl` (credential included) from the caller — the one-time password transits the operator's browser and our API to run a PING                                                                                      | `redis-publisher-access.service.ts:235-310`                                                                       |
| G12 | `img:stream` has no confirmed consumer in any service source (docs/tools only)                                                                                                                                                                    | repo-wide grep                                                                                                    |

Consequences worth spelling out: a bridge restart replays gateway stream history from
`0-0` (duplicates downstream, deduped only where operations-ledger is the owner), while a
crash after the in-memory cursor advanced but before the forward `xadd` loses that message
until the next restart-replay. Both failure modes exist **simultaneously**.

## Work items

### WI-1 — Bind publisher identity to the key, not the payload (fixes G1)

- New key schema: `tenant:<tenantId>:publisher:<publisherId>:<stream>`. The ACL grants
  each user only its own `~tenant:<t>:publisher:<p>:*` prefix, so Redis itself prevents
  writing under another publisher's name.
- Bridge derives `publisherId` from the key; `publisher_username` in the payload becomes
  ignored input (log once per publisher if present and mismatched, then drop).
- Migration: the parser accepts both key shapes behind a per-publisher `keySchema`
  field (`v1 | v2`); new publishers get v2; existing publishers are cut over one at a
  time (vendor changes its stream key, operator flips the field, old shape refused).
- Update in the same change: `TENANT_KEY_PATTERN` in `redis-publisher-acl-sync.ts:8-9`,
  `parseTenantStreamKey` in `redis-publisher-bridge.ts:70-91`, the lifecycle ACL builder
  (`redis-publisher-access.service.ts:312-358,568-576`), and every gate/test that pins
  the old pattern.

### WI-2 — Durable, exactly-once-downstream consumption (fixes G2, G3, G4)

- Bridge: `XGROUP CREATE` per gateway stream, `XREADGROUP` with a stable consumer name,
  `XACK` only after the downstream `xadd` succeeds, `XAUTOCLAIM` for abandoned pending
  entries. Cursor state lives in Redis (the group), not process memory.
- New streams start at `$` (from now), not `0-0`; backfill-on-registration becomes an
  explicit operator action, never a default.
- Keep stamping `source_stream` + `source_message_id` on forward (already done,
  `redis-publisher-worker.ts:239-247`); make the idempotency key
  `sourceStream:sourceMessageId` **enforced** at every consumer:
  - analytics: dedup at ingestion (short-TTL seen-set keyed on the idempotency key),
    not just correlation fallback;
  - operations-ledger: already dedups — verify with a replay test, don't rebuild.
- Analytics should move to a consumer group on the forwarded streams too (its `XREAD $`
  loses events across its own restarts); scope as a follow-on if the team splits work.
- Decide `img:stream` (G12): find its real consumer or stop accepting the stream behind
  a flag — do not keep forwarding into a void.

Acceptance (the pack's core proof): kill the bridge mid-batch under sustained synthetic
load; on restart, zero lost events and zero duplicate customer-visible outcomes.

### WI-3 — Per-publisher observed state (fixes G6, G7)

Lifecycle Mongo gains per-publisher observation fields:
`desiredAclRevision`, `appliedAclRevision`, `credentialVersion`, `lastAuthenticatedAt`,
`lastAcceptedEventAt`, `lastRejectedEventAt`, `lastRejectReason`, `deadLetterCount`,
`lastCanaryStage`, `lastCanaryAt`.

- The bridge reports acceptance/rejection/applied-revision to the lifecycle service.
  This is a new cross-service command: regenerate the internal command catalog
  (`pnpm run contracts:catalog`) and update the RPC adapter — mandatory repo process.
- `toRuntimeStatus()` (`redis-publisher-access.service.ts:475-521`) switches from
  env-derived flags to these observations; the Helm-boolean fiction
  (`extracted-owner-services.yaml:407-409`) is deleted, not papered over.
- Pack 02's portal consumes this state per publisher.

### WI-4 — Leased, event-driven ACL reconciliation (fixes G8)

- Single active reconciler via a lease (Redis `SET NX PX` on the gateway is sufficient);
  a second bridge replica must be a no-op, not a fight.
- Registry revisioning: lifecycle stamps a monotonically increasing revision on every
  publisher mutation; the bridge applies a revision, verifies each user (`ACL GETUSER`),
  then acknowledges `appliedAclRevision` per publisher (WI-3 fields).
- Revoke/rotate become event-driven: lifecycle notifies the bridge (same RPC channel as
  WI-3) to reconcile immediately. Target: **revocation effective ≤ 60 s worst case**,
  versus today's ≤ 60 s timer _plus_ backoff _plus_ no verification.
- Keep the 60 s sweep as the safety net behind the push.

### WI-5 — Truthful staged canary (fixes G5, G11)

Staged, persisted per publisher:

```
REGISTERED → ACL_APPLIED → TRANSPORT_AUTHENTICATED → SYNTHETIC_EVENT_ACCEPTED →
BRIDGE_FORWARDED → OWNER_PERSISTED → READ_MODEL_PROJECTED → CUSTOMER_VISIBLE →
WRONG_TENANT_REFUSED → READY
```

- The synthetic event is a real `XADD` with a reserved marker field, forwarded through
  the real bridge, persisted by the real owner, and read back through the product API;
  only then may `customerVisibleWrite` become true (unpin the literal in
  `libs/shared/src/domain/redis-publisher.ts:127` — a shared-lib contract change, so
  treat as cross-service).
- Credential handling: the server-side canary runs from the lifecycle service using a
  stored credential **reference**, never a caller-supplied URL containing the password.
  The one-time password is shown once at create/rotate and never accepted back.
- The wrong-tenant probe XADDs under another tenant's key with this publisher's
  credential and asserts Redis refuses it (ACL) and, belt-and-braces, the bridge would
  reject it.

### WI-6 — DLQ hygiene (fixes G10)

- Store rejection metadata + a payload hash + a redacted excerpt, not `fields_json`
  wholesale; full payload only into a quarantine keyed by hash with explicit retention.
- Per-publisher DLQ quota so one vendor cannot fill the gateway's 4 Gi PVC.
- Stable machine-readable rejection codes (the 8 chain reasons are already good names —
  freeze them as an enum in `libs/shared`).
- A replay tool gated on a platform permission (Pack 05), with an audit record.

### WI-7 — HA decision (owner decision D4)

Present the owner two costed options; do not default silently:

1. **Managed Redis/Valkey** for the gateway (streams + ACL support required) — least
   engineering, monthly cost, encryption and failover included.
2. **Self-run replicated Redis** (leader + replica + sentinel or cluster) — no managed
   fee, real operational burden, and the current chart cannot express it
   (replicas>1 today = independent servers, G9).

Either way the bridge becomes safely scalable only after WI-2 (groups) + WI-4 (lease).
Until then, pin both to 1 replica explicitly and document why.

## Repo gates this pack will trip

- `contracts:catalog` / `contracts:check` / `contracts:guardrails` (new bridge↔lifecycle
  commands).
- `libs/shared` DTO changes (canary type, rejection-code enum) are cross-service contract
  changes — coordinate all consumers in one change.
- `check:tenant-isolation:*` — key-pattern rules and any hard-coded stream shapes in the
  gates must move with WI-1.
- Helm parity (`audit-helm-runtime-bundle-parity`) for the env vars deleted in WI-3.

## Verification

- Restart/failover drill (WI-2 acceptance) scripted and repeatable in staging.
- Forgery drill: publisher A writes `publisher_username: B` (v1) and writes under B's key
  (v2) — both provably refused/ignored with audit records.
- Revocation drill: revoke → measure seconds to first refused XADD.
- Load: sustained multi-publisher soak with lag monitoring (consumer-group `XPENDING` /
  lag metrics exported); define the per-publisher rate limit before GA.
