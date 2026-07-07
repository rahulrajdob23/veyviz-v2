# ADR-006 Redis Stability and Eventing Strategy

Status: draft

Scope: Redis ownership, usage classes, TTL/retention rules, Redis loss behavior, and where NATS JetStream may add value after phase 1. This ADR does not redesign connectivity, tenant contracts, ingress, databases, or object storage.

## Locked Rules

- Redis must not be the durable source of truth for critical business workflows.
- Do not introduce a full broker/eventing replacement in phase 1.
- Preserve existing Redis integration contracts during phase 1 only where they are already live and bounded.
- Keep source-of-truth data in PostgreSQL, MongoDB, and GCS.
- Watchlist durable state must move to MongoDB authority for phase 1; Redis may remain only as cache/change transport.

## Decision

Phase 1 keeps Redis as managed transient infrastructure with three approved classes:

| Class | Meaning | Required boundary |
| --- | --- | --- |
| Cache | Rebuildable projection or acceleration layer | Must have a durable rebuild source in PostgreSQL, MongoDB, or GCS; TTL preferred unless intentionally rebuilt on deploy/startup |
| Coordination | Short-lived session handle, ticket, lock, lease, counter, idempotency marker, or rate-limit bucket | TTL required; security-sensitive paths fail closed or force reauth when Redis is unavailable |
| Stream/replay | Bounded transient stream, list, pubsub, or fanout channel | Must have `MAXLEN`, TTL, explicit trimming, or documented no-retention semantics; accepted events persist to a durable store |

Redis persistence, snapshots, or managed Redis HA may improve availability. They are not a business-data restore strategy.

NATS JetStream is not required in phase 1. It is a phase-2 candidate only for event streams that need durable replay, acknowledgements, consumer groups, backpressure, or dead-letter handling.

## Redis Class Matrix

| Use | Class | Current key/env | Owner | Current TTL/retention | Durable authority | Phase 1 rule |
| --- | --- | --- | --- | --- | --- | --- |
| Web auth session handles | Cache + coordination | `REDIS_URL`; `auth:session:v1:<handle>` | Web app | `AUTH_SESSION_TTL_SECONDS` default 28,800s; actual TTL is at least access-token expiry plus 300s | Keycloak PostgreSQL and auth flow | Allowed; Redis loss forces reauth/session refresh, not user loss |
| API websocket ticket replay | Coordination | `WS_TICKET_REDIS_URL` or `REDIS_URL`; `ws:ticket:jti:<jti>` | API gateway | `WS_TICKET_TTL_MS` default 60,000ms; min 5,000ms; max 300,000ms; replay marker TTL is remaining ticket lifetime | Domain stores behind APIs | Allowed; if Redis is configured but unavailable, ticket validation must fail closed |
| Signaling websocket/session ticketing | Coordination | Signaling Redis env/keys | Signaling service | Short-lived websocket ticket/session TTLs; current defaults are operational, not durable | Domain stores and signaling auth flow | Allowed only as ephemeral connection control |
| API rate limits | Coordination | Gateway rate-limit keys | API gateway | `API_RATE_LIMIT_TTL_MS` default 60,000ms; limit default 120 | Request logs/domain stores as needed | Allowed; no business record may exist only in rate-limit state |
| AI camera registry | Cache + stream/replay | `AI_REDIS_URL` DB 2; `ai:cameras`; `ai:camera:<id>`; `ai:camera:events` | Topology | No durable TTL observed for registry keys; event stream must be bounded | MongoDB topology/camera/device models | Allowed only as rebuildable projection; phase 1 must define rebuild and bound event stream |
| Occupancy ingest | Stream/replay | `REDIS_STREAM_KEY=img:stream`; `REDIS_STREAM_MAXLEN`; `REDIS_STREAM_TRIM_EVERY` | Topology | `REDIS_STREAM_MAXLEN=20000`; consumer trim every 250 reads; producer contract uses `MAXLEN ~ 20000` | MongoDB occupancy events/rollups/live state | Allowed as transient transport; accepted data persists to MongoDB |
| Analytics perimeter ingest | Stream/replay | `analytics:perimeter` | Analytics | Producer contract recommends `MAXLEN`; no durable guarantee without enforcement | MongoDB perimeter events/perimeter state | Allowed only with producer `MAXLEN` or consumer trim before phase-1 acceptance |
| Analytics footfall ingest | Stream/replay | `analytics:footfall`; optional `analytics:stream` | Analytics | Producer contract recommends `MAXLEN`; replay can duplicate counts without idempotency | MongoDB analytics history after accepted ingest | Allowed only when bounded and duplicate behavior is documented |
| LNPR compatibility ingest | Stream/replay | `LNPR_STREAM_KEY=analytics:lnpr` | Analytics | Compatibility path; current examples do not prove enforced trimming | MongoDB `lnpr_events`, `lpr_visit_sessions`, LPR policy/purpose collections | Allowed only as bounded compatibility while HTTP/mTLS canonical ingest remains preferred |
| Alerts realtime fanout | Stream/replay | `alerts:realtime` Redis pubsub | Alerts | Pubsub has no retention | MongoDB alerts; GCS alert snapshots/clips | Allowed as ephemeral UI fanout; API refresh must recover missed updates |
| Watchlist cache/change stream | Cache + stream/replay | `WATCHLIST_REDIS_URL` DB 1; tenant watchlist keys; `watchlist:change:stream` | Watchlist | Change stream maxlen default 20,000; match list trimmed to 500; people/config/subscriber keys currently have no durable TTL | MongoDB watchlist people, face metadata, matches, subscribers, sync config; GCS face objects | Redis-only authority is a phase-1 blocker; after Mongo authority exists, Redis may serve cache/delta only |
| Forensics legacy/reserved Redis | None unless explicitly ephemeral | `FORENSICS_REDIS_URL` DB 3 | Forensics | `FORENSICS_SEARCH_TTL_MS=86400000` appears in env, but current service uses PostgreSQL | Cloud SQL PostgreSQL forensics DB | Do not use Redis for durable search/task/result/callback/audit state |
| Integration dispatcher wakeups/locks | Coordination + stream/replay if implemented | Dispatcher-specific keys/streams | Owning integration service | TTL required for locks/wakeups; stream retention must be bounded | MongoDB/PostgreSQL outbox and integration config | Allowed only as wakeup/lease layer over durable outbox/config |
| Reports cache/job acceleration | Cache or coordination if added | Future Redis keys | Reports | TTL required | MongoDB report settings/source reads; GCS report files | Allowed only for acceleration; generated reports and pointers remain durable elsewhere |

