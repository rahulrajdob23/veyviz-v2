import {
  RedisPublisherBridge,
  type BridgeDeadLetter,
  type BridgeForwardedEvent,
  type IgnoredPublisherClaim,
  type RedisPublisherBridgeRejectReason,
  type RegisteredRedisPublisher,
} from './redis-publisher-bridge';

/**
 * Everything the bridge writes to: the internal, analytics and dead-letter Redises.
 * `call` carries the forward marker (`EXISTS` / `SET NX EX`). It has to be the same
 * connection as the `xadd` it guards — a marker in a different Redis than the write it
 * claims happened guards nothing.
 */
export type RedisPublisherWorkerRedisClient = {
  xadd: (...args: unknown[]) => Promise<unknown>;
  call: (...args: unknown[]) => Promise<unknown>;
};

/**
 * The gateway Redis the bridge consumes from. `call` rather than typed helpers because the
 * consumer-group commands are issued exactly as `services/signaling/src/viewer-security-event-stream.ts`
 * already issues them in this repo.
 */
export type RedisPublisherWorkerGatewayClient = {
  call: (...args: unknown[]) => Promise<unknown>;
};

export type RedisPublisherWorkerOptions = {
  gatewayRedis: RedisPublisherWorkerGatewayClient;
  internalRedis: RedisPublisherWorkerRedisClient;
  analyticsRedis?: RedisPublisherWorkerRedisClient;
  deadLetterRedis: RedisPublisherWorkerRedisClient;
  publishers: RegisteredRedisPublisher[];
  streams: string[];
  blockMs?: number;
  count?: number;
  trimMaxLen?: number;
  /** Stable across restarts, so the pending list does not accumulate one dead consumer per pod. */
  consumerName?: string;
  autoClaimMinIdleMs?: number;
  /** How long a forward marker outlives its forward. See DEFAULT_FORWARD_MARKER_TTL_SECONDS. */
  forwardMarkerTtlSeconds?: number;
  acceptImgStream?: boolean;
  onIgnoredPublisherClaim?: (claim: IgnoredPublisherClaim) => void;
};

export type RedisPublisherWorkerRegistry = {
  publishers: RegisteredRedisPublisher[];
  streams: string[];
};

/** First rejected message seen for a reason, minus any payload content. */
export type RedisPublisherRejectSample = {
  publisherUsername: string;
  sourceStream: string;
  payloadTenantId?: string;
};

export type RedisPublisherWorkerPollStats = {
  accepted: number;
  rejected: number;
  /** Per-reason reject counts. The dead-letter stream is not read by anything,
   * so without this the operator can only see that messages were rejected. */
  rejectedByReason: Partial<Record<RedisPublisherBridgeRejectReason, number>>;
  rejectSamples: Partial<Record<RedisPublisherBridgeRejectReason, RedisPublisherRejectSample>>;
};

export function emptyPollStats(): RedisPublisherWorkerPollStats {
  return { accepted: 0, rejected: 0, rejectedByReason: {}, rejectSamples: {} };
}

/** Fold one poll into a running total so the bridge logs a summary per interval
 * instead of one line per poll (12.4% of project log volume at ~2 polls/sec). */
export function mergePollStats(
  total: RedisPublisherWorkerPollStats,
  poll: RedisPublisherWorkerPollStats,
): RedisPublisherWorkerPollStats {
  total.accepted += poll.accepted;
  total.rejected += poll.rejected;
  for (const [reason, count] of Object.entries(poll.rejectedByReason) as Array<
    [RedisPublisherBridgeRejectReason, number]
  >) {
    total.rejectedByReason[reason] = (total.rejectedByReason[reason] ?? 0) + count;
    total.rejectSamples[reason] ??= poll.rejectSamples[reason];
  }
  return total;
}

/** Enough to stay readable, short enough that a forged username cannot pad a log line.
 * This is the cap on the whole returned value, truncation marker included. */
