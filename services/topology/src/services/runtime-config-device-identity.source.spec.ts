/* eslint-disable @typescript-eslint/no-explicit-any -- Test doubles deliberately accept malformed persisted and transport payloads. */
import {
  buildRuntimeConfigDeviceSnapshot,
  loadAllRuntimeConfigDeviceRows,
  readAiWakeRuntimeAssociations,
  RuntimeConfigDeviceIdentitySource,
} from './runtime-config-device-identity.source';
import { of, throwError } from 'rxjs';
import { DEVICE_IDENTITY_COMMANDS } from '@veyviz/contracts';

describe('runtime-config device identity snapshot', () => {
  const association = {
    tenantId: 'v41_acl_a',
    connectorDeviceId: 'v41_acl_device',
    connectorAgentId: 'v41_acl_agent',
    serviceClientId: 'v41_acl_ai',
    associationVersion: 2,
    enabled: true,
  };
  it('accepts only complete strict current-owner projection for the exact tenant', () => {
    expect(
      readAiWakeRuntimeAssociations('v41_acl_a', { aiWakeAssociations: [association] }),
    ).toEqual([association]);
    for (const raw of [
      {},
      { aiWakeAssociations: [{ ...association, tenantId: 'other' }] },
      { aiWakeAssociations: [{ ...association, enabled: false }] },
      { aiWakeAssociations: [{ ...association, connectorAgentId: '+' }] },
      { aiWakeAssociations: [association, association] },
      { aiWakeAssociations: Array(10001).fill(association) },
      { aiWakeAssociations: [], hasMore: true },
    ])
      expect(() => readAiWakeRuntimeAssociations('v41_acl_a', raw)).toThrow();
  });
  it('uses current identity read port only when enabled, propagating owner failure without stale fallback', async () => {
    const original = { ...process.env };
    try {
      process.env.FORENSICS_AI_INBOX_ENABLED = '1';
      process.env.TOPOLOGY_SYNC_MQTT_ENABLED = '0';
      process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'v41_acl_test';
      delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
      const source = Object.create(
        RuntimeConfigDeviceIdentitySource.prototype,
      ) as RuntimeConfigDeviceIdentitySource;
      const send = jest
        .fn()
        .mockReturnValueOnce(of({ data: [] }))
        .mockReturnValueOnce(of({ data: { aiWakeAssociations: [association] } }));
      (source as any).client = { send };
      expect((await source.loadTenantSnapshot('v41_acl_a')).aiWakeAssociations).toEqual([
        association,
      ]);
      expect(send).toHaveBeenLastCalledWith(
        { cmd: DEVICE_IDENTITY_COMMANDS.aiAssociationsRuntimeSnapshot },
        { tenantId: 'v41_acl_a', internalToken: 'v41_acl_test' },
      );
      send
        .mockReturnValueOnce(of({ data: [] }))
        .mockReturnValueOnce(throwError(() => new Error('owner unavailable')));
      await expect(source.loadTenantSnapshot('v41_acl_a')).rejects.toThrow('owner unavailable');
      process.env.FORENSICS_AI_INBOX_ENABLED = '0';
      send.mockClear().mockReturnValueOnce(of({ data: [] }));
      expect((await source.loadTenantSnapshot('v41_acl_a')).aiWakeAssociations).toEqual([]);
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      process.env = { ...original };
    }
  });
  it('projects dual-purpose clients with distinct family epochs and fails closed on a wrong-family owner reply', async () => {
    const original = { ...process.env };
    try {
      process.env.FORENSICS_AI_INBOX_ENABLED = '1';
      process.env.TOPOLOGY_SYNC_MQTT_ENABLED = '1';
      process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'test-token';
      delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
      const topology = { ...association, family: 'topology', associationVersion: 17 };
      const source = Object.create(RuntimeConfigDeviceIdentitySource.prototype) as RuntimeConfigDeviceIdentitySource;
      const send = jest.fn().mockReturnValueOnce(of({ data: [] }))
        .mockReturnValueOnce(of({ data: { aiWakeAssociations: [association] } }))
        .mockReturnValueOnce(of({ data: { aiWakeAssociations: [topology] } }));
      (source as any).client = { send };
      expect((await source.loadTenantSnapshot('v41_acl_a')).aiWakeAssociations).toEqual([association, topology]);
      expect(send).toHaveBeenLastCalledWith({ cmd: DEVICE_IDENTITY_COMMANDS.aiAssociationsRuntimeSnapshot },
        { tenantId: 'v41_acl_a', internalToken: 'test-token', family: 'topology' });
      send.mockReturnValueOnce(of({ data: { aiWakeAssociations: [association] } }));
      await expect(source.loadAiWakeAssociations('v41_acl_a', 'topology')).rejects.toThrow('family_mismatch');
    } finally { process.env = { ...original }; }
  });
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
