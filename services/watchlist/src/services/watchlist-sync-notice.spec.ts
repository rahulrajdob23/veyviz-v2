import { of } from 'rxjs';
import { AiWakeNoticeSchema } from '@veyviz/contracts';
import { WatchlistStore } from './watchlist.store';
import * as notices from './watchlist-sync-notice';

const association = {
  tenantId: 'tenant-a', connectorAgentId: 'agent-a', connectorDeviceId: 'device-a',
  serviceClientId: 'client-a', associationVersion: 2, enabled: true as const, family: 'watchlist' as const,
};
describe('Watchlist durable MQTT notices', () => {
  const original = { ...process.env };
  beforeEach(() => {
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'on_premise';
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'identity-test-token';
    process.env.MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN = 'bridge-test-token';
    for (const key of ['DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE', 'MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE', 'MQTT_BRIDGE_INTERNAL_BASE', 'MQTT_BRIDGE_API_BASE']) delete process.env[key];
  });
  afterEach(() => { process.env = { ...original }; jest.restoreAllMocks(); });

  it('publishes only a strict Watchlist hint and requires an exact acknowledgement', async () => {
    const fetcher = jest.fn(async (_url, input) => {
      const body = JSON.parse(input.body);
      expect(AiWakeNoticeSchema.parse(body.notice)).toMatchObject({ family: 'watchlist', kind: 'ai.sync.changed', associationVersion: 2 });
      expect(body.topic).toBe('tenants/tenant-a/agents/agent-a/ai-notices/client-a');
      expect(Object.keys(body.notice).sort()).toEqual(['schemaVersion', 'kind', 'family', 'noticeId', 'tenantId', 'connectorAgentId', 'serviceClientId', 'associationVersion', 'createdAt', 'expiresAt'].sort());
      expect(input.headers['x-internal-token']).toBe('bridge-test-token');
      expect(input.redirect).toBe('error');
      return { ok: true, json: async () => ({ accepted: true, noticeId: body.notice.noticeId }) };
    });
    await notices.publishWatchlistSyncNotice('tenant-a', association, fetcher as never);
    await expect(notices.publishWatchlistSyncNotice('tenant-a', association, jest.fn(async () => ({ ok: true, json: async () => ({ accepted: true, noticeId: 'old' }) })) as never)).rejects.toThrow('acknowledgement mismatch');
  });

  it.each([{ ...association, tenantId: 'other' }, { ...association, enabled: false }, { ...association, connectorAgentId: '+' }])('refuses an invalid association without publishing', async (row) => {
    const fetcher = jest.fn();
    await expect(notices.publishWatchlistSyncNotice('tenant-a', row, fetcher)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('requests the authenticated Watchlist owner snapshot and rejects cross-tenant or disabled rows', async () => {
    const client = { send: jest.fn().mockReturnValue(of({ data: { aiWakeAssociations: [association] } })) };
    await expect(notices.loadWatchlistSyncAssociations('tenant-a', client as never)).resolves.toEqual([association]);
    expect(client.send).toHaveBeenCalledWith({ cmd: 'device_identity.ai-associations.runtime_snapshot' }, { tenantId: 'tenant-a', family: 'watchlist', internalToken: 'identity-test-token' });
    for (const row of [{ ...association, tenantId: 'other' }, { ...association, enabled: false }]) {
      client.send.mockReturnValue(of({ data: { aiWakeAssociations: [row] } }));
      await expect(notices.loadWatchlistSyncAssociations('tenant-a', client as never)).rejects.toThrow();
    }
  });

  it('retries pending committed wakes with fresh associations and preserves a concurrent newer commit', async () => {
    let pending: string | undefined = '10-0';
    const redis = {
      hscan: jest.fn(async () => ['0', pending ? ['tenant-a', pending] : []]),
      eval: jest.fn(async (script: string, _count: number, _key: string, _tenant: string, cursor: string) => {
        expect(script).toContain("redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2]");
        if (pending === cursor) { pending = undefined; return 1; } return 0;
      }),
    };
    const store = new WatchlistStore();
    Object.assign(store, { redis, ready: true, syncNoticeClient: {} });
    const load = jest.spyOn(notices, 'loadWatchlistSyncAssociations').mockResolvedValue([association]);
    const publish = jest.spyOn(notices, 'publishWatchlistSyncNotice').mockRejectedValueOnce(new Error('bridge unavailable'));
    await store.drainSyncNotices();
    expect(pending).toBe('10-0'); expect(redis.eval).not.toHaveBeenCalled();
    load.mockResolvedValue([{ ...association, associationVersion: 3 }]);
    publish.mockImplementationOnce(async () => { pending = '11-0'; });
    await store.drainSyncNotices();
    expect(publish).toHaveBeenLastCalledWith('tenant-a', { ...association, associationVersion: 3 });
    expect(pending).toBe('11-0');
    publish.mockResolvedValue(undefined);
    await store.drainSyncNotices();
    expect(pending).toBeUndefined();
    expect(load).toHaveBeenCalledTimes(3);
    expect(await store.drainSyncNotices()).toBe(false);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('retains wakes while the tenant has no active owner association', async () => {
    const redis = { hscan: jest.fn().mockResolvedValue(['0', ['tenant-a', '10-0']]), eval: jest.fn() };
    const store = new WatchlistStore(); Object.assign(store, { redis, ready: true, syncNoticeClient: {} });
    jest.spyOn(notices, 'loadWatchlistSyncAssociations').mockResolvedValue([]);
    const publish = jest.spyOn(notices, 'publishWatchlistSyncNotice');
    await store.drainSyncNotices();
    expect(publish).not.toHaveBeenCalled(); expect(redis.eval).not.toHaveBeenCalled();
  });

  it('cloud fallback never drains MQTT markers', async () => {
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'cloud';
    const store = new WatchlistStore(); const redis = { hscan: jest.fn() };
    Object.assign(store, { redis, ready: true });
    expect(await store.drainSyncNotices()).toBe(false); expect(redis.hscan).not.toHaveBeenCalled();
  });
});