const MAX_LOGGED_VALUE_LENGTH = 64;
const TRUNCATION_MARKER = '...(truncated)';
/** ponytail: flat cap, oldest-first eviction. A publisher that cycles past this logs again;
 * that beats an unbounded Set an attacker fills with one distinct username per message.
 * Swap for an LRU only if repeat log lines are ever measured as a problem. */
const MAX_LOGGED_IGNORED_CLAIMS = 1000;

/**
 * Bounded remember-once: true the first time `key` is seen, false after. Past the cap the
 * oldest key is evicted, so a value an attacker controls cannot grow the set without bound —
 * at the price of a second log line if that key ever comes back.
 */
function rememberOnce(seen: Set<string>, key: string): boolean {
  if (seen.has(key)) {
    return false;
  }
  if (seen.size >= MAX_LOGGED_IGNORED_CLAIMS) {
    const oldest = seen.values().next().value;
    if (oldest !== undefined) {
      seen.delete(oldest);
    }
  }
  seen.add(key);
  return true;
}

/** Attacker-controlled: it arrives as a payload field. Strip control characters so a
 * newline cannot forge a second log line, and truncate so one claim cannot flood the log. */
export function sanitizeLoggedValue(value: string): string {
  // Cc covers CR, LF and the C1 range without embedding raw bytes here. Zl and Zp cover
  // U+2028 and U+2029, which JSON log viewers and JavaScript source both treat as line
  // breaks, so leaving them in would let a forged value open a second log line anyway.
  const stripped = String(value ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, '?');
  return stripped.length > MAX_LOGGED_VALUE_LENGTH
    ? `${stripped.slice(0, MAX_LOGGED_VALUE_LENGTH - TRUNCATION_MARKER.length)}${TRUNCATION_MARKER}`
    : stripped;
}

const DEFAULT_BLOCK_MS = 5000;
const DEFAULT_COUNT = 50;
const DEFAULT_TRIM_MAX_LEN = 20000;

/**
 * The consumer group is the cursor. It lives in the gateway Redis, so a bridge restart
 * resumes where the last acknowledgement left off instead of replaying from `0-0` (pack 08
 * G2). Versioned because changing the group name silently resets every cursor.
 */
export const CONSUMER_GROUP = 'redis-publisher-bridge-v1';
/** One bridge replica today (pack 08 WI-7/G9). A second replica needs its own name. */
const DEFAULT_CONSUMER_NAME = 'redis-publisher-bridge-1';
/**
 * How long an entry must sit unacknowledged before another poll may claim it. Long enough
 * that an in-flight forward is never stolen, short enough that a killed process recovers
 * within a minute.
 */
const DEFAULT_AUTOCLAIM_MIN_IDLE_MS = 60000;
/**
 * One `XAUTOCLAIM` returns at most `COUNT` entries plus a cursor to resume from. Discarding
 * that cursor and always restarting at `0-0` starves every pending entry behind the first
 * `COUNT`. The loop follows the cursor, capped so one poll cannot spin on a huge backlog:
 * up to `COUNT × MAX_AUTOCLAIM_PASSES` reclaimed per stream per poll, the rest next poll.
 */
const MAX_AUTOCLAIM_PASSES = 10;
/**
 * 24 h. The marker only has to outlive the window in which a replay can happen: a bridge
 * restart reclaims within `autoClaimMinIdleMs` (60 s), and the realistic worst case is a
 * gateway outage of a few hours followed by a drain. Unbounded retention is not an option —
 * this is the transient Redis, never a source of truth (ADR-006). A replay later than this
 * forwards twice again, which is the at-least-once contract consumers already dedup.
 */
const DEFAULT_FORWARD_MARKER_TTL_SECONDS = 86400;

/**
 * Records — durably, in the same Redis the consumer group lives in — that this bridge has
 * created a group on this stream at least once. It decides the start id when a group has to
 * be re-created, so it deliberately has no TTL: a process-memory flag is lost by the very pod
 * restart that most often follows a lost group, and `$` after a loss silently discards every
 * retained entry.
 */
