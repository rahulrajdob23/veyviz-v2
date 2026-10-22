export type ConnectorSignalingScope = 'agent' | 'camera';
export type ConnectorMqttBinding = {
  agentId: string;
  cameraId: string;
  scope: ConnectorSignalingScope;
};
const safe = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(value);
// Pi camera state is published every 15s; allow two missed intervals plus transit time.
const VIEWER_PEER_STALE_MS = 35_000;
export function connectorOfferTopic(tenantId: string, binding: ConnectorMqttBinding) {
  if (!safe(tenantId) || !safe(binding.agentId) || !safe(binding.cameraId))
    throw new Error('invalid_connector_binding');
  return `tenants/${tenantId}/agents/${binding.agentId}/${binding.scope === 'camera' ? `cameras/${binding.cameraId}/` : ''}webrtc/offer`;
}
export function parseConnectorTopic(topic: string): {
  tenantId: string;
  agentId: string;
  cameraId?: string;
  leaf: string;
  scope: ConnectorSignalingScope;
} | null {
  const parts = topic.split('/');
  if (parts[0] !== 'tenants' || parts[2] !== 'agents' || !safe(parts[1]) || !safe(parts[3]))
    return null;
  if (
    parts.length === 8 &&
    parts[4] === 'cameras' &&
    safe(parts[5]) &&
    parts[6] === 'webrtc' &&
    parts[7] === 'answer'
  )
    return {
      tenantId: parts[1],
      agentId: parts[3],
      cameraId: parts[5],
      leaf: 'webrtc/answer',
      scope: 'camera',
    };
  const leaf = parts.slice(4).join('/');
  if (!['webrtc/answer', 'webrtc/ice/from-agent'].includes(leaf)) return null;
  return { tenantId: parts[1], agentId: parts[3], leaf, scope: 'agent' };
}
export function connectorAnswerMatches(
  expected: ConnectorMqttBinding | undefined,
  actual: ConnectorMqttBinding | undefined,
) {
  return Boolean(
    expected &&
      actual &&
      expected.agentId === actual.agentId &&
      expected.cameraId === actual.cameraId &&
      expected.scope === actual.scope,
  );
}
export function selectConnectorScope(
  row: unknown,
  target: { resourceId: string; agentId: string; cameraId: string; variant?: string; route?: string },
  now = Date.now(),
): ConnectorSignalingScope | null {
  if (!row || typeof row !== 'object') return null;
  const camera = row as {
    id?: unknown;
    agentId?: unknown;
    cameraId?: unknown;
    status?: unknown;
    streamRuntime?: {
      viewerPeer?: {
        running?: boolean;
        ready?: boolean;
        reportedAt?: number;
        signalingScope?: string;
        version?: number;
        variants?: string[];
        routes?: string[];
        variantReady?: Record<string, boolean>;
      };
    };
  };
  const peer = camera.streamRuntime?.viewerPeer;
  if (
    camera.id !== target.resourceId ||
    camera.agentId !== target.agentId ||
    camera.cameraId !== target.cameraId ||
    camera.status !== 'online' ||
    peer?.ready !== true ||
    peer?.running !== true ||
    typeof peer.reportedAt !== 'number' ||
    !Number.isFinite(peer.reportedAt) ||
    peer.reportedAt > now ||
    now - peer.reportedAt > VIEWER_PEER_STALE_MS
  )
    return null;
  if (target.variant !== undefined || target.route !== undefined) {
    if (peer.version !== 2 || !target.variant || !target.route ||
        !peer.variants?.includes(target.variant) || !peer.routes?.includes(target.route) ||
        peer.variantReady?.[target.variant] !== true) return null;
  }
  if (peer.signalingScope === 'camera') return 'camera';
  return peer.signalingScope === undefined || peer.signalingScope === 'agent' ? 'agent' : null;
}
// A newly rolled Hub may connect before the runtime owner has published its new ACL.
// Retry denied SUBACKs without reconnecting or broadening the requested topic.
export function subscribeCameraAnswers(
  client: {
    connected: boolean;
    subscribe: (
      topic: string,
      callback: (error: Error | null, grants?: Array<{ qos: number }>) => void,
    ) => unknown;
  },
  schedule = (fn: () => void) => setTimeout(fn, 5000),
) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = () => {
    if (stopped) return;
    if (!client.connected) {
      timer = schedule(attempt);
      return;
    }
    client.subscribe('tenants/+/agents/+/cameras/+/webrtc/answer', (error, grants) => {
      if (stopped) return;
      if (error || !grants?.length || grants.some((grant) => grant.qos === 128))
        timer = schedule(attempt);
    });
  };
  attempt();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
