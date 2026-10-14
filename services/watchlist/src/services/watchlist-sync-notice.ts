import { AiWakeNoticeSchema, AiWakeRuntimeSnapshotSchema, buildAiWakeTopic, DEVICE_IDENTITY_COMMANDS } from '@veyviz/contracts';
import type { ClientProxy } from '@nestjs/microservices';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { firstValueFrom, timeout } from 'rxjs';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';

export async function loadWatchlistSyncAssociations(tenantId: string, client: ClientProxy) {
  const internalToken = resolveSecretEnvValue({
    fileKeys: ['DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE'],
    valueKeys: ['DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN'],
    readFile: (path) => readFileSync(path, 'utf8'),
  });
  if (!internalToken) throw new Error('watchlist notice identity credential is unavailable');
  const response = await firstValueFrom(client.send<{ data?: unknown }>(
    { cmd: DEVICE_IDENTITY_COMMANDS.aiAssociationsRuntimeSnapshot },
    { tenantId, family: 'watchlist', internalToken },
  ).pipe(timeout(3000)));
  const snapshot = AiWakeRuntimeSnapshotSchema.parse(response?.data);
  if (snapshot.aiWakeAssociations.some((row) => row.tenantId !== tenantId))
    throw new Error('watchlist notice association tenant mismatch');
  return snapshot.aiWakeAssociations;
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
  const base = (process.env.MQTT_BRIDGE_INTERNAL_BASE?.trim() || process.env.MQTT_BRIDGE_API_BASE?.trim() || 'http://mqtt-bridge:4000').replace(/\/$/, '');
  if (!['http://mqtt-bridge:4000', 'https://mqtt-bridge:4443', 'https://mqtt-bridge-tls:4443'].includes(base))
    throw new Error('watchlist notice bridge target is not approved');
  const token = resolveSecretEnvValue({
    fileKeys: ['MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE'],
    valueKeys: ['MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN'],
    readFile: (path) => readFileSync(path, 'utf8'),
  });
  if (!token) throw new Error('watchlist notice bridge credential is unavailable');
  const response = await fetchImpl(`${base}/bridge/ai-notices`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': token },
    body: JSON.stringify({ tenantId, topic, notice }), redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error('watchlist notice bridge refused publication');
  const reply = await response.json() as { accepted?: boolean; noticeId?: string };
  if (reply.accepted !== true || reply.noticeId !== notice.noticeId)
    throw new Error('watchlist notice acknowledgement mismatch');
}