const GROUP_CREATED_MARKER_PREFIX = 'bridge:group-created:';

/**
 * The gateway entry's own envelope field. Expected on every message, never forwarded:
 * publisher identity comes from the key (WI-1), not from a value the vendor writes.
 */
const GATEWAY_ENVELOPE_FIELD = 'publisher_username';
/**
 * Provenance the bridge stamps itself. Redis has no field-level ACL, so a vendor can write
 * any of these into its own entry; `tenant_id` is not stamped today (tenancy is read from the
 * payload JSON) but is reserved so nobody can pre-poison the name if provenance claims it.
 * Duplicate keys are not harmless: `analytics.service.ts` builds its field map by overwrite,
 * so a vendor copy that arrives after ours wins.
 *
 * Stripped rather than dead-lettered: once the value is gone the forgery is worthless, and
 * refusing the whole message would drop real events to punish what is far more often a
 * sloppy integration copying our own stamp names back to us.
 */
const STAMPED_FIELDS = [
  'publisher_id',
  'publisher_generation',
  'source_stream',
  'source_message_id',
  'tenant_id',
];
const RESERVED_FORWARD_FIELDS = new Set([GATEWAY_ENVELOPE_FIELD, ...STAMPED_FIELDS]);

function fieldArrayToMap(fields: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (let index = 0; index < fields.length; index += 2) {
    map[String(fields[index])] = String(fields[index + 1] ?? '');
  }
  return map;
}

function stripReservedFields(fields: string[]): { fields: string[]; strippedStamps: string[] } {
  const sanitized: string[] = [];
  const strippedStamps: string[] = [];
  for (let index = 0; index < fields.length; index += 2) {
    const key = String(fields[index]);
    if (RESERVED_FORWARD_FIELDS.has(key)) {
      if (key !== GATEWAY_ENVELOPE_FIELD) {
        strippedStamps.push(key);
      }
      continue;
    }
    sanitized.push(key, String(fields[index + 1] ?? ''));
  }
  return { fields: sanitized, strippedStamps };
}

type StreamBatch = {
  streamKey: string;
  entries: Array<{ messageId: string; fields: string[] }>;
};

function normalizeEntries(rawEntries: unknown[]): StreamBatch['entries'] {
  return rawEntries
    .filter((entry): entry is [string, string[]] => {
      return (
        Array.isArray(entry) &&
        typeof entry[0] === 'string' &&
        Array.isArray(entry[1]) &&
        entry[1].every((field) => typeof field === 'string')
      );
    })
    .map(([messageId, fields]) => ({ messageId, fields }));
}

/** XREADGROUP returns the same `[[key, entries], ...]` shape XREAD did. */
function normalizeStreamResponse(response: unknown): StreamBatch[] {
  if (!Array.isArray(response)) {
    return [];
  }

  const streams: StreamBatch[] = [];

  for (const streamEntry of response) {
    if (!Array.isArray(streamEntry) || streamEntry.length < 2) {
      continue;
    }
    const [streamKey, rawEntries] = streamEntry;
    if (typeof streamKey !== 'string' || !Array.isArray(rawEntries)) {
      continue;
    }

    streams.push({ streamKey, entries: normalizeEntries(rawEntries) });
  }

  return streams;
}

