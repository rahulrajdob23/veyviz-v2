import {
  buildRuntimeConfigDeviceSnapshot,
  loadAllRuntimeConfigDeviceRows,
} from './runtime-config-device-identity.source';

describe('runtime-config device identity snapshot', () => {
  it('builds complete device and binding facts for one tenant', () => {
    expect(
      buildRuntimeConfigDeviceSnapshot('tenant-a', [
        {
          tenantId: 'tenant-a',
          deviceId: 'device-1',
          mqttIdentityEnabled: true,
          agents: ['agent-1'],
          cameras: [{ cameraId: 'cam-1', agentId: 'agent-1', siteId: 'site-1' }],
        },
      ]),
    ).toEqual({
      devices: [{ tenantId: 'tenant-a', deviceId: 'device-1', mqttIdentityEnabled: true }],
      agentBindings: [{ tenantId: 'tenant-a', deviceId: 'device-1', agentId: 'agent-1' }],
      cameraBindings: [
        {
          tenantId: 'tenant-a',
          deviceId: 'device-1',
          cameraId: 'cam-1',
          agentId: 'agent-1',
          siteId: 'site-1',
        },
      ],
    });
  });

  it('rejects a wrong-tenant row from the device identity owner', () => {
    expect(() =>
      buildRuntimeConfigDeviceSnapshot('tenant-a', [
        { tenantId: 'tenant-b', deviceId: 'device-1' },
      ]),
    ).toThrow('runtime_config_device_snapshot_tenant_mismatch');
  });

  it('loads every owner page instead of silently truncating at 500 devices', async () => {
    const calls: Array<{ limit: number; offset: number }> = [];
    const rows = await loadAllRuntimeConfigDeviceRows(async (limit, offset) => {
      calls.push({ limit, offset });
      return offset === 0
        ? { data: Array.from({ length: 500 }, (_, index) => ({ deviceId: `d-${index}` })) }
        : { data: [{ deviceId: 'd-500' }], page: { hasMore: false } };
    });

    expect(rows).toHaveLength(501);
    expect(calls).toEqual([
      { limit: 500, offset: 0 },
      { limit: 500, offset: 500 },
    ]);
  });
});
