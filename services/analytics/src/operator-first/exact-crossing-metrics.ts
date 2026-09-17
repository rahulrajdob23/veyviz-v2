// Telemetry bounds only: these are not customer capacity, retention or latency targets.
const MAX_TENANTS = 32;
const MAX_META_CHARS = 65536;
const MAX_FIELDS = 128;
const MAX_COUNTER = Number.MAX_SAFE_INTEGER;
type Timing = { count: number; totalMs: number; lastMs: number | null; maxMs: number | null };
const timing = (): Timing => ({ count: 0, totalMs: 0, lastMs: null, maxMs: null });

export class ExactCrossingMetrics {
  private readonly startedAt = this.wallNow();
  private lastSuccessfulPollAt: number | null = null;
  private saturated = false;
  private readonly tenants = new Map<string, Timing>();
  private readonly counters = {
    groupAttempts: 0,
    groupFailures: 0,
    pollAttempts: 0,
    pollFailures: 0,
    deliveryAttempts: 0,
    acceptedDeliveryAttempts: 0,
    acceptanceFailures: 0,
    acknowledgementAttempts: 0,
    acknowledgementFailures: 0,
    acknowledgementsSucceeded: 0,
    acknowledgementsAlreadyAbsent: 0,
    reclaimedDeliveryAttempts: 0,
    reclaimCalls: 0,
    reclaimPageLimitHits: 0,
    fullReadBatches: 0,
    retainedPayloadsMissing: 0,
    metadataSkipped: 0,
    invalidDeliveryClock: 0,
    invalidObservationClock: 0,
    untrackedTenantAttempts: 0,
  };
  private readonly timings = {
    deliveryAgeMs: timing(),
    observationLagMs: timing(),
    acceptanceBatchMs: timing(),
    pollAttemptMs: timing(),
  };
  private readonly pressure = {
    lastReadBatchSize: null as number | null,
    maxReadBatchSize: null as number | null,
    lastReclaimBatchSize: null as number | null,
    maxReclaimBatchSize: null as number | null,
    reclaimScanRemaining: null as boolean | null,
  };

  constructor(
    private readonly wallNow: () => number = Date.now,
    private readonly monotonicNow: () => number = () => performance.now(),
  ) {}

  count(name: keyof ExactCrossingMetrics['counters'], amount = 1) {
    this.counters[name] = this.add(this.counters[name], amount);
  }

  start() {
    return this.monotonicNow();
  }

  finish(name: 'acceptanceBatchMs' | 'pollAttemptMs', start: number) {
    this.observe(this.timings[name], Math.max(0, Math.round(this.monotonicNow() - start)));
  }

  pollSucceeded() {
    this.lastSuccessfulPollAt = this.wallNow();
  }

  batch(kind: 'read' | 'reclaim', size: number, limit: number, scanRemaining = false) {
    if (kind === 'read') {
      this.pressure.lastReadBatchSize = size;
      this.pressure.maxReadBatchSize = Math.max(size, this.pressure.maxReadBatchSize ?? 0);
      if (size >= limit) this.count('fullReadBatches');
    } else {
      this.pressure.lastReclaimBatchSize = size;
      this.pressure.maxReclaimBatchSize = Math.max(size, this.pressure.maxReclaimBatchSize ?? 0);
      this.pressure.reclaimScanRemaining = scanRemaining;
    }
  }

  delivery(id: string, reclaimed: boolean): number | null {
    this.count('deliveryAttempts');
    if (reclaimed) this.count('reclaimedDeliveryAttempts');
    const age = id.length <= 41 ? this.age(Number(id.split('-')[0])) : null;
    if (age === null) this.count('invalidDeliveryClock');
    else this.observe(this.timings.deliveryAgeMs, age);
    return age;
  }