export class RedisPublisherWorker {
  private readonly blockMs: number;
  private readonly count: number;
  private readonly trimMaxLen: number;
  private readonly consumerName: string;
  private readonly autoClaimMinIdleMs: number;
  private readonly forwardMarkerTtlSeconds: number;
  /**
   * Which streams this process has already confirmed a group and a durable marker on. A
   * cache, not a cursor: losing it costs one extra BUSYGROUP round trip, never a replayed
   * message. The start id on re-creation comes from the Redis marker, not from here.
   */
  private readonly ensuredGroups = new Set<string>();
  /**
   * Every stream this process has ever ensured a group on, and — unlike `ensuredGroups` — NOT
   * cleared on NOGROUP. It is the second start-id signal, and the two are read together in
   * `ensureGroupsFor`: the durable Redis marker survives a process RESTART, this in-process
   * fact survives a NOGROUP WITHIN a process. Either one present means a group we consumed
   * once was lost, so re-create at `0-0`, never `$`. Without it, a marker deleted out of band
   * on a still-cached stream is never re-checked, so the next NOGROUP re-creates at `$` and
   * skips every retained entry. Only ever added once a marker has landed, so it never triggers
   * `0-0` for a group that was never actually consumed.
   */
  private readonly consumedGroups = new Set<string>();
  /** Lives on the worker, not the bridge: the bridge is rebuilt on every registry refresh. */
  private readonly loggedIgnoredClaims = new Set<string>();
  private readonly loggedStrippedStamps = new Set<string>();
  private streams: string[];
  private bridge: RedisPublisherBridge;

  constructor(private readonly options: RedisPublisherWorkerOptions) {
    this.blockMs = options.blockMs ?? DEFAULT_BLOCK_MS;
    this.count = options.count ?? DEFAULT_COUNT;
    this.trimMaxLen = options.trimMaxLen ?? DEFAULT_TRIM_MAX_LEN;
    this.consumerName = options.consumerName ?? DEFAULT_CONSUMER_NAME;
    this.autoClaimMinIdleMs = options.autoClaimMinIdleMs ?? DEFAULT_AUTOCLAIM_MIN_IDLE_MS;
    this.forwardMarkerTtlSeconds =
      options.forwardMarkerTtlSeconds ?? DEFAULT_FORWARD_MARKER_TTL_SECONDS;
    this.streams = [...options.streams];

    this.bridge = this.createBridge(options.publishers);
  }

  private createBridge(publishers: RegisteredRedisPublisher[]): RedisPublisherBridge {
    return new RedisPublisherBridge({
      publishers,
      forward: (event) => this.forward(event),
      deadLetter: (entry) => this.deadLetter(entry),
      onIgnoredPublisherClaim: (claim) => this.reportIgnoredPublisherClaim(claim),
      acceptImgStream: this.options.acceptImgStream,
    });
  }

  /**
   * "Once" means once per worker process, not once ever: the set lives in memory and a
   * restart or redeploy logs each publisher again. Capped at MAX_LOGGED_IGNORED_CLAIMS so a
   * publisher cycling identities cannot grow it without bound; past the cap the oldest key
   * is evicted, so that publisher may log a second line later.
   */
  private reportIgnoredPublisherClaim(claim: IgnoredPublisherClaim): void {
    if (!rememberOnce(this.loggedIgnoredClaims, `${claim.tenantId}/${claim.publisherId}`)) {
      return;
    }
    if (this.options.onIgnoredPublisherClaim) {
      this.options.onIgnoredPublisherClaim(claim);
      return;
    }
    console.warn(
      `redis-publisher-bridge: ignoring publisher_username="${sanitizeLoggedValue(claim.claimedPublisherUsername)}" on keys owned by "${sanitizeLoggedValue(claim.keyPublisherUsername)}" (tenant ${sanitizeLoggedValue(claim.tenantId)}, publisher ${sanitizeLoggedValue(claim.publisherId)}); publisher identity comes from the key`,
    );
  }

  /**
   * One line per stream, not per message: a vendor that stamps its own provenance stamps it
   * on everything it writes. The values are dropped either way — this only tells the operator
   * whose integration is doing it.
   */
  private reportStrippedStamps(streamKey: string, strippedStamps: string[]): void {
    if (strippedStamps.length === 0 || !rememberOnce(this.loggedStrippedStamps, streamKey)) {
      return;
    }
    const names = [...new Set(strippedStamps)].sort().join(', ');
    console.warn(
      `redis-publisher-bridge: dropped vendor-supplied reserved field(s) ${names} from ${sanitizeLoggedValue(streamKey)}; provenance is stamped by the bridge, never by the payload`,
    );
  }

  get streamCount(): number {
    return this.streams.length;
  }

