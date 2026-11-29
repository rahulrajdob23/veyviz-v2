import {
  AI_CLIENT_MQTT_TARGETS,
  AiClientDeliveryRouteSchema,
  AiClientWakeSchema,
  AiWakeNoticeSchema,
  AiWakeRuntimeSnapshotSchema,
  buildAiWakeTopic,
  DEVICE_IDENTITY_COMMANDS,
} from '@veyviz/contracts';
import type { ClientProxy } from '@nestjs/microservices';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';

function identityToken() {
  const internalToken = resolveSecretEnvValue({
    fileKeys: ['DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE'],
    valueKeys: ['DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN'],
    readFile: (path) => readFileSync(path, 'utf8'),
  });
  if (!internalToken) throw new Error('watchlist notice identity credential is unavailable');
  return internalToken;
}

export async function loadWatchlistSyncAssociations(tenantId: string, client: ClientProxy) {
  const response = await firstValueFrom(client.send<{ data?: unknown }>(
    { cmd: DEVICE_IDENTITY_COMMANDS.aiAssociationsRuntimeSnapshot },
    { tenantId, family: 'watchlist', internalToken: identityToken() },
  ).pipe(timeout(3000)));
  const snapshot = AiWakeRuntimeSnapshotSchema.parse(response?.data);
  if (snapshot.aiWakeAssociations.some((row) => row.tenantId !== tenantId))
    throw new Error('watchlist notice association tenant mismatch');
  return snapshot.aiWakeAssociations;
}

export async function loadDirectAiWatchlistTargets(tenantId: string, client: ClientProxy) {
  const response = await firstValueFrom(client.send<{ data?: unknown }>(
    { cmd: AI_CLIENT_MQTT_TARGETS },
    { tenantId, family: 'watchlist', scopeRef: 'directory', internalToken: identityToken() },
  ).pipe(timeout(3000)));
  const routes = AiClientDeliveryRouteSchema.array().max(10000).parse(response?.data);
  if (routes.some((route) => route.tenantId !== tenantId || route.family !== 'watchlist' || route.scopeRef !== 'directory'))
    throw new Error('watchlist notice route mismatch');
  return routes;
}

/** Called only for committed journal entries with a freshly read owner association. */
export async function publishWatchlistSyncNotice(tenantId: string, rawAssociation: unknown, fetchImpl = fetch) {
  const association = AiWakeRuntimeSnapshotSchema.parse({ aiWakeAssociations: [rawAssociation] }).aiWakeAssociations[0];
  if (association.tenantId !== tenantId) throw new Error('watchlist notice tenant mismatch');
  const { connectorAgentId, serviceClientId, associationVersion } = association;
  const now = Date.now();
  const notice = AiWakeNoticeSchema.parse({
    schemaVersion: 'veyviz.ai-wake.v1', kind: 'ai.sync.changed', family: 'watchlist',
    noticeId: randomUUID(), tenantId, connectorAgentId, serviceClientId, associationVersion,
    createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString(),
  });
  const topic = buildAiWakeTopic({ tenantId, connectorAgentId, serviceClientId });
  await sendNotice('/bridge/ai-notices', { tenantId, topic, notice }, notice.noticeId, fetchImpl);
}

export async function publishDirectAiWatchlistNotice(tenantId: string, rawRoute: unknown, fetchImpl = fetch) {
  const route = AiClientDeliveryRouteSchema.parse(rawRoute);
  if (route.tenantId !== tenantId || route.family !== 'watchlist' || route.scopeRef !== 'directory')
    throw new Error('watchlist notice route mismatch');
  const now = Date.now();
  const notice = AiClientWakeSchema.parse({
    ...route, schemaVersion: 'veyviz.ai-client-wake.v1', noticeId: randomUUID(),
    createdAt: new Date(now).toISOString(), expiresAt: new Date(now + 60000).toISOString(),
  });
  await sendNotice('/bridge/ai-client-notices', notice, notice.noticeId, fetchImpl);
}

async function sendNotice(path: string, body: unknown, noticeId: string, fetchImpl: typeof fetch) {
  const base = (process.env.MQTT_BRIDGE_INTERNAL_BASE?.trim() || process.env.MQTT_BRIDGE_API_BASE?.trim() || 'http://mqtt-bridge:4000').replace(/\/$/, '');
  if (!['http://mqtt-bridge:4000', 'https://mqtt-bridge:4443', 'https://mqtt-bridge-tls:4443'].includes(base))
    throw new Error('watchlist notice bridge target is not approved');
  const token = resolveSecretEnvValue({
    fileKeys: ['MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE'],
    valueKeys: ['MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN'],
    readFile: (path) => readFileSync(path, 'utf8'),
  });
  if (!token) throw new Error('watchlist notice bridge credential is unavailable');
  const response = await fetchImpl(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': token },
    body: JSON.stringify(body), redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error('watchlist notice bridge refused publication');
  const reply = await response.json() as { accepted?: boolean; noticeId?: string };
  if (reply?.accepted !== true || reply.noticeId !== noticeId)
    throw new Error('watchlist notice acknowledgement mismatch');
}
