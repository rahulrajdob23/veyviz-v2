export type RetainedStreamPolicyPayload = {
  version: number;
  sdEnabled: boolean;
  aiHdEnabled: boolean;
  aiHdDelivery?: 'cloud' | 'direct';
  aiHdAllowedPeers?: string[];
  reason: string;
  updatedAt: number;
};

// Tailscale CGNAT range 100.64.0.0/10. Duplicated from runtime-config-controller's
// authority-store on purpose: separate service, separate deploy train, and a shared
// package would couple the bridge's release to the controller's.
function isCgnatIpv4(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const octets = value.trim().split('.');
  if (octets.length !== 4 || octets.some((part) => !/^\d{1,3}$/.test(part))) return false;
  const [first, second, third, fourth] = octets.map(Number);
  return first === 100 && second >= 64 && second <= 127 && third <= 255 && fourth <= 255;
}

function parseAiHdDelivery(value: unknown): 'cloud' | 'direct' | undefined {
  if (value === undefined) return undefined;
  if (value === 'cloud' || value === 'direct') return value;
  throw new Error('invalid aiHdDelivery');
}

function parseAiHdAllowedPeers(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  const peers = Array.isArray(value)
    ? value.map((peer) => (typeof peer === 'string' ? peer.trim() : peer))
    : undefined;
  if (!peers || peers.length < 1 || peers.length > 16 || !peers.every(isCgnatIpv4)) {
    throw new Error('invalid aiHdAllowedPeers');
  }
  return peers as string[];
}

/**
 * Rebuilds the retained MQTT policy payload from a `/bridge/stream-policy` request body.
 *
 * This is the wire drop-point: the upstream publisher spreads the whole policy record,
 * but only the fields named here ever reach the connector. Anything absent from the body
 * stays absent from the payload — a legacy body still serializes to exactly the five keys
 * it did before the ai_hd direct-feed fields existed, in the same order.
 */
export function buildRetainedStreamPolicyPayload(
  body: Record<string, unknown>,
): RetainedStreamPolicyPayload {
  const version = Number(body.version);
  if (!Number.isFinite(version)) {
    throw new Error('invalid payload');
  }

  const aiHdDelivery = parseAiHdDelivery(body.aiHdDelivery);
  const aiHdAllowedPeers = parseAiHdAllowedPeers(body.aiHdAllowedPeers);
  const reason =
    typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim() : 'inventory_toggle';

  return {
    version: Math.max(0, Math.floor(version)),
    sdEnabled: body.sdEnabled !== false,
    aiHdEnabled: body.aiHdEnabled === true,
    ...(aiHdDelivery ? { aiHdDelivery } : {}),
    ...(aiHdDelivery && aiHdAllowedPeers ? { aiHdAllowedPeers } : {}),
    reason,
    updatedAt: Number(body.updatedAt) || Date.now(),
  };
}
