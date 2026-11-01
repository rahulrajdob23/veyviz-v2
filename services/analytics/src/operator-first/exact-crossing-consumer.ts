import { ExactCrossingMetrics, exactCrossingMetrics } from './exact-crossing-metrics';

/** Separate from the legacy XREAD path: a failed claimed delivery always remains in the PEL. */
export const EXACT_CROSSING_GROUP_PREFIX = 'veyviz-r1a-exact-';
export type ExactCrossingConsumerConfig = {
  /** Stable for one fixture run and unique for every new cutover. */
  group: string;
  startId: string;
  readCount: number;
  blockMs: number;
  reclaimIdleMs: number;
  reclaimCount: number;
  maxReclaimPages: number;
  retryBackoffMs: number;
};
type RedisCommands = { call: (...args: string[]) => Promise<unknown> };
type Entry = [string, string[]];
type ProcessResult = { failed: boolean };
const REDIS_ID = /^(0|[1-9][0-9]*)-(0|[1-9][0-9]*)$/;
const RUN_SCOPED_GROUP = /^veyviz-r1a-exact-[a-z0-9][a-z0-9._-]{0,95}$/;

export function validExactConsumerConfig(value: unknown): value is ExactCrossingConsumerConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  const maxima = {
    readCount: 1000,
    blockMs: 5000,
    reclaimIdleMs: 2147483647,
    reclaimCount: 1000,
    maxReclaimPages: 10,
    retryBackoffMs: 60000,
  };
  return (
    Object.keys(row).length === 8 &&
    typeof row.group === 'string' &&
    RUN_SCOPED_GROUP.test(row.group) &&
    typeof row.startId === 'string' &&
    row.startId.length <= 41 &&
    REDIS_ID.test(row.startId) &&
    Object.entries(maxima).every(
      ([key, max]) =>
        typeof row[key] === 'number' &&
        Number.isSafeInteger(row[key]) &&
        Number(row[key]) > 0 &&
        Number(row[key]) <= max,
    ) &&
    Number(row.reclaimIdleMs) >= Number(row.retryBackoffMs)
  );
}

export class ExactCrossingConsumer {
  private initialized = false;
  private reclaimCursor = '0-0';
  private stopped = false;
  private pollTransportHealthy = false;
  private ackTransportUnavailable = false;
  /**
   * Once ownership or acknowledgement fails, this worker only retries its pending deliveries.
   * It does not pull fresh stream entries while its durable destination is unavailable.
   */
  private deliveryRecoveryRequired = false;
  private readonly failedDeliveryIds = new Set<string>();
  private retainedPayloadGap = false;

  stop() {
    this.stopped = true;
  }

  constructor(
    private readonly redis: RedisCommands,
    private readonly stream: string,
    private readonly consumer: string,
    private readonly config: ExactCrossingConsumerConfig,
    private readonly accept: (
      fields: string[],
      id: string,
    ) => Promise<'accepted' | 'ignored' | void>,
    private readonly failed: (id: string, code: string) => void | Promise<void>,
    private readonly metrics: ExactCrossingMetrics | null = exactCrossingMetrics,
  ) {}

