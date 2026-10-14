import { createHmac } from 'node:crypto';

export const retryScheduleMs = [0, 1000, 5000, 30000, 300000, 1800000, 21600000];

/**
 * Delivery progress and failure state are owned by the dispatcher, in the dispatcher's own Mongo
 * database. Subscription config is owned by device-identity (Postgres) and is read over RPC — the
 * dispatcher never writes it. Keyed by the natural tenant-qualified key, never by `_id`.
 */
export const DELIVERY_STATE_COLLECTION = 'integration_delivery_state';

/** Cursor-only progress is reported back to the config owner at most this often. */
export const DELIVERY_STATE_REPORT_INTERVAL_MS = 60000;

/** Topology events are pulled in batches so a subscription filter cannot stall the cursor. */
export const TOPOLOGY_PULL_LIMIT = 50;

export function parseNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * "Serving the last-good config" and "never loaded a config at all" are different states, and
 * an empty `cachedSubscriptions` looks identical in both. On a cold start whose config RPC
 * failed, the poll loop found nothing to deliver, reported `healthy: true` and answered /health
 * with 200 ok:true - a dispatcher that has never known what to deliver, declaring itself well.
 * Throwing here routes it through the poll loop's own failure path, so /health answers 503 with
 * the reason. Once one good load has happened, staleness is tolerated as before.
 */
export function assertSubscriptionConfigLoaded(status) {
  if (status.configLoadedAt) return;
  throw new Error(
    `integration subscription config has never loaded: ${
      status.configStaleReason ?? 'no config refresh has been attempted yet'
    }`,
  );
}

/**
 * Liveness, readiness and delivery health are three different questions and must never share one
 * answer.
 *
 * `markFailure` sets `status.healthy = false` for every failed delivery, including a POST to a
 * CUSTOMER's webhook that timed out or answered 500. The health server answered 503 on that flag,
 * and `/` is BOTH the liveness and the readiness probe — so one customer's broken endpoint
 * restarted our pod. Restarting cannot fix their server, and it stops deliveries for every other
 * customer while we boot. A customer's endpoint being down is neither our liveness nor our
 * readiness; it is delivery state, and it is already reported per subscription.
 *
 *   live  = this process is working: the poll loop is still turning.
 *   ready = this process can serve: it is live, it has loaded a subscription config at least once,
 *           and it has completed one full poll.
 *
 * `status.healthy` keeps its old meaning ("the last poll delivered with no failure") and is still
 * reported in the body, but it no longer decides an HTTP status code.
 */
export function probeState(status, { nowMs = Date.now(), livenessStallMs = 300000 } = {}) {
  const lastTickAt = Date.parse(status?.lastPollAt || status?.startedAt || '');
  const stalledForMs = Number.isFinite(lastTickAt) ? nowMs - lastTickAt : 0;
  if (stalledForMs >= livenessStallMs) {
    return {
      live: false,
      ready: false,
      stalledForMs,
      reason: `poll loop has not started an iteration for ${stalledForMs} ms`,
    };
  }
  if (!status?.configLoadedAt || !status?.firstPollCompletedAt) {
    return {
      live: true,
      ready: false,
      stalledForMs,
      reason:
        status?.configStaleReason ?? 'first poll has not completed: no subscription config loaded',
    };
  }
  return { live: true, ready: true, stalledForMs, reason: null };
}

export function tenantWatchlistStream(tenantId, watchlistChangeStream) {
  return `tenant:${tenantId}:${watchlistChangeStream}`;
}

export function compareStreamIds(left, right) {
  const [leftMs, leftSeq] = String(left || '')
    .split('-')
    .map((part) => Number(part));
  const [rightMs, rightSeq] = String(right || '')
    .split('-')
    .map((part) => Number(part));
  if (
    !Number.isFinite(leftMs) ||
    !Number.isFinite(leftSeq) ||
    !Number.isFinite(rightMs) ||
    !Number.isFinite(rightSeq)
  ) {
    return 0;
  }
  if (leftMs !== rightMs) {
    return leftMs - rightMs;
  }
  return leftSeq - rightSeq;
}