## Workflows That Cannot Rely On Redis As Durable Truth

| Workflow | Durable authority | Redis may do | Redis must not do |
| --- | --- | --- | --- |
| Keycloak identity/auth config | Cloud SQL PostgreSQL | Session-handle acceleration outside Keycloak | Store realms, users, clients, credentials, or admin config |
| Forensics | Cloud SQL PostgreSQL | Future dispatch wakeups or transient locks | Store searches, tasks, callbacks, results, evidence metadata, dispatch attempts, or audit trail |
| Tenant contract/control plane | MongoDB control-plane data in phase 1 | Cache derived menus/capabilities if rebuildable | Own tenant contract, deployed packs, capabilities, env profile, isolation tier, or connectivity mode |
| Topology | MongoDB topology models | Derived AI camera registry/cache | Own sites, floors, zones, cameras, agents, devices, service clients, certificates, or IAM |
| Alerts | MongoDB metadata and GCS objects | Pubsub/fanout/cache | Own alert records, taxonomy, daily rollups, media pointers, or notification audit state |
| Analytics/LNPR/LPR | MongoDB analytics/LPR collections | Transient ingest stream | Own accepted event history, visit sessions, policies, or count totals |
| Watchlist | MongoDB metadata and GCS face objects | Cache, bounded delta stream, snapshot wakeup | Own people, faces, matches, subscribers, sync config, signing settings, or baseline snapshot |
| Recordings | MongoDB metadata and GCS media | Optional short-lived cache | Own recording records, media objects, object pointers, or playback entitlements |
| Reports | MongoDB settings/source reads and GCS generated files | Optional short-lived cache/job lease | Own report settings, generated report records, object pointers, or files |

## TTL Matrix