  /**
   * Stage half of a registry refresh: every candidate stream gets its consumer group AND its
   * durable marker while nothing the worker polls has changed yet. Throws — naming the stream —
   * if either fails, so the caller's registry never commits and the OLD streams and publishers
   * stay live. Reporting "old registry retained" while already polling the candidate is the
   * defect this split exists to remove.
   *
   * A partial success is harmless. A group created for a candidate that then fails to commit
   * sits in Redis with nobody polling it; the next attempt finds it via BUSYGROUP, and if the
   * candidate never returns the group is inert.
   */
  async stageRegistry(registry: RedisPublisherWorkerRegistry): Promise<void> {
    const unmarked = await this.ensureGroupsFor(registry.streams);
    if (unmarked.length > 0) {
      // Same refusal as a failed XGROUP CREATE, and deliberately the same shape: whole-stage,
      // not per-stream. The ACL fragment the caller applies between stage and commit is one
      // document with no per-stream granularity, so committing everything-but-one would still
      // admit the vendor to write to the one stream the bridge has decided not to consume.
      throw new Error(
        `redis-publisher-bridge: group-created marker write failed for stream(s) ${unmarked.join(', ')}: registry not committed`,
      );
    }
  }

  /**
   * Commit half: the swap, and only the swap. Call it after `stageRegistry` and after the ACL
   * reconcile the caller runs in between — never before either.
   */
  commitRegistry(registry: RedisPublisherWorkerRegistry): void {
    const nextStreams = new Set(registry.streams);
    for (const stream of [...this.ensuredGroups]) {
      if (!nextStreams.has(stream)) {
        this.ensuredGroups.delete(stream);
      }
    }
    // Prune consumedGroups on genuine DEREGISTRATION only (registry no longer wants
    // the stream), never on NOGROUP. NOGROUP keeps the stream in the registry, so it
    // stays here and forces `0-0` recovery; this loop only drops streams the registry
    // dropped. Iterated over consumedGroups, not ensuredGroups: after a NOGROUP the
    // stream is gone from ensuredGroups but still recorded here, and that retired key
    // must still leave — otherwise username-derived keys from rotated v2 publishers
    // accumulate unbounded until restart. Re-registration is safe: the stream comes
    // back as a genuinely new process; with no marker and no consumedGroups entry it
    // correctly starts at `$`, not replaying a retired publisher's history.
    for (const stream of [...this.consumedGroups]) {
      if (!nextStreams.has(stream)) {
        this.consumedGroups.delete(stream);
      }
    }

    this.streams = [...registry.streams];
    this.bridge = this.createBridge(registry.publishers);
  }

  /**
   * Public because `stageRegistry` and startup both have to close the group before the ACL
   * that lets the vendor write is applied.
   */
  async ensureGroups(): Promise<void> {
    await this.ensureGroupsFor(this.streams);
  }