export function parseWatchlistChange(cursor, fields) {
  const map = new Map();
  for (let index = 0; index < fields.length; index += 2) {
    map.set(fields[index], fields[index + 1] ?? '');
  }
  const type = map.get('type');
  if (type !== 'watchlist.person.upsert' && type !== 'watchlist.person.delete') {
    return null;
  }
  const personId = map.get('personId')?.trim();
  if (!personId) {
    return null;
  }
  const person = safeJsonParse(map.get('person'));
  const tombstone = safeJsonParse(map.get('tombstone'));
  return {
    cursor,
    eventId: map.get('eventId')?.trim() || cursor,
    type,
    personId,
    occurredAt: map.get('occurredAt')?.trim() || new Date(0).toISOString(),
    schemaVersion: Number(map.get('schemaVersion') ?? '1') || 1,
    person: person ? { ...person, id: person.id ?? personId } : undefined,
    tombstone: tombstone?.personId ? tombstone : undefined,
  };
}

export function safeJsonParse(value) {
  if (!value) {
    return null;
  }
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export function resolveSigningSecret(signingSecretRef) {
  if (!signingSecretRef || typeof signingSecretRef !== 'string') {
    return null;
  }
  const normalized = signingSecretRef.trim();
  if (!normalized) {
    return null;
  }
  if (normalized.startsWith('env:')) {
    const key = normalized.slice(4).trim();
    return process.env[key]?.trim() || null;
  }
  return process.env[normalized]?.trim() || null;
}

export function assertAllowedWebhookTarget(targetUrl, domain) {
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    throw new Error('webhookUrl must be a valid absolute URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('sync webhooks must use HTTPS');
  }
  if (parsed.username || parsed.password) {
    throw new Error('sync webhook URL must not contain credentials');
  }

  const domainKeys =
    domain === 'watchlist'
      ? ['WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS']
      : ['TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS'];
  const allowedBaseUrls = ['INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS', ...domainKeys]
    .flatMap((key) => String(process.env[key] ?? '').split(','))
    .map((value) => value.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (allowedBaseUrls.length === 0) {
    throw new Error('Webhook destination allowlist is not configured for sync delivery');
  }

  const normalizedTarget = parsed.toString().replace(/\/+$/, '');
  const allowed = allowedBaseUrls.some(
    (base) => normalizedTarget === base || normalizedTarget.startsWith(`${base}/`),
  );
  if (!allowed) {
    throw new Error(`sync webhook target "${parsed.origin}" is not in the configured allowlist`);
  }
}

export function signPayload(signingSecret, eventId, timestamp, body) {
  const hmac = createHmac('sha256', signingSecret);
  hmac.update(eventId, 'utf8');
  hmac.update('.', 'utf8');
  hmac.update(timestamp, 'utf8');
  hmac.update('.', 'utf8');
  hmac.update(body, 'utf8');
  return `sha256=${hmac.digest('hex')}`;
}

export function isRetryableStatus(statusCode) {
  return statusCode === 408 || statusCode === 429 || statusCode >= 500;
}

export function nextRetryDelayMs(consecutiveFailures) {
  const index = Math.max(0, Math.min(consecutiveFailures, retryScheduleMs.length - 1));
  return retryScheduleMs[index];
}

export function deliveryStates(db) {
  return db.collection(DELIVERY_STATE_COLLECTION);
}

export function deliveryStateIdentity(subscription) {
  const tenantId = String(subscription?.tenantId ?? '').trim();
  const clientId = String(subscription?.clientId ?? '').trim();
  const domain = String(subscription?.domain ?? '').trim();
  if (!tenantId || !clientId || !domain) {
    throw new Error('delivery state identity requires tenantId, clientId, and domain');
  }
  return {
    tenantId,
    clientId,
    domain,
  };
}

export async function ensureDeliveryStateIndexes(db) {
  await deliveryStates(db).createIndex(
    { tenantId: 1, clientId: 1, domain: 1 },
    { unique: true, name: 'integration_delivery_state_identity' },
  );
}

export async function loadDeliveryState(states, subscription) {
  const identity = deliveryStateIdentity(subscription);
  const found = await states.findOne(identity);
  return found ? { ...identity, ...found } : { ...identity };
}

/**
 * A dead-lettered subscription must recover when an operator fixes its config, otherwise the repair
 * recreates the lie it ends: the admin screen shows the subscription enabled while nothing ever
 * delivers again. Each config row's `updatedAt` is the agreed revision signal (see the
 * `integration.subscriptions.list-enabled` handler JSDoc in device-identity).
 */
export async function resetDeadLetterOnReconfigure(states, subscription, state) {
  const deadLetteredAt = state?.deadLetteredAt ? new Date(state.deadLetteredAt).getTime() : 0;
  const configuredAt = subscription?.updatedAt ? new Date(subscription.updatedAt).getTime() : 0;
  if (!deadLetteredAt || !configuredAt || configuredAt <= deadLetteredAt) {
    return state;
  }
  await states.updateOne(
    deliveryStateIdentity(subscription),
    {
      $set: { consecutiveFailures: 0, lastError: null, updatedAt: new Date() },
      $unset: { deadLetteredAt: '', firstFailureAt: '', nextRetryAt: '' },
    },
    { upsert: true },
  );
  return {
    ...state,
    consecutiveFailures: 0,
    lastError: null,
    deadLetteredAt: null,
    firstFailureAt: null,
    nextRetryAt: null,
  };
}

export function isDeliveryPaused(state, now = new Date()) {
  if (state?.deadLetteredAt) {
    return true;
  }
  return Boolean(state?.nextRetryAt && new Date(state.nextRetryAt).getTime() > now.getTime());
}

export async function markSuccess(states, subscription, cursor, eventId, status = null) {
  const now = new Date();
  const applied = {
    lastAckedCursor: cursor,
    consecutiveFailures: 0,
    lastDeliveredAt: now,
    lastError: null,
    updatedAt: now,
  };
  await states.updateOne(
    deliveryStateIdentity(subscription),
    {
      $set: applied,
      $unset: {
        firstFailureAt: '',
        nextRetryAt: '',
        deadLetteredAt: '',
      },
    },
    { upsert: true },
  );
  if (status) {
    status.lastSuccessAt = now.toISOString();
    status.lastProcessedSubscription = `${subscription.tenantId}/${subscription.clientId}/${subscription.domain}`;
    status.lastDeliveredEvent = eventId;
  }
  return { ...applied, deadLetteredAt: null, firstFailureAt: null, nextRetryAt: null };
}

export async function advanceCursor(states, subscription, cursor) {
  const now = new Date();
  const applied = { lastAckedCursor: cursor, updatedAt: now };
  await states.updateOne(deliveryStateIdentity(subscription), { $set: applied }, { upsert: true });
  return applied;
}

export async function markFailure(
  states,
  subscription,
  state,
  reason,
  retryable,
  statusCode,
  { status = null, maxAttempts = 20, maxRetryWindowMs = 86400000 } = {},
) {
  const now = new Date();
  const firstFailureAt = state?.firstFailureAt ? new Date(state.firstFailureAt) : now;
  const consecutiveFailures = Number(state?.consecutiveFailures || 0) + 1;
  const exhausted =
    !retryable ||
    consecutiveFailures >= maxAttempts ||
    now.getTime() - firstFailureAt.getTime() >= maxRetryWindowMs;

  const applied = {
    consecutiveFailures,
    firstFailureAt,
    lastError: reason,
    deadLetteredAt: exhausted ? now : null,
    updatedAt: now,
  };
  const update = { $set: applied };
  if (exhausted) {
    update.$unset = { nextRetryAt: '' };
  } else {
    applied.nextRetryAt = new Date(now.getTime() + nextRetryDelayMs(consecutiveFailures));
  }

  await states.updateOne(deliveryStateIdentity(subscription), update, { upsert: true });
  if (status) {
    status.lastFailureAt = now.toISOString();
    status.lastFailureReason = reason;
    status.lastProcessedSubscription = `${subscription.tenantId}/${subscription.clientId}/${subscription.domain}`;
    status.healthy = false;
    // A monotonic count, not a flag, because the poll loop needs to ask "did anything fail
    // during THIS poll" and lastFailureReason cannot answer it: it is a durable diagnostic that
    // is never cleared, and two consecutive identical failures produce an identical string.
    status.failureSeq = Number(status.failureSeq || 0) + 1;
  }
  return { nextRetryAt: null, ...applied };
}

export function deliveryStateSignature(state) {
  return [
    Number(state?.consecutiveFailures || 0),
    state?.deadLetteredAt ? new Date(state.deadLetteredAt).toISOString() : '',
    state?.lastError ?? '',
  ].join('|');
}

/**
 * Write delivery truth back to the config owner so the admin screen can show applied state instead
 * of assuming it. Failure/dead-letter changes go immediately; cursor-only progress is throttled.
 * A failed write-back is logged and never blocks or fails a delivery.
 */
export async function reportDeliveryState(states, subscription, previous, next, options = {}) {
  const report = options.reportDeliveryState;
  if (typeof report !== 'function') {
    return false;
  }
  const now = options.now ? new Date(options.now) : new Date();
  const changed = deliveryStateSignature(previous) !== deliveryStateSignature(next);
  const lastReportAt = previous?.lastReportAt ? new Date(previous.lastReportAt).getTime() : 0;
  const intervalMs = parseNumber(options.reportIntervalMs, DELIVERY_STATE_REPORT_INTERVAL_MS);
  if (!changed && now.getTime() - lastReportAt < intervalMs) {
    return false;
  }
  try {
    await report(subscription, {
      lastAckedCursor: next?.lastAckedCursor ?? previous?.lastAckedCursor ?? null,
      lastDeliveredAt: toIsoOrNull(next?.lastDeliveredAt),
      lastError: next?.lastError ?? null,
      deadLetteredAt: toIsoOrNull(next?.deadLetteredAt),
      consecutiveFailures: Number(next?.consecutiveFailures || 0),
      nextRetryAt: toIsoOrNull(next?.nextRetryAt),
    });
    await states.updateOne(
      deliveryStateIdentity(subscription),
      { $set: { lastReportAt: now } },
      { upsert: true },
    );
    return true;
  } catch (error) {
    console.warn(
      `delivery state write-back failed for ${subscription.tenantId}/${subscription.clientId}/${subscription.domain}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return false;
  }
}

function toIsoOrNull(value) {
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Topology push pulls the durable outbox from its owner over RPC. The dispatcher's own database
 * has no `topology_sync_events` collection — topology-service writes that outbox into its own
 * database and cross-database access is denied, so the local read this replaces returned nothing
 * in production.
 */
export async function nextTopologyEvent(subscription, state, options = {}) {
  const pull = options.topologySyncChanges;
  if (typeof pull !== 'function') {
    throw new Error('topology sync pull is not configured');
  }
  const after = String(state?.lastAckedCursor ?? '').trim() || '0';
  const result = await pull({
    tenantId: subscription.tenantId,
    after,
    limit: parseNumber(options.topologyPullLimit, TOPOLOGY_PULL_LIMIT),
  });
  const changes = Array.isArray(result?.data?.changes)
    ? result.data.changes
    : Array.isArray(result?.changes)
      ? result.changes
      : [];
  if (!changes.length) {
    return null;
  }
  const subscribedEvents =
    Array.isArray(subscription.subscribedEvents) && subscription.subscribedEvents.length
      ? subscription.subscribedEvents
      : null;
  for (const change of changes) {
    if (subscribedEvents && !subscribedEvents.includes(change.type)) {
      continue;
    }
    return {
      cursor: String(change.cursor),
      eventId: change.eventId,
      type: change.type,
      body: {
        tenantId: subscription.tenantId,
        ...change,
      },
    };
  }
  // Nothing in this batch is subscribed: advance past it, or a run of unsubscribed events stalls
  // the cursor forever and push dies silently.
  return { skipTo: String(changes[changes.length - 1].cursor) };
}

export async function nextWatchlistEvent(redis, subscription, state, watchlistChangeStream) {
  const streamKey = tenantWatchlistStream(subscription.tenantId, watchlistChangeStream);
  const afterCursor = String(state?.lastAckedCursor ?? '').trim();
  if (!afterCursor) {
    // First enable starts at the tail. The retained stream holds up to ~20,000 entries and
    // replaying all of them at a customer endpoint on enable is a blast; the snapshot API is the
    // sanctioned backfill.
    const tail = await redis.xrevrange(streamKey, '+', '-', 'COUNT', 1);
    const tailCursor = tail?.[0]?.[0];
    return tailCursor ? { skipTo: tailCursor } : null;
  }
  const earliest = await redis.xrange(streamKey, '-', '+', 'COUNT', 1);
  const earliestCursor = earliest?.[0]?.[0];
  if (earliestCursor && compareStreamIds(afterCursor, earliestCursor) < 0) {
    return {
      cursorExpired: true,
      reason:
        'watchlist subscription cursor is older than retained stream history; recover with snapshot',
    };
  }
  const entries = await redis.xrange(streamKey, `(${afterCursor}`, '+', 'COUNT', 50);
  for (const [cursor, fields] of entries) {
    const change = parseWatchlistChange(cursor, fields);
    if (!change) {
      continue;
    }
    if (
      Array.isArray(subscription.subscribedEvents) &&
      subscription.subscribedEvents.length &&
      !subscription.subscribedEvents.includes(change.type)
    ) {
      continue;
    }
    return {
      cursor: change.cursor,
      eventId: change.eventId,
      type: change.type,
      body: {
        tenantId: subscription.tenantId,
        ...change,
      },
    };
  }
  return null;
}

export async function processSubscription(db, redis, subscription, options = {}) {
  if (['watchlist', 'topology'].includes(subscription.domain) &&
      resolveAiServiceDeploymentMode(options.aiDeploymentMode ?? process.env.AI_SERVICE_DEPLOYMENT_MODE) !== 'cloud') return;
  const states = deliveryStates(db);
  const watchlistChangeStream = options.watchlistChangeStream || 'watchlist:change:stream';
  const now = options.now ? new Date(options.now) : new Date();

  const stored = await loadDeliveryState(states, subscription);
  const state = await resetDeadLetterOnReconfigure(states, subscription, stored);
  if (state !== stored) {
    // A reset happened (the reset returns the same object when it did not). Report it now rather
    // than waiting for the next delivery, or the admin screen keeps showing a dead subscription.
    await reportDeliveryState(states, subscription, stored, state, options);
  }
  if (isDeliveryPaused(state, now)) {
    return;
  }

  let event = null;
  switch (subscription.domain) {
    case 'topology':
      event = await nextTopologyEvent(subscription, state, options);
      break;
    case 'watchlist':
      event = await nextWatchlistEvent(redis, subscription, state, watchlistChangeStream);
      break;
    default:
      // device-identity pins the dispatchable domains server-side; this is belt-and-braces so an
      // unexpected domain can never fall through into the watchlist branch and be misdelivered.
      if (options.status) {
        options.status.lastSkippedDomain = subscription.domain;
        options.status.skippedDomainCount = Number(options.status.skippedDomainCount || 0) + 1;
      }
      return;
  }

  if (!event) {
    return;
  }
  if (event.cursorExpired) {
    const failed = await markFailure(
      states,
      subscription,
      state,
      event.reason,
      false,
      undefined,
      options,
    );
    await reportDeliveryState(states, subscription, state, { ...state, ...failed }, options);
    return;
  }
  if (event.skipTo) {
    const advanced = await advanceCursor(states, subscription, event.skipTo);
    await reportDeliveryState(states, subscription, state, { ...state, ...advanced }, options);
    return;
  }

  // A cached topology subscription cannot authorize delivery after a transport switch.
  const lease = subscription.domain === 'topology' && options.acquireTopologyWebhookDelivery
    ? await options.acquireTopologyWebhookDelivery(subscription) : undefined;
  if (lease === null) return;
  let delivery;
  try {
    if (lease && Date.parse(lease.expiresAt) - Date.now() <= parseNumber(options.requestTimeoutMs, 5000) + 5000) return;
    delivery = await deliverWebhook(subscription, event, {
    fetchImpl: options.fetchImpl,
    now: options.now,
    requestTimeoutMs: options.requestTimeoutMs,
    });
  const applied = delivery.ok
    ? await markSuccess(states, subscription, event.cursor, event.eventId, options.status)
    : await markFailure(
        states,
        subscription,
        state,
        delivery.reason,
        delivery.retryable,
        delivery.statusCode,
        options,
      );
  await reportDeliveryState(states, subscription, state, { ...state, ...applied }, options);
  } finally {
    if (lease) {
      try { await lease.release(); }
      catch { if (options.status) options.status.topologyLeaseReleaseFailed = true; }
    }
  }
}

// Keep parity with the shared contracts resolver without expanding this service's dependency graph.
export function resolveAiServiceDeploymentMode(raw) {
  const mode = raw?.trim() || 'on_premise';
  if (mode !== 'on_premise' && mode !== 'cloud')
    throw new Error('AI_SERVICE_DEPLOYMENT_MODE must be on_premise or cloud');
  return mode;
}

export function buildWebhookRequest(subscription, event, { now = new Date() } = {}) {
  if (!subscription.webhookUrl?.trim()) {
    return { ok: false, retryable: false, reason: 'webhookUrl is not configured' };
  }
  try {
    assertAllowedWebhookTarget(subscription.webhookUrl, subscription.domain);
  } catch (error) {
    return {
      ok: false,
      retryable: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  const signingSecret = resolveSigningSecret(subscription.signingSecretRef);
  if (!signingSecret) {
    return {
      ok: false,
      retryable: false,
      reason: `signing secret reference "${subscription.signingSecretRef || ''}" could not be resolved`,
    };
  }

  const body = JSON.stringify(event.body);
  const tenantId = String(subscription.tenantId ?? event.body?.tenantId ?? '').trim();
  if (!tenantId) {
    return {
      ok: false,
      retryable: false,
      reason: 'tenant context is required for sync webhook delivery',
    };
  }
  const timestamp = now.toISOString();
  const signature = signPayload(signingSecret, event.eventId, timestamp, body);
  const headers = {
    'Content-Type': 'application/json',
    'X-Veyviz-Event-Id': event.eventId,
    'X-Veyviz-Event-Type': event.type,
    'X-Veyviz-Timestamp': timestamp,
    'X-Veyviz-Signature': signature,
    'X-Veyviz-Replay-Window-Seconds': String(subscription.replayWindowSeconds ?? 300),
    'X-Veyviz-Domain': subscription.domain,
    'X-Veyviz-Cursor': event.cursor,
    'X-Veyviz-Tenant-Id': tenantId,
  };
  return {
    ok: true,
    url: subscription.webhookUrl,
    init: {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
    },
  };
}

export async function deliverWebhook(subscription, event, options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const requestTimeoutMs = parseNumber(options.requestTimeoutMs, 5000);
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      retryable: true,
      reason: 'fetch implementation is not available',
    };
  }

  const request = buildWebhookRequest(subscription, event, { now: options.now });
  if (!request.ok) {
    return request;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const response = await fetchImpl(request.url, {
      ...request.init,
      signal: controller.signal,
    });
    if (response.ok) {
      return { ok: true };
    }
    return {
      ok: false,
      retryable: isRetryableStatus(response.status),
      reason: `webhook returned ${response.status}`,
      statusCode: response.status,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      retryable: true,
      reason: /aborted|timeout/i.test(message) ? 'webhook request timed out' : message,
    };
  } finally {
    clearTimeout(timeout);
  }
}