| Item | Store/class | Current value/default | Owner | Phase 1 rule |
| --- | --- | --- | --- | --- |
| Web auth session handle | Redis coordination/cache | `AUTH_SESSION_TTL_SECONDS=28800`; actual TTL at least access-token expiry plus 300s | Web app | Keep explicit TTL; Redis loss forces reauth/session refresh |
| API websocket ticket | Redis coordination | `WS_TICKET_TTL_MS=60000`; min 5,000ms; max 300,000ms | API gateway | Keep short TTL and replay marker; fail closed if configured Redis is unavailable |
| API rate-limit window | Redis coordination | `API_RATE_LIMIT_TTL_MS=60000`; `API_RATE_LIMIT_MAX=120` | API gateway | Keep as operational control only |
| GCS signed URL | GCS/object access | VM env `SIGNED_URL_TTL_SECONDS=300`; code default 3,600s if env omitted | Alerts/recordings/reports storage clients | Use explicit env in Kubernetes; do not depend on code default drift |
| Signed URL memory cache | In-process cache | `SIGNED_URL_CACHE_TTL_SECONDS=30` | Alerts/recordings/reports services | Cache only; regenerate from durable object pointer |
| Service-client bootstrap token | MongoDB TTL index | `SERVICE_CLIENT_BOOTSTRAP_TOKEN_TTL_MINUTES=10`; DTO max 60 minutes | Topology/control plane | Keep Mongo TTL index on `expiresAt`; not Redis |
| Device bootstrap token | MongoDB TTL index | Default 10 minutes; DTO max 60 minutes | Topology/control plane | Keep Mongo TTL index on `expiresAt`; not Redis |
| Policy audit expiry | MongoDB TTL index | `POLICY_AUDIT_RETENTION_DAYS` default 365 | Topology/control plane | Keep product/compliance retention explicit |
| Integration replay window | MongoDB config | `replayWindowSeconds` default 300 | Topology/integration dispatcher | Replay window is contract/config; Redis may only wake consumers |
| Watchlist change stream | Redis stream/replay | `WATCHLIST_CHANGE_STREAM_MAXLEN=20000` default | Watchlist | Keep bounded; clients that fall behind use snapshot recovery |
| Watchlist match projection | Redis cache/list today | Current implementation trims match list to 500 | Watchlist | Projection only; durable match history must be MongoDB-owned |
| Occupancy stream | Redis stream/replay | `REDIS_STREAM_MAXLEN=20000`; `REDIS_STREAM_TRIM_EVERY=250` | Topology | Keep producer `MAXLEN` plus consumer trim |
| Analytics streams | Redis stream/replay | Producer contract says `MAXLEN`; no universal consumer trim observed | Analytics | Enforce producer `MAXLEN` or consumer trim before phase-1 acceptance |
| LNPR compatibility stream | Redis stream/replay | `LNPR_STREAM_KEY=analytics:lnpr`; boundedness not proven in current examples | Analytics | Add explicit bound or retire via canonical HTTP/mTLS path |
| Forensics search expiry | PostgreSQL domain data | `FORENSICS_SEARCH_TTL_MS=86400000` exists in env; current Postgres service has no Redis authority | Forensics | If search expiry is required, enforce in PostgreSQL cleanup/retention, not Redis |
| RTSP publish/read JWTs | JWT coordination | Publish default 90s; read default 60s; min 15s; live HD max default 600s | API gateway/live services | Token TTL only; entitlement state remains in durable stores |
| Device mapping decision cache | In-process cache | `DEVICE_MAPPING_DECISION_CACHE_TTL_MS=10000` | Topology/API gateway owners | Cache only; durable mapping state remains MongoDB |

## Retention Matrix