  /**
   * `$` — not `0-0` — for a stream the bridge has never registered. A newly registered
   * publisher's stream starts from now, so registering a vendor never replays whatever history
   * happens to sit in its key (pack 08 WI-2). Backfill is an explicit operator action, not a
   * default: `XGROUP SETID <key> <group> 0-0` against the gateway Redis rewinds one stream,
   * and the next poll drains it.
   *
   * "Never registered" is read from a durable marker in the gateway Redis, not from process
   * memory. Marker present but the group gone — deleted by hand, or lost by a Redis that
   * failed over without it — means re-create at `0-0`: `$` there silently skips every retained
   * entry, where a duplicate carrying the original `source_stream`/`source_message_id` stamps
   * is recoverable. A wiped Redis loses the marker AND the entries it guarded, so `$` is then
   * the correct answer for what is now an empty stream.
   *
   * Returns the streams whose marker did NOT land. They are not in `ensuredGroups`, so nothing
   * reads from them; the caller decides whether that is a staged refresh to refuse outright or
   * a poll to run without them.
   */
  private async ensureGroupsFor(streams: string[]): Promise<string[]> {
    const unmarked: string[] = [];
    for (const stream of streams) {
      if (this.ensuredGroups.has(stream)) {
        continue;
      }
      const markerKey = `${GROUP_CREATED_MARKER_PREFIX}${stream}`;
      // `0-0` if EITHER signal fires: the durable marker (survives a restart) or this process
      // having consumed this group before (survives a NOGROUP that an out-of-band marker
      // deletion would otherwise hide). `$` only when the bridge has genuinely never had a
      // group here. The marker SET below re-writes the marker either way, so a recovery driven
      // by the in-process fact alone restores the cross-restart signal too.
      const markerPresent = Number(await this.options.gatewayRedis.call('EXISTS', markerKey)) === 1;
      const previouslyCreated = markerPresent || this.consumedGroups.has(stream);
      let created = false;
      try {
        await this.options.gatewayRedis.call(
          'XGROUP',
          'CREATE',
          stream,
          CONSUMER_GROUP,
          previouslyCreated ? '0-0' : '$',
          'MKSTREAM',
        );
        created = true;
      } catch (error) {
        if (!String(error).includes('BUSYGROUP')) {
          // Name the stream. A staged refresh that fails here keeps the old registry polling,
          // and the operator's first question is which stream refused.
          throw new Error(
            `redis-publisher-bridge: XGROUP CREATE failed for stream ${stream}: ${String(error)}`,
          );
        }
      }
      if (created && previouslyCreated) {
        console.warn(
          JSON.stringify({
            event: 'redis_publisher_bridge_group_recreated_from_start',
            stream,
            reason: 'group_missing_but_bridge_had_created_it_before',
            note: 'retained entries are re-delivered; duplicates carry the original source stamps',
          }),
        );
      }

      // After the create, never before. A marker written first turns a crash into a `0-0`
      // re-creation of a stream that was never consumed, replaying pre-registration history —
      // exactly what `$` exists to prevent. Written on BUSYGROUP too, so a group created
      // before this marker existed is adopted rather than left undecidable.
      try {
        await this.options.gatewayRedis.call('SET', markerKey, '1');
      } catch (error) {
        // Fail closed, and decisively: the stream is not ensured, so it is not staged and not
        // consumed, and the next poll retries the marker. Consuming without it would leave a
        // live group nothing can decide a start id for — lose the group and the re-create picks
        // `$`, skipping every retained entry. That is the loss the marker exists to prevent.
        console.error(
          JSON.stringify({
            event: 'redis_publisher_bridge_group_marker_write_failed',
            stream,
            note: 'stream left unensured and unread; retrying next poll. Until it lands, a lost group would be re-created from $ and skip retained entries',
            error: String(error),
          }),
        );
        unmarked.push(stream);
        continue;
      }

      this.ensuredGroups.add(stream);
      // Records — for this process's lifetime, across any later NOGROUP — that a group we
      // consumed once existed here. Added only now, after the marker landed, so the round-3
      // invariant holds: nothing is ever consumed, or later re-created at `0-0` on this fact,
      // without a marker having been written at least once.
      this.consumedGroups.add(stream);
    }
    return unmarked;
  }

  /**
   * Entries delivered to a consumer that died before acknowledging them. Without this a
   * mid-batch kill leaves them pending forever and the events are lost in practice.
   * ponytail: one XAUTOCLAIM per stream per poll. Swap for a periodic sweep only if the
   * round trips are ever measured as a problem — an idle PEL answers in O(1).
   */
  private async reclaimAbandoned(streams: string[]): Promise<StreamBatch[]> {
    const batches: StreamBatch[] = [];
    for (const stream of streams) {
      const entries: StreamBatch['entries'] = [];
      // `0-0` starts the scan; every further pass resumes at the cursor the last one returned.
      // Restarting at `0-0` each time re-scans the entries just claimed and never reaches the
      // ones behind them, so a PEL longer than COUNT starves its own tail.
      let cursor = '0-0';
      for (let pass = 0; pass < MAX_AUTOCLAIM_PASSES; pass += 1) {
        const raw = await this.options.gatewayRedis.call(
          'XAUTOCLAIM',
          stream,
          CONSUMER_GROUP,
          this.consumerName,
          this.autoClaimMinIdleMs,
          cursor,
          'COUNT',
          this.count,
        );
        if (!Array.isArray(raw)) {
          break;
        }
        if (Array.isArray(raw[1])) {
          entries.push(...normalizeEntries(raw[1]));
        }
        cursor = typeof raw[0] === 'string' ? raw[0] : '0-0';
        // `0-0` back from Redis means the scan reached the end of the pending list.
        if (cursor === '0-0') {
          break;
        }
      }
      if (entries.length > 0) {
        batches.push({ streamKey: stream, entries });
      }
    }
    return batches;
  }

