# Implementation kernels for the data packs

These snippets use actual baseline symbols where possible. They specify a small patch or a new signature, not a tested diff for the full system. Assign each snippet to its enclosing production owner. Do not deploy a snippet in isolation.

**D1 bounded readiness query, for the compatibility stage before per-assignment projection.** In `derived-measurement-configuration.service.ts:37–42`, replace the premature historical limit while preserving the current selection of one most recently applied setup per camera. After introducing assignment-scoped receipts, keep this query for legacy rows only and roll up active assignments for the same approved configuration. The source revision's own analogous projection aggregation is at lines 51–56.

```ts
const selected = await this.readiness.aggregate<{ row: CameraCalibrationReadinessEntity }>([
  { $match: { tenantId, siteId, registryId: { $in: ids }, appliedAt: { $exists: true } } },
  { $sort: { registryId: 1, appliedAt: -1, calibrationVersion: -1, _id: -1 } },
  { $group: { _id: '$registryId', row: { $first: '$$ROOT' } } },
  { $limit: MAX_SOURCES + 1 },
]).option({ maxTimeMS: 2000 }).exec();
const receipts = selected.map(({ row }) => row);
if (receipts.length > MAX_SOURCES) throw new ServiceUnavailableException('Counting source limit exceeded');
const active = new Map(receipts.map(receipt => [receipt.registryId, receipt] as const));
```

Use `explain('executionStats')` for equal tenant/site, registry bounds and index-supported sort. A new covering index must have a reviewed build plan and measured cardinality; the query alone can still scan too much history. If the SLA still fails, maintain one current receipt per active assignment instead of bumping MAX_SOURCES. Avoid coalescing different active variants without an approved rule.

**D2 ACK boundary.** Keep the existing reader's single ACK path. Adapt its accepted callback to throw on transient outcomes and to return only on a committed terminal effect. The following new type formalizes the difference between “retryable” and “invalid” that currently gets flattened into `MeasurementIngestOutcome`. This branch belongs after trusted normalization and authorization; authentication failures should not leak another tenant's receipt.

```ts
type DurableOwnerOutcome =
  | { disposition: 'committed' | 'duplicate-committed' | 'rejection-recorded' | 'conflict-recorded' }
  | { disposition: 'retry'; code: string };

function finishRedisDelivery(outcome: DurableOwnerOutcome): 'accepted' | 'ignored' {
  if (outcome.disposition === 'retry') {
    throw Object.assign(new Error('Measurement owner could not confirm commit'), { code: outcome.code });
  }
  if (outcome.disposition === 'rejection-recorded' || outcome.disposition === 'conflict-recorded') {
    return 'ignored';
  }
  return 'accepted';
}
```

`ignored` here means terminal for this reader **after** durable reject/audit; maintain separate rejected/conflict metrics. Existing exact consumer's callback contract is `Promise<'accepted' | 'ignored' | void>` and it XACKs only after callback completion. Do not instantiate a crossing-named metrics reporter for general gauges; reuse the reliable transport behavior with separately named metrics or keep two domain-specific adapters. No event is terminal merely because `submit()` resolved: in particular configuration delivery pending or unknown commit is retryable.

**D3 legacy increments.** Change the existing `flush` “wipe RAM then $inc” contract. For a durable crossing with a stable producer ID, perform this one database transaction. These model names describe proposed persistence ports; map them onto owner models and inject the existing Mongo session. A bulk microbatch can write multiple such operations if every receipt and dependent effect commits atomically, and each source entry is acknowledged individually only for its committed outcome.

```ts
// In a session.withTransaction callback, inside the legacy Analytics owner.
const source = { tenantId, logicalPublisherId, immutableEventId };
const existing = await receipts.findOne(source).session(session).lean().exec();
if (existing) {
  if (existing.payloadHash !== payloadHash) throw new ConflictingSourcePayload();
  return;
}
await receipts.create([{ ...source, payloadHash, occurredAt }], { session });
await totals.updateOne(
  { tenantId, registryId, boundaryId, counterEpoch },
  { $inc: { totalIn: deltaIn, totalOut: deltaOut } },
  { upsert: true, session },
);
// Any history/projection command for this update shares this transaction.
```

Create a compound unique receipt index on the exact source fields. On a racing unique-index error abort/retry the whole transaction outside its callback, compare persisted payload and report duplicate/conflict; handle duplicate key on a different index separately. Never catch a duplicate inside an already aborted transaction and continue. Never call providers or issue ACK from a transaction callback that the driver can retry. Defer removal of legacy TTL and indexes until post-cutover qualified; these operations affect live data.

**Queue Breaches on custom taxonomy.** Existing `analytics-queries.service.ts:1028–1052` only filters the built-in type or legacy threshold marker. `analytics.service.ts:1719–1760` mirrors a legacy Drawing output with the marker, but canonical V2 creates an Alerts record with a selected type, qualified evidence and no such legacy threshold marker. Assign one owner to the predicate and downstream fact projection. Design a durable, replayable, owner-published incident-open fact with stable origin rule revision, camera, incident ID, capture timestamp, authorized scope, and an explicit semantic classification such as `queue_threshold` *only if the rule that fired actually means a queue breach*. A raw queue measurement in the same frame, another custom type being used for queue elsewhere, or a queue predicate on the unmatched branch of an ANY rule does not prove this incident is a queue breach. The evaluator must output matched predicates or an explicit definition-level semantic tag if selected by the configurator. Analytics consumes the authoritative Alerts fact; it never reads Alerts' Mongo collection directly. One immutable fact per incident/open plus idempotent updates on closure/revision. Use built-in/legacy markers only for older records without the canonical classification; preserve existing history when migrating. Keep the current measurement graph independent. Cross-channel or direct legacy cases with no proven queue association stay unclassified. Acceptance: two distinct authorized camera groups share a custom type, one triggered by queue, one by another condition; Queue Breaches counts exactly one, Alerts shows both, six people stays six on the chart, replay and restart do not alter counts. Relative paths: `services/alerts/src/app.service.ts:709–735`; `services/analytics/src/services/analytics-queries.service.ts:1028–1106`; `apps/web/app/[locale]/analytics/page.tsx:1091–1105`.

**Trim and backpressure guard specific to current code.** The bridge uses XADD MAXLEN ~ in `redis-publisher-worker.ts:657–705`. A length cap alone can evict unconsumed entries even with consumer groups. Use a retention watermark that accounts for each required broker reader's lowest unrecoverable position and its pending list, or retain producer WAL and an independently validated recover/reconciliation route. If the required backlog cannot fit, deny/slow new writes or spool upstream, alert, and prove recovery. Never claim “durable” at XADD or arithmetic MAXLEN without a declared Redis persistence/failover/RPO contract tested on the deployed profile. Inspect AOF/fsync policy, PVC faults, primary failover, eviction and trim for both the publisher gateway and the internal analytics Redis. A gauge may be deliberately coalesced under a separately configured policy that preserves zero/threshold transitions and evidentiary needs; crossings, incident milestones and downlink command receipts cannot be treated as interchangeable gauges.