  accepted(fields: string[], deliveryAge: number | null) {
    // Called only after the owner accepted/replayed the whole message. Never attribute
    // rejected input to a tenant just because its JSON asserted an identity.
    this.count('acceptedDeliveryAttempts');
    const meta = this.metadata(fields);
    if (!meta) {
      this.count('metadataSkipped');
      return;
    }
    const lag = this.age(meta.ts);
    if (lag === null) this.count('invalidObservationClock');
    else this.observe(this.timings.observationLagMs, lag);
    if (deliveryAge === null) return;
    let tenant = this.tenants.get(meta.tenant);
    if (!tenant) {
      if (this.tenants.size >= MAX_TENANTS) {
        this.count('untrackedTenantAttempts');
        return;
      }
      tenant = timing();
      this.tenants.set(meta.tenant, tenant);
    }
    this.observe(tenant, deliveryAge);
  }

  snapshot() {
    const tenantMeans = [...this.tenants.values()].map((value) => value.totalMs / value.count);
    return {
      schemaVersion: 1,
      scope: 'process-local-attempts-including-replays',
      startedAt: this.startedAt,
      lastSuccessfulPollAt: this.lastSuccessfulPollAt,
      timingScope:
        'delivery:redis-stream-id-vs-analytics-wall-clock-uncorrected;observation:accepted-source-ts-vs-analytics-wall-clock-uncorrected;acceptance:per-delivery-owner-batch;poll:attempt-including-failures',
      saturated: this.saturated,
      counters: { ...this.counters },
      timings: Object.fromEntries(
        Object.entries(this.timings).map(([key, value]) => [
          key,
          {
            ...value,
            meanMs: !this.saturated && value.count ? Math.round(value.totalMs / value.count) : null,
          },
        ]),
      ),
      pressure: { ...this.pressure, totalBacklog: 'not-measured' },
      tenantDelaySpread: {
        scope: 'first-valid-tenants-this-process;accepted-attempts;delivery-age',
        tracked: this.tenants.size,
        limit: MAX_TENANTS,
        minMeanMs:
          !this.saturated && tenantMeans.length ? Math.round(Math.min(...tenantMeans)) : null,
        maxMeanMs:
          !this.saturated && tenantMeans.length ? Math.round(Math.max(...tenantMeans)) : null,
      },
    };
  }

  private add(left: number, right: number) {
    if (!Number.isFinite(right) || right < 0 || right > MAX_COUNTER - left) {
      this.saturated = true;
      return MAX_COUNTER;
    }
    return left + Math.floor(right);
  }

  private observe(target: Timing, ms: number) {
    if (!Number.isSafeInteger(ms) || ms < 0) return;
    target.count = this.add(target.count, 1);
    target.totalMs = this.add(target.totalMs, ms);
    target.lastMs = ms;
    target.maxMs = Math.max(target.maxMs ?? 0, ms);
  }

  private age(timestamp: unknown): number | null {
    const now = this.wallNow();
    return typeof timestamp === 'number' &&
      Number.isSafeInteger(timestamp) &&
      timestamp > 0 &&
      timestamp <= now &&
      Number.isSafeInteger(now - timestamp)
      ? now - timestamp
      : null;
  }

  private metadata(fields: string[]): { tenant: string; ts: unknown } | null {
    if (fields.length > MAX_FIELDS || fields.length % 2 !== 0) return null;
    let raw: string | undefined;
    for (let index = 0; index < fields.length; index += 2) {
      if (fields[index] !== 'meta') continue;
      if (raw !== undefined || fields[index + 1].length > MAX_META_CHARS) return null;
      raw = fields[index + 1];
    }
    if (raw === undefined) return null;
    try {
      const meta: unknown = JSON.parse(raw);
      if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
      const value = meta as Record<string, unknown>;
      const tenant = value.tenant_id;
      if (
        typeof tenant !== 'string' ||
        !tenant ||
        tenant.length > 256 ||
        tenant !== tenant.trim() ||
        /[\u0000-\u001f\u007f]/u.test(tenant)
      )
        return null;
      return { tenant, ts: value.ts };
    } catch {
      return null;
    }
  }
}

// One bounded collector per process survives reconnects. A process restart resets telemetry,
// never durable acceptance. No collector state is consulted by acceptance or readiness.
export const exactCrossingMetrics = new ExactCrossingMetrics();