  async initialize(): Promise<void> {
    if (this.initialized) return;
    this.metrics?.count('groupAttempts');
    try {
      // A numeric, operator-selected cutover also makes recreation after group loss safe.
      // Never SETID, trim a stream, or guess '$' on a restart.
      await this.redis.call(
        'XGROUP',
        'CREATE',
        this.stream,
        this.config.group,
        this.config.startId,
        'MKSTREAM',
      );
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('BUSYGROUP')) {
        this.metrics?.count('groupFailures');
        throw error;
      }
    }
    this.initialized = true;
  }

  async pollOnce(): Promise<boolean> {
    if (this.stopped) return false;
    const pollStarted = this.metrics?.start() ?? 0;
    let pollSucceeded = false;
    this.metrics?.count('pollAttempts');
    this.pollTransportHealthy = true;
    try {
      await this.initialize();
      const recoveryOnly = this.deliveryRecoveryRequired;
      let reclaimFailed = false;
      for (let page = 0; page < this.config.maxReclaimPages; page++) {
        if (this.stopped) return false;
        this.metrics?.count('reclaimCalls');
        const result = await this.redis.call(
          'XAUTOCLAIM',
          this.stream,
          this.config.group,
          this.consumer,
          String(this.config.reclaimIdleMs),
          this.reclaimCursor,
          'COUNT',
          String(this.config.reclaimCount),
        );
        if (!Array.isArray(result) || typeof result[0] !== 'string' || !REDIS_ID.test(result[0]))
          throw new Error('invalid_reclaim_response');
        this.reclaimCursor = result[0];
        if (Array.isArray(result[1]))
          this.metrics?.batch(
            'reclaim',
            result[1].length,
            this.config.reclaimCount,
            this.reclaimCursor !== '0-0',
          );
        if (page === this.config.maxReclaimPages - 1 && this.reclaimCursor !== '0-0')
          this.metrics?.count('reclaimPageLimitHits');
        // Redis 7 reports PEL entries whose stream payload was removed externally.
        // It already removed those PEL entries; make the irrecoverable retention gap visible.
        if (Array.isArray(result[2]))
          for (const id of result[2]) {
            this.metrics?.count('retainedPayloadsMissing');
            const missingId = String(id);
            this.failedDeliveryIds.add(missingId);
            this.retainedPayloadGap = true;
            reclaimFailed = true;
            await this.failed(missingId, 'retained_message_missing');
          }
        const outcome = await this.process(result[1], true);
        reclaimFailed ||= outcome.failed;
        if (this.reclaimCursor === '0-0') break;
      }
      if (this.stopped) return false;
      // A bounded reclaim pass that still has a cursor is backlog, not readiness. Likewise,
      // a failed durable delivery must recover from the PEL before this worker admits more work.
      if (this.reclaimCursor !== '0-0' || reclaimFailed) {
        this.deliveryRecoveryRequired = true;
        return false;
      }
      if (recoveryOnly) {
        if (this.retainedPayloadGap) return false;
        if (!(await this.failedDeliveriesRemain())) {
          this.ackTransportUnavailable = false;
          this.deliveryRecoveryRequired = false;
          pollSucceeded = this.pollTransportHealthy;
        }
        return pollSucceeded;
      }
      const response = await this.redis.call(
        'XREADGROUP',
        'GROUP',
        this.config.group,
        this.consumer,
        'COUNT',
        String(this.config.readCount),
        'BLOCK',
        String(this.config.blockMs),
        'STREAMS',
        this.stream,
        '>',
      );
      if (response === null) {
        this.metrics?.batch('read', 0, this.config.readCount);
        pollSucceeded = !this.stopped && this.pollTransportHealthy && !this.ackTransportUnavailable;
        return pollSucceeded;
      }
      if (!Array.isArray(response)) throw new Error('invalid_read_response');
      for (const batch of response) {
        if (!Array.isArray(batch) || batch[0] !== this.stream)
          throw new Error('invalid_read_response');
        if (Array.isArray(batch[1]))
          this.metrics?.batch('read', batch[1].length, this.config.readCount);
        const outcome = await this.process(batch[1], false);
        if (outcome.failed) this.deliveryRecoveryRequired = true;
      }
      pollSucceeded =
        !this.stopped &&
        this.pollTransportHealthy &&
        !this.ackTransportUnavailable &&
        !this.deliveryRecoveryRequired;
      return pollSucceeded;
    } catch (error) {
      this.metrics?.count('pollFailures');
      if (error instanceof Error && error.message.includes('NOGROUP')) {
        this.initialized = false;
        this.reclaimCursor = '0-0';
      }
      throw error;
    } finally {
      this.metrics?.finish('pollAttemptMs', pollStarted);
      if (pollSucceeded) this.metrics?.pollSucceeded();
    }
  }

  private async process(value: unknown, reclaimed: boolean): Promise<ProcessResult> {
    if (!Array.isArray(value)) throw new Error('invalid_entries');
    let deliveryFailed = false;
    for (const entry of value) {
      if (this.stopped) return { failed: deliveryFailed };
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !REDIS_ID.test(entry[0]))
        throw new Error('invalid_entry');
      const [id, fields] = entry as Entry;
      const age = this.metrics?.delivery(id, reclaimed) ?? null;
      const acceptanceStarted = this.metrics?.start() ?? 0;
      try {
        if (!Array.isArray(fields) || fields.some((field) => typeof field !== 'string'))
          throw new Error('missing_payload');
        const acceptance = await this.accept(fields, id);
        // Unrelated shared-stream traffic is deliberately acknowledged by this group but is not
        // an exact acceptance and must not be attributed to its tenant-delay measurements.
        if (acceptance !== 'ignored') this.metrics?.accepted(fields, age);
      } catch (error) {
        this.metrics?.count('acceptanceFailures');
        const code =
          error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
            ? error.code
            : 'accept_or_ack_unavailable';
        await this.failed(id, code);
        this.failedDeliveryIds.add(id);
        deliveryFailed = true;
        continue;
      } finally {
        this.metrics?.finish('acceptanceBatchMs', acceptanceStarted);
      }
      if (this.stopped) return { failed: deliveryFailed };
      try {
        // Concurrent/stale consumers can only ACK after the same immutable batch is durable.
        this.metrics?.count('acknowledgementAttempts');
        const acknowledged = await this.redis.call('XACK', this.stream, this.config.group, id);
        if (acknowledged === 1) this.metrics?.count('acknowledgementsSucceeded');
        else if (acknowledged === 0) this.metrics?.count('acknowledgementsAlreadyAbsent');
        else throw new Error('invalid_ack_response');
        this.ackTransportUnavailable = false;
        this.failedDeliveryIds.delete(id);
      } catch {
        // A successful read must not hide an ACK transport/ACL failure in the same poll.
        this.pollTransportHealthy = false;
        this.metrics?.count('acknowledgementFailures');
        this.ackTransportUnavailable = true;
        this.failedDeliveryIds.add(id);
        deliveryFailed = true;
        await this.failed(id, 'ack_unavailable');
      }
    }
    return { failed: deliveryFailed };
  }

  /** Redis group state is shared by every worker, unlike a process-local failure flag. */
  private async pendingCount(): Promise<number> {
    const result = await this.redis.call('XPENDING', this.stream, this.config.group);
    if (!Array.isArray(result) || result.length < 1) throw new Error('invalid_pending_response');
    const raw = result[0];
    const count =
      typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('invalid_pending_response');
    return count;
  }

  private async failedDeliveriesRemain(): Promise<boolean> {
    if (this.failedDeliveryIds.size === 0) return false;
    if ((await this.pendingCount()) === 0) {
      this.failedDeliveryIds.clear();
      return false;
    }
    for (const id of [...this.failedDeliveryIds]) {
      const result = await this.redis.call('XPENDING', this.stream, this.config.group, id, id, '1');
      if (!Array.isArray(result)) throw new Error('invalid_pending_response');
      let pending = false;
      for (const entry of result) {
        if (
          !Array.isArray(entry) ||
          entry.length < 4 ||
          entry[0] !== id ||
          typeof entry[1] !== 'string'
        )
          throw new Error('invalid_pending_response');
        pending = true;
      }
      if (pending) return true;
      this.failedDeliveryIds.delete(id);
    }
    return false;
  }
}
