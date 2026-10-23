export type TopologySyncTransport = 'webhook' | 'mqtt';

export type TopologyScopeSelection = {
  connectorDeviceId: string;
  connectorAgentId: string;
  cameraRefs: string[];
};

export type TopologyScopeSnapshot = {
  transport: TopologySyncTransport;
  binding: TopologyScopeSelection | null;
  associationVersion: number | null;
  enabled: boolean;
  disabledReason: string | null;
};

export type ScopeConnector = { deviceId: string; status?: string; mqttIdentityEnabled?: boolean };
export type ScopeCameraMapping = { cameraId: string; agentId?: string };

export function readTopologyScope(payload: unknown): TopologyScopeSnapshot {
  const envelope = payload as { data?: unknown } | null;
  const row = (envelope?.data ?? payload) as {
    topologySyncTransport?: TopologySyncTransport;
    topologySyncBinding?: TopologyScopeSelection | null;
    topologySyncAssociation?: { associationVersion?: number; enabled?: boolean; disabledReason?: string };
  } | null;
  const version = row?.topologySyncAssociation?.associationVersion;
  if (!Number.isSafeInteger(version) || Number(version) <= 0) {
    throw new Error('Current topology scope version is unavailable');
  }
  return {
    transport: row?.topologySyncTransport === 'mqtt' ? 'mqtt' : 'webhook',
    binding: row?.topologySyncBinding ?? null,
    associationVersion: Number(version),
    enabled: row?.topologySyncAssociation?.enabled === true,
    disabledReason: row?.topologySyncAssociation?.disabledReason ?? null,
  };
}

export function topologyTransportUpdate(
  transport: TopologySyncTransport,
  selection: TopologyScopeSelection,
  snapshot: TopologyScopeSnapshot,
) {
  if (!snapshot.associationVersion) throw new Error('Current topology scope version is unavailable');
  return transport === 'mqtt'
    ? { action: 'enable' as const, expectedAssociationVersion: snapshot.associationVersion, ...selection }
    : { action: 'select-transport' as const, transport, expectedAssociationVersion: snapshot.associationVersion };
}

/** Only current registered MQTT connectors and exact agent/camera mappings can be submitted. */
export function canSaveTopologyScope(
  selection: TopologyScopeSelection,
  snapshot: TopologyScopeSnapshot | null,
  connectors: ScopeConnector[],
  mappingsDeviceId: string,
  cameras: ScopeCameraMapping[],
): boolean {
  return snapshot?.associationVersion != null &&
    connectors.some((row) => row.deviceId === selection.connectorDeviceId &&
      row.status === 'active' && row.mqttIdentityEnabled === true) &&
    mappingsDeviceId === selection.connectorDeviceId && Boolean(selection.connectorAgentId) &&
    selection.cameraRefs.length > 0 && selection.cameraRefs.length <= 10000 &&
    new Set(selection.cameraRefs).size === selection.cameraRefs.length &&
    selection.cameraRefs.every((cameraId) => cameras.some((row) =>
      row.cameraId === cameraId && row.agentId === selection.connectorAgentId));
}
