import { createHmac } from 'node:crypto';

export const retryScheduleMs = [0, 1000, 5000, 30000, 300000, 1800000, 21600000];

export function parseNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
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

export function toTopologyChange(event) {
  return {
    cursor: String(event.seq),
    eventId: event.eventId,
    type: event.type,
    entityType: event.entityType,
    entityId: event.entityId,
    occurredAt: new Date(event.occurredAt).toISOString(),
    schemaVersion: event.schemaVersion ?? 1,
    entityVersion: event.entityVersion,
    payload: event.payload,
    tombstone: event.tombstone,
  };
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

export async function markSuccess(subscriptions, subscription, cursor, eventId, status = null) {
  const now = new Date();
  await subscriptions.updateOne(subscriptionUpdateIdentity(subscription), {
    $set: {
      lastAckedCursor: cursor,
      consecutiveFailures: 0,
      lastDeliveredAt: now,
      lastError: null,
      updatedAt: now,
    },
    $unset: {
      firstFailureAt: '',
      nextRetryAt: '',
      deadLetteredAt: '',
    },
  });
  if (status) {
    status.lastSuccessAt = now.toISOString();
    status.lastProcessedSubscription = `${subscription.tenantId}/${subscription.clientId}/${subscription.domain}`;
    status.lastDeliveredEvent = eventId;
  }
}

export async function markFailure(
  subscriptions,
  subscription,
  reason,
  retryable,
  statusCode,
  { status = null, maxAttempts = 20, maxRetryWindowMs = 86400000 } = {},
) {
  const now = new Date();
  const firstFailureAt = subscription.firstFailureAt ? new Date(subscription.firstFailureAt) : now;
  const consecutiveFailures = Number(subscription.consecutiveFailures || 0) + 1;
  const exhausted =
    !retryable ||
    consecutiveFailures >= maxAttempts ||
    now.getTime() - firstFailureAt.getTime() >= maxRetryWindowMs;

  const update = {
    $set: {
      consecutiveFailures,
      firstFailureAt,
      lastError: reason,
      deadLetteredAt: exhausted ? now : null,
      updatedAt: now,
    },
  };
  if (exhausted) {
    update.$unset = { nextRetryAt: '' };
  } else {
    update.$set.nextRetryAt = new Date(now.getTime() + nextRetryDelayMs(consecutiveFailures));
  }

  await subscriptions.updateOne(subscriptionUpdateIdentity(subscription), update);
  if (status) {
    status.lastFailureAt = now.toISOString();
    status.lastFailureReason = reason;
    status.lastProcessedSubscription = `${subscription.tenantId}/${subscription.clientId}/${subscription.domain}`;
    status.healthy = false;
  }
}

export function subscriptionUpdateIdentity(subscription) {
  const tenantId = String(subscription?.tenantId ?? '').trim();
  const clientId = String(subscription?.clientId ?? '').trim();
  const domain = String(subscription?.domain ?? '').trim();
  if (!subscription?._id || !tenantId || !clientId || !domain) {
    throw new Error('subscription update identity requires _id, tenantId, clientId, and domain');
  }
  return {
    _id: subscription._id,
    tenantId,
    clientId,
    domain,
  };
}

export async function nextTopologyEvent(db, subscription) {
  const afterCursor = Number(subscription.lastAckedCursor || '0') || 0;
  const filter = {
    tenantId: subscription.tenantId,
    seq: { $gt: afterCursor },
  };
  if (Array.isArray(subscription.subscribedEvents) && subscription.subscribedEvents.length) {
    filter.type = { $in: subscription.subscribedEvents };
  }
  const event = await db
    .collection('topology_sync_events')
    .find(filter)
    .sort({ seq: 1 })
    .limit(1)
    .next();
  if (!event) {
    return null;
  }
  const change = toTopologyChange(event);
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

export async function nextWatchlistEvent(redis, subscription, watchlistChangeStream) {
  const streamKey = tenantWatchlistStream(subscription.tenantId, watchlistChangeStream);
  const afterCursor = subscription.lastAckedCursor?.trim();
  if (afterCursor) {
    const earliest = await redis.xrange(streamKey, '-', '+', 'COUNT', 1);
    const earliestCursor = earliest?.[0]?.[0];
    if (earliestCursor && compareStreamIds(afterCursor, earliestCursor) < 0) {
      return {
        cursorExpired: true,
        reason:
          'watchlist subscription cursor is older than retained stream history; recover with snapshot',
      };
    }
  }
  const entries = await redis.xrange(
    streamKey,
    afterCursor ? `(${afterCursor}` : '-',
    '+',
    'COUNT',
    50,
  );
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
  const subscriptions = db.collection('integration_subscriptions');
  const watchlistChangeStream = options.watchlistChangeStream || 'watchlist:change:stream';
  const event =
    subscription.domain === 'topology'
      ? await nextTopologyEvent(db, subscription)
      : await nextWatchlistEvent(redis, subscription, watchlistChangeStream);

  if (!event) {
    return;
  }
  if (event.cursorExpired) {
    await markFailure(subscriptions, subscription, event.reason, false, undefined, options);
    return;
  }

  const delivery = await deliverWebhook(subscription, event, {
    fetchImpl: options.fetchImpl,
    now: options.now,
    requestTimeoutMs: options.requestTimeoutMs,
  });
  if (delivery.ok) {
    await markSuccess(subscriptions, subscription, event.cursor, event.eventId, options.status);
    return;
  }
  await markFailure(
    subscriptions,
    subscription,
    delivery.reason,
    delivery.retryable,
    delivery.statusCode,
    options,
  );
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