  async pollOnce(): Promise<RedisPublisherWorkerPollStats> {
    const rejectedByReason: RedisPublisherWorkerPollStats['rejectedByReason'] = {};
    const rejectSamples: RedisPublisherWorkerPollStats['rejectSamples'] = {};

    if (this.streams.length === 0) {
      return { accepted: 0, rejected: 0, rejectedByReason, rejectSamples };
    }

    await this.ensureGroups();

    // The invariant, enforced in the one place every read routes through: a group is never read
    // from unless its durable marker is present. A marker write that failed leaves the group
    // live but undecidable — if it is later lost, nothing says whether to re-create at `0-0` or
    // `$`. The rest of the streams keep flowing; this one waits for the next poll's retry.
    const readable = this.streams.filter((stream) => this.ensuredGroups.has(stream));
    if (readable.length === 0) {
      return { accepted: 0, rejected: 0, rejectedByReason, rejectSamples };
    }

    let batches: StreamBatch[];
    try {
      // `>` is never-delivered-before, so a reclaimed entry can never also arrive as new.
      batches = [
        ...(await this.reclaimAbandoned(readable)),
        ...normalizeStreamResponse(
          await this.options.gatewayRedis.call(
            'XREADGROUP',
            'GROUP',
            CONSUMER_GROUP,
            this.consumerName,
            'COUNT',
            this.count,
            'BLOCK',
            this.blockMs,
            'STREAMS',
            ...readable,
            ...readable.map(() => '>'),
          ),
        ),
      ];
    } catch (error) {
      if (!String(error).includes('NOGROUP')) {
        throw error;
      }
      // The stream or the group was removed underneath us. Re-create on the next poll rather
      // than wedging the bridge on a key an operator deleted by hand. The start id is not
      // decided here: `ensureGroupsFor` reads the durable marker AND `consumedGroups`, so it
      // comes out `0-0` for a stream the bridge had a group on, whether or not this process
      // made it — and even if the marker was deleted out of band, because `consumedGroups`
      // (deliberately NOT cleared below) still records that we consumed it.
      this.ensuredGroups.clear();
      return { accepted: 0, rejected: 0, rejectedByReason, rejectSamples };
    }

    let accepted = 0;
    let rejected = 0;

    for (const stream of batches) {
      for (const entry of stream.entries) {
        const fields = fieldArrayToMap(entry.fields);
        const publisherUsername = fields.publisher_username;
        const { fields: forwardableFields, strippedStamps } = stripReservedFields(entry.fields);
        this.reportStrippedStamps(stream.streamKey, strippedStamps);
        const result = await this.bridge.processMessage({
          publisherUsername,
          streamKey: stream.streamKey,
          messageId: entry.messageId,
          fields: forwardableFields,
        });
        // Only now. `processMessage` resolves once the downstream `xadd` (forward) or the
        // dead-letter `xadd` (reject) has landed; if either throws, the entry stays pending
        // and XAUTOCLAIM re-delivers it. Acknowledging first is how G2 lost messages.
        await this.options.gatewayRedis.call(
          'XACK',
          stream.streamKey,
          CONSUMER_GROUP,
          entry.messageId,
        );
        if (result.accepted) {
          accepted += 1;
        } else {
          rejected += 1;
          rejectedByReason[result.reason] = (rejectedByReason[result.reason] ?? 0) + 1;
          rejectSamples[result.reason] ??= {
            publisherUsername: result.detail.publisherUsername || '(missing)',
            sourceStream: result.detail.sourceStreamKey,
            payloadTenantId: result.detail.payloadTenantId,
          };
        }
      }
    }

    return { accepted, rejected, rejectedByReason, rejectSamples };
  }

