export type RetainedStreamPolicyPayload = {
  version: number;
  sdEnabled: boolean;
  sdCloudEnabled?: boolean;
  aiHdEnabled: boolean;
  aiHdDelivery?: 'cloud' | 'direct';
  aiHdAllowedClients?: string[];
  reason: string;
  updatedAt: number;
};

function parseAiHdDelivery(value: unknown): 'cloud' | 'direct' | undefined {
  if (value === undefined) return undefined;
  if (value === 'cloud' || value === 'direct') return value;
  throw new Error('invalid aiHdDelivery');
}

/** Service-client ids the connector may serve directly — a deny-only narrowing check. */
function parseAiHdAllowedClients(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  const clients = Array.isArray(value)
    ? value.map((client) => (typeof client === 'string' ? client.trim() : ''))
    : [];
  if (!clients.length || clients.length > 16 || clients.some((client) => !client)) {
    throw new Error('invalid aiHdAllowedClients');
  }
  return clients;
}

/**
 * Rebuilds the retained MQTT policy payload from a `/bridge/stream-policy` request body.
 *
 * This is the wire drop-point: the upstream publisher spreads the whole policy record,
 * but only the fields named here ever reach the connector. Anything absent from the body
 * stays absent from the payload — a legacy body still serializes to exactly the five keys
 * it did before the ai_hd direct-feed fields existed, in the same order. It is also what
 * guarantees the retired `aiHdAllowedPeers` cannot reach a connector: an outbox row
 * queued before that field was deleted still carries it, and it is dropped here.
 */
export function buildRetainedStreamPolicyPayload(
  body: Record<string, unknown>,
): RetainedStreamPolicyPayload {
  const version = Number(body.version);
  if (!Number.isFinite(version)) {
    throw new Error('invalid payload');
  }

  const aiHdDelivery = parseAiHdDelivery(body.aiHdDelivery);
  if (body.sdCloudEnabled !== undefined && typeof body.sdCloudEnabled !== 'boolean') {
    throw new Error('invalid sdCloudEnabled');
  }
  const aiHdAllowedClients = parseAiHdAllowedClients(body.aiHdAllowedClients);
  const reason =
    typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'inventory_toggle';

  return {
    version: Math.max(0, Math.floor(version)),
    sdEnabled: body.sdEnabled !== false,
    ...(typeof body.sdCloudEnabled === 'boolean' ? { sdCloudEnabled: body.sdCloudEnabled } : {}),
    aiHdEnabled: body.aiHdEnabled === true,
    ...(aiHdDelivery ? { aiHdDelivery } : {}),
    ...(aiHdDelivery && aiHdAllowedClients ? { aiHdAllowedClients } : {}),
    reason,
    updatedAt: Number(body.updatedAt) || Date.now(),
  };
}
