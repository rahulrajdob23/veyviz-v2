import { publishTopologySyncNotice } from './topology-sync-notice';

const association = {
  family: 'topology',
  tenantId: 'tenant-a',
  connectorAgentId: 'agent-a',
  connectorDeviceId: 'device-a',
  serviceClientId: 'client-a',
  associationVersion: 2,
  enabled: true,
};
describe('topology MQTT notice', () => {
  const original = { ...process.env };
  beforeEach(() => {
    process.env.MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN = 'test-token';
    delete process.env.MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE;
    delete process.env.MQTT_BRIDGE_INTERNAL_BASE;
    delete process.env.MQTT_BRIDGE_API_BASE;
  });
  afterEach(() => {
    process.env = { ...original };
  });
  it('publishes only a routed hint and checks the broker acknowledgement', async () => {
    const fetcher = jest.fn(async (_url, input) => {
      const payload = JSON.parse(input.body);
      expect(payload.topic).toBe('tenants/tenant-a/agents/agent-a/ai-notices/client-a');
      expect(payload.notice).toMatchObject({
        kind: 'ai.sync.changed',
        family: 'topology',
        associationVersion: 2,
      });
      expect(Object.keys(payload.notice)).not.toEqual(
        expect.arrayContaining(['url', 'calibration', 'credentials']),
      );
      expect(input.redirect).toBe('error');
      return {
        ok: true,
        json: async () => ({ accepted: true, noticeId: payload.notice.noticeId }),
      };
    });
    await expect(
      publishTopologySyncNotice('tenant-a', association, fetcher as never),
    ).resolves.toBeUndefined();
    const badAck = jest.fn(async () => ({
      ok: true,
      json: async () => ({ accepted: true, noticeId: 'older-notice' }),
    }));
    await expect(
      publishTopologySyncNotice('tenant-a', association, badAck as never),
    ).rejects.toThrow('acknowledgement mismatch');
  });
  it.each([
    { ...association, family: undefined },
    { ...association, tenantId: 'other' },
    { ...association, connectorAgentId: '+' },
    { ...association, enabled: false },
  ])('refuses invalid owner association before publishing', async (invalid) => {
    const fetcher = jest.fn();
    await expect(publishTopologySyncNotice('tenant-a', invalid, fetcher)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