| Data/path | Current retention | Enforcement today | Phase 1 retention decision |
| --- | --- | --- | --- |
| Redis `img:stream` occupancy | About 20,000 stream entries | Producer `MAXLEN ~ 20000`; topology consumer trim every 250 reads | Keep bounded transient retention; MongoDB stores accepted rollups/events |
| Redis `analytics:perimeter` | Contract expects bounded stream | Producer contract recommends `MAXLEN`; consumer-side trim not proven | Add enforced `MAXLEN` or consumer trim |
| Redis `analytics:footfall` / optional `analytics:stream` | Contract expects bounded stream | Producer contract recommends `MAXLEN`; duplicate replay behavior needs documentation | Add enforced bound; persist accepted records/totals to MongoDB |
| Redis `analytics:lnpr` | Compatibility only | No complete repo proof of enforced bound | Add bound or retire during HTTP/mTLS cutover |
| Redis `watchlist:change:stream` | 20,000 entries by default | `WATCHLIST_CHANGE_STREAM_MAXLEN` | Keep bounded; stale clients recover by full snapshot |
| Redis watchlist match projection | 500 most recent projection entries | Current list trim to 500 | Keep only after MongoDB owns durable match history |
| Redis watchlist people/config/subscribers | No safe durable TTL observed | Redis keys are current implementation state | Must not be sole copy in phase 1; migrate authority to MongoDB |
| Redis AI camera events/registry | No complete durable TTL observed | Derived registry/events in Redis | Define rebuild from MongoDB and bound events |
| Redis `alerts:realtime` | No retention | Pubsub only | Keep no-retention fanout; clients refresh from MongoDB-backed API |
| MongoDB `perimeter_events` | 30 days | TTL index on `tsDate` | Keep unless analytics product retention says otherwise |
| MongoDB policy audit | 365 days default | TTL index on `expiresAt` | Keep explicit compliance/product decision |
| MongoDB service/device bootstrap tokens | Until `expiresAt` | TTL index with `expireAfterSeconds: 0` | Keep short-lived bootstrap behavior |
| PostgreSQL forensics | No Redis TTL authority | Durable tables/migrations | Define product retention/cleanup in PostgreSQL; back up with Cloud SQL |
| GCS alerts/watchlist/recordings/reports | Bucket lifecycle policy owned by ops | `vm-setup/create-buckets.ps1` provisions buckets/lifecycle | Phase 1 must document lifecycle, versioning, and restore method per bucket/prefix |
| Cloud SQL Keycloak | Per Cloud SQL backup/PITR policy | Managed backups/PITR | Retention owned by platform/identity |
| Managed MongoDB | Per provider backup/PITR policy | Provider backups plus pre-cutover dump | Retention owned by platform/domain owners |

## Redis Stability Requirements

- Use managed Redis with TLS and private network exposure.
- Use dedicated ACL users for external AI publishers; do not give external producers the shared default credential.
- Namespace tenant-bearing keys by tenant and service.
- Every stream/list that can grow must have `MAXLEN`, TTL, or explicit trimming.
- Every key used for coordination must have an expiry.
- Every Redis use must name its durable authority and rebuild source.
- Every critical consumer must define duplicate-delivery, missed-delivery, Redis-restart, and stream-trim behavior.
- Redis memory, connection count, rejected connections, stream length, consumer lag, and command errors must be observable.
- Security-sensitive flows must fail closed or force reauth when Redis is configured but unavailable.
- Staging must include a Redis flush/recreate drill before phase-1 acceptance.

## Phase 1 Decisions

Keep in Redis:

- Web session handles, websocket tickets, rate limits, locks, leases, counters, and idempotency markers with TTL.
- Derived AI camera registry after rebuild/boundedness is documented.
- Occupancy `img:stream` as bounded transient ingest.
- Analytics `analytics:perimeter`, `analytics:footfall`, and optional `analytics:stream` after retention is enforced.
- LNPR `analytics:lnpr` only as bounded compatibility.
- Alert realtime pubsub as no-retention fanout.
- Watchlist cache/change-stream compatibility only after MongoDB owns durable watchlist state.

Move out of Redis or block acceptance:

- Watchlist people, face metadata, match history, subscribers, sync config, signing settings, and baseline snapshot when Redis is the only copy.
- Any forensics state described by older docs as Redis-backed durable search/task/result state.
- Any tenant contract/control-plane truth, capability pack decision, isolation tier, or deployed-pack state.
- Any workflow where a Redis flush deletes the only copy of critical business data.

## Phase 2 JetStream Fit Analysis

JetStream could add value later for:

