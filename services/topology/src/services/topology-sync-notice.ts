import {
  AiWakeRuntimeSnapshotSchema,
  AiWakeNoticeSchema,
  buildAiWakeTopic,
} from '@veyviz/contracts';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';

/** Association must come from a fresh Device Identity owner read after the journal commit. */
export async function publishTopologySyncNotice(
  tenantId: string,
  rawAssociation: unknown,
  fetchImpl = fetch,
) {
  const association = AiWakeRuntimeSnapshotSchema.parse({ aiWakeAssociations: [rawAssociation] })
    .aiWakeAssociations[0];
  if (association.tenantId !== tenantId) throw new Error('topology notice tenant mismatch');
  if (association.family !== 'topology') throw new Error('topology notice family mismatch');
  const { connectorAgentId, serviceClientId, associationVersion } = association;
  const now = Date.now();
  const notice = AiWakeNoticeSchema.parse({
    schemaVersion: 'veyviz.ai-wake.v1',
    kind: 'ai.sync.changed',
    family: 'topology',
    noticeId: randomUUID(),
    tenantId,
    connectorAgentId,
    serviceClientId,
    associationVersion,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 60000).toISOString(),
  });
  const topic = buildAiWakeTopic({ tenantId, connectorAgentId, serviceClientId });
  const base = (
    process.env.MQTT_BRIDGE_INTERNAL_BASE?.trim() ||
    process.env.MQTT_BRIDGE_API_BASE?.trim() ||
    'http://mqtt-bridge:4000'
  ).replace(/\/$/, '');
  if (
    ![
      'http://mqtt-bridge:4000',
      'https://mqtt-bridge:4443',
      'https://mqtt-bridge-tls:4443',
    ].includes(base)
  )
    throw new Error('topology notice bridge target is not approved');
  const token = resolveSecretEnvValue({
    fileKeys: ['MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE'],
    valueKeys: ['MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN'],
    readFile: (path) => readFileSync(path, 'utf8'),
  });
  if (!token) throw new Error('topology notice bridge credential is unavailable');
  const response = await fetchImpl(`${base}/bridge/ai-notices`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-token': token },
    body: JSON.stringify({ tenantId, topic, notice }),
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error('topology notice bridge refused publication');
  const reply = (await response.json()) as { accepted?: boolean; noticeId?: string };
  if (reply.accepted !== true || reply.noticeId !== notice.noticeId)
    throw new Error('topology notice acknowledgement mismatch');
}
