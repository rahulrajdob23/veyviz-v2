import { canSaveTopologyScope, readTopologyScope, topologyTransportUpdate } from './topology-scope';

describe('topology scope selection', () => {
  const selected = { connectorDeviceId: 'box-a', connectorAgentId: 'agent-a', cameraRefs: ['camera-a'] };
  const connectors = [{ deviceId: 'box-a', status: 'active', mqttIdentityEnabled: true }];
  const cameras = [{ cameraId: 'camera-a', agentId: 'agent-a' }];
  const current = readTopologyScope({ data: { topologySyncBinding: selected,
    topologySyncAssociation: { associationVersion: 17, enabled: false } } });

  it('retains disabled binding and the server CAS version', () => {
    expect(current).toEqual({ transport: 'webhook', binding: selected, associationVersion: 17, enabled: false, disabledReason: null });
    expect(canSaveTopologyScope(selected, current, connectors, 'box-a', cameras)).toBe(true);
  });

  it('reloads the active transport and retains the inactive MQTT mapping', () => {
    for (const transport of ['webhook', 'mqtt'] as const) {
      const snapshot = readTopologyScope({ topologySyncTransport: transport, topologySyncBinding: selected,
        topologySyncAssociation: { associationVersion: 18, enabled: transport === 'mqtt' } });
      expect(snapshot.transport).toBe(transport);
      expect(snapshot.binding).toEqual(selected);
    }
  });

  it('selects webhook without requiring or deleting an MQTT mapping', () => {
    expect(topologyTransportUpdate('webhook', { connectorDeviceId: '', connectorAgentId: '', cameraRefs: [] }, current))
      .toEqual({ action: 'select-transport', transport: 'webhook', expectedAssociationVersion: 17 });
    expect(current.binding).toEqual(selected);
    expect(topologyTransportUpdate('mqtt', selected, current))
      .toEqual({ action: 'enable', expectedAssociationVersion: 17, ...selected });
    expect(() => topologyTransportUpdate('webhook', selected, { ...current, associationVersion: null }))
      .toThrow('Current topology scope version is unavailable');
  });

  it('refuses stale mapping responses and cameras mapped to another agent', () => {
    expect(canSaveTopologyScope(selected, current, connectors, 'box-b', cameras)).toBe(false);
    expect(canSaveTopologyScope(selected, current, connectors, 'box-a', [{ cameraId: 'camera-a', agentId: 'agent-b' }])).toBe(false);
    expect(canSaveTopologyScope({ ...selected, cameraRefs: ['camera-removed'] }, current, connectors, 'box-a', cameras)).toBe(false);
  });

  it('refuses missing versions, disabled MQTT identities and empty or duplicate cameras', () => {
    for (const payload of [null, {}, { data: {} }, { data: { topologySyncAssociation: { associationVersion: 0 } } }]) {
      expect(() => readTopologyScope(payload)).toThrow('Current topology scope version is unavailable');
    }
    expect(canSaveTopologyScope(selected, { ...current, associationVersion: null }, connectors, 'box-a', cameras)).toBe(false);
    expect(canSaveTopologyScope(selected, current, [{ ...connectors[0], mqttIdentityEnabled: false }], 'box-a', cameras)).toBe(false);
    for (const cameraRefs of [[], ['camera-a', 'camera-a']]) {
      expect(canSaveTopologyScope({ ...selected, cameraRefs }, current, connectors, 'box-a', cameras)).toBe(false);
    }
  });

  it('uses active camera mappings for direct AI delivery without requiring the connector MQTT identity', () => {
    const mappedDevice = { ...connectors[0], mqttIdentityEnabled: false };
    expect(canSaveTopologyScope(selected, current, [mappedDevice], 'box-a', cameras, false)).toBe(true);
    expect(canSaveTopologyScope(selected, current, [{ ...mappedDevice, status: 'revoked' }], 'box-a', cameras, false)).toBe(false);
    expect(canSaveTopologyScope(selected, current, [mappedDevice], 'box-a', [], false)).toBe(false);
  });
});