| Candidate | Why JetStream may help | Required before adoption |
| --- | --- | --- |
| Watchlist sync events | Durable per-client replay for person/face/match/subscriber changes | MongoDB source of truth, snapshot recovery, event schema, idempotency keys, consumer ownership |
| Topology/control-plane events | Replayable `topology.changed`, `tenant.capability.changed`, runtime-controller reconciliation wakeups | Tenant contract ADR alignment, subject taxonomy, rollback plan |
| Alert notifications | Durable `alert.created`/`alert.updated` fanout with ack/DLQ | MongoDB/GCS authority, notification idempotency, UI/API refresh path |
| Recording pipeline | `recording.ingested`, processing requested/completed, retry/DLQ | MongoDB/GCS authority, media object immutability rules |
| Forensics dispatch/callback | Durable processor orchestration and callback receipt with retries | PostgreSQL outbox authority, dedupe keys, retry policy, DLQ ownership |
| Analytics telemetry | Replay/backpressure/consumer groups for perimeter, occupancy, footfall, LNPR if Redis compatibility becomes operationally weak | Idempotent event model; duplicate handling for counters/totals; producer cutover bridge |
| Integration dispatcher | Durable wakeups and per-subscriber delivery coordination | Outbox/config authority, subscriber replay windows, delivery audit |

Do not introduce JetStream for:

- Phase 1 as a required dependency.
- Replacing PostgreSQL, MongoDB, or GCS.
- Storing media/object payloads.
- Web auth sessions, websocket tickets, rate limits, locks, or simple caches.
- Replacing existing Redis producer contracts without bridge, dual-run, producer cutover, and rollback.
- Footfall or counter replay until idempotency prevents duplicate totals.
- Connectivity redesign, tenant isolation redesign, or runtime-controller redesign.

## Validation Matrix

| Validation | Method | Required result | Phase gate |
| --- | --- | --- | --- |
| Redis inventory | Enumerate env vars, keys, streams, lists, owners, classes, TTLs, retention, durable authorities, and rebuild sources | Every Redis use maps to cache, coordination, or stream/replay with a named owner | Phase 1 |
| Redis source-of-truth audit | Flush/recreate Redis after seeded Keycloak, forensics, topology, alerts, watchlist, analytics, recordings, reports workflows | No critical business data is lost | Phase 1 |
| Watchlist Redis-loss drill | Create person, face, sync config, subscriber, and match; flush DB 1; restart service | MongoDB/GCS-backed state remains; Redis projection/change stream rebuilds or clients snapshot recover | Phase 1 blocker |
| Stream boundedness | Load `img:stream`, `analytics:*`, `watchlist:change:stream`, and AI camera event streams | All growing streams/lists remain bounded by `MAXLEN`, TTL, or trim | Phase 1 |
| Duplicate delivery | Reprocess Redis stream entries or replay equivalent payloads | Consumers are idempotent or duplicate behavior is explicitly bounded and documented | Phase 1 |
| Missed transient pubsub | Drop `alerts:realtime` delivery and refresh UI/API | Durable alert state remains readable from MongoDB-backed API | Phase 1 |
| Redis outage | Stop Redis in staging and exercise auth/session/ticket/ingest paths | Security-sensitive paths fail closed or force reauth; durable data remains in PostgreSQL/MongoDB/GCS | Phase 1 |
| Redis recovery | Recreate Redis and restart services | Derived registries/caches rebuild; transient streams resume from producers; no business-data restore depends on Redis | Phase 1 |
| External publisher ACL | Connect AI publisher with dedicated Redis writer credential | Publisher can write only approved streams/keys and cannot mutate durable projections | Phase 1 |
| TTL/retention conformance | Inspect Redis TTLs, stream lengths, Mongo TTL indexes, GCS lifecycle policy, Cloud SQL/Mongo backup retention | Observed runtime matches the TTL and retention matrices | Phase 1 |
| JetStream readiness | Produce separate ADR with subject taxonomy, schemas, idempotency, consumer groups, replay windows, DLQ, bridge/cutover, observability, and rollback | JetStream adoption is approved independently and remains non-authoritative for data storage | Phase 2 |

## Acceptance Criteria

- Redis is documented and implemented as transient infrastructure only.
- Every Redis key/stream/list has an owner, class, TTL or retention rule, durable authority, and rebuild/loss behavior.
- All growing Redis streams/lists are bounded.
- Watchlist Redis-only durable state is removed or blocks phase-1 acceptance.
- Forensics durable state remains PostgreSQL-backed.
- Alerts, recordings, analytics, LNPR/LPR, reports, topology, tenant contract, and watchlist critical state remain in MongoDB/PostgreSQL/GCS.
- Redis flush/recreate staging drill passes without critical business-data loss.
- NATS JetStream remains phase 2 unless a separate ADR approves event taxonomy, schema ownership, idempotency, DLQ, observability, bridge, cutover, and rollback.