  /**
   * Records that this source message has already been forwarded, in the same Redis the
   * forward landed in. The key is the idempotency pair the forward itself carries, so the
   * marker and the stamps can never disagree.
   */
  private forwardMarkerKey(event: BridgeForwardedEvent): string {
    return `bridge:fwd:${event.sourceStreamKey}:${event.sourceMessageId}`;
  }

  /**
   * At-least-once delivery with the commonest duplicate removed: a re-delivered entry whose
   * forward landed but whose `XACK` did not is acknowledged without forwarding again.
   *
   * The windows this deliberately does NOT close, in the order they matter:
   *  - crash between the `xadd` and the marker write: no marker, so the replay forwards twice.
   *    Unchanged from plain at-least-once, and the reason consumer-side dedup is still
   *    required (l5-2.md item 1). Two round trips cannot be made atomic from here.
   *  - a replay later than the marker TTL: no marker, duplicate again.
   *  - two bridge replicas: each may claim the other's in-flight tail. The marker narrows it
   *    but does not make a second replica safe — see l5-2.md.
   * A marker read or write that fails throws, so the entry stays pending and `XAUTOCLAIM`
   * re-delivers it. Fail-closed: never forward on an unknown marker state.
   */
  private async forward(event: BridgeForwardedEvent): Promise<void> {
    const targetRedis = event.internalStream.startsWith('analytics:')
      ? (this.options.analyticsRedis ?? this.options.internalRedis)
      : this.options.internalRedis;
    const markerKey = this.forwardMarkerKey(event);

    if (Number(await targetRedis.call('EXISTS', markerKey)) === 1) {
      return;
    }

    await targetRedis.xadd(
      event.internalStream,
      'MAXLEN',
      '~',
      this.trimMaxLen,
      '*',
      'publisher_id',
      event.publisherId,
      'publisher_generation',
      event.producerGeneration,
      'source_stream',
      event.sourceStreamKey,
      'source_message_id',
      event.sourceMessageId,
      ...event.fields,
    );

    // After the write, never before. A marker written first turns a crash into permanent
    // loss: the replay would find it and skip a forward that never actually happened.
    await targetRedis.call('SET', markerKey, '1', 'NX', 'EX', this.forwardMarkerTtlSeconds);
  }

  private async deadLetter(entry: BridgeDeadLetter): Promise<void> {
    const tenantId = entry.tenantId ?? 'unknown';
    const deadLetterStream = `tenant:${tenantId}:redis-publisher:dead-letter`;
    const fields = [
      'reason',
      entry.reason,
      'publisher_username',
      entry.publisherUsername,
      'source_stream',
      entry.sourceStreamKey,
      'source_message_id',
      entry.sourceMessageId,
    ];

    if (entry.claimedPublisherUsernameUntrusted) {
      fields.push('claimed_publisher_username_untrusted', entry.claimedPublisherUsernameUntrusted);
    }
    if (entry.publisherId) {
      fields.push('publisher_id', entry.publisherId);
    }
    if (entry.payloadTenantId) {
      fields.push('payload_tenant_id', entry.payloadTenantId);
    }
    if (entry.internalStream) {
      fields.push('internal_stream', entry.internalStream);
    }
    fields.push('fields_json', JSON.stringify(entry.fields));

    await this.options.deadLetterRedis.xadd(
      deadLetterStream,
      'MAXLEN',
      '~',
      this.trimMaxLen,
      '*',
      ...fields,
    );
  }
}
