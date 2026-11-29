import { of } from 'rxjs';
import { AI_CLIENT_MQTT_TARGETS, AiClientWakeSchema, AiWakeNoticeSchema } from '@veyviz/contracts';
import { WatchlistStore } from './watchlist.store';
import * as notices from './watchlist-sync-notice';

const association = {
  tenantId: 'tenant-a', connectorAgentId: 'agent-a', connectorDeviceId: 'device-a',
  serviceClientId: 'client-a', associationVersion: 2, enabled: true as const, family: 'watchlist' as const,
};
const directRoute = {
  tenantId: 'tenant-a', serviceClientId: 'direct-client-a', family: 'watchlist' as const,
  scopeRef: 'directory', routeVersion: 4,
};
describe('Watchlist durable MQTT notices', () => {
  const original = { ...process.env };
  beforeEach(() => {
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'on_premise';
    delete process.env.AI_CLIENT_MQTT_ENABLED;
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

  it('resolves only the authorized tenant Watchlist directory and sends a notice containing no records', async () => {
    const client = { send: jest.fn().mockReturnValue(of({ data: [directRoute] })) };
    await expect(notices.loadDirectAiWatchlistTargets('tenant-a', client as never)).resolves.toEqual([directRoute]);
    expect(client.send).toHaveBeenCalledWith({ cmd: AI_CLIENT_MQTT_TARGETS }, {
      tenantId: 'tenant-a', family: 'watchlist', scopeRef: 'directory', internalToken: 'identity-test-token',
    });

    const fetcher = jest.fn(async (url: string, input: RequestInit) => {
      expect(url).toBe('http://mqtt-bridge:4000/bridge/ai-client-notices');
      expect(new Headers(input.headers).get('x-internal-token')).toBe('bridge-test-token');
      const raw = JSON.parse(String(input.body));
      const notice = AiClientWakeSchema.parse(raw);
      expect(notice).toMatchObject(directRoute);
      expect(Object.keys(raw).sort()).toEqual([
        'schemaVersion', 'noticeId', 'createdAt', 'expiresAt', 'tenantId', 'serviceClientId', 'family', 'scopeRef', 'routeVersion',
      ].sort());
      return { ok: true, json: async () => ({ accepted: true, noticeId: notice.noticeId }) };
    });
    await notices.publishDirectAiWatchlistNotice('tenant-a', directRoute, fetcher as never);
    const staleAck = jest.fn(async () => ({ ok: true, json: async () => ({ accepted: true, noticeId: 'old-notice' }) }));
    await expect(notices.publishDirectAiWatchlistNotice('tenant-a', directRoute, staleAck as never)).rejects.toThrow('acknowledgement mismatch');

    fetcher.mockClear();
    for (const row of [
      { ...directRoute, tenantId: 'other' },
      { ...directRoute, family: 'topology' },
      { ...directRoute, scopeRef: 'other-scope' },
      { ...directRoute, records: [{ id: 'synthetic-record' }] },
    ]) {
      client.send.mockReturnValue(of({ data: [row] }));
      await expect(notices.loadDirectAiWatchlistTargets('tenant-a', client as never)).rejects.toThrow();
      await expect(notices.publishDirectAiWatchlistNotice('tenant-a', row, fetcher as never)).rejects.toThrow();
    }
    expect(fetcher).not.toHaveBeenCalled();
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

  it('drains cloud Watchlist using only direct MQTT targets and retries with the current route', async () => {
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'cloud';
    process.env.AI_CLIENT_MQTT_ENABLED = 'true';
    const redis = { hscan: jest.fn(async () => ['0', ['tenant-a', '10-0']]), eval: jest.fn() };
    const store = new WatchlistStore();
    Object.assign(store, { redis, ready: true, syncNoticeClient: {} });
    const legacy = jest.spyOn(notices, 'loadWatchlistSyncAssociations');
    const load = jest.spyOn(notices, 'loadDirectAiWatchlistTargets').mockResolvedValue([directRoute]);
    const publish = jest.spyOn(notices, 'publishDirectAiWatchlistNotice').mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(undefined);
    await store.drainSyncNotices();
    expect(legacy).not.toHaveBeenCalled();
    expect(redis.eval).not.toHaveBeenCalled();

    const updated = { ...directRoute, routeVersion: 5 };
    load.mockResolvedValue([updated]);
    await store.drainSyncNotices();
    expect(redis.hscan).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenLastCalledWith('tenant-a', updated);
    expect(redis.eval).toHaveBeenCalledWith(expect.any(String), 1, 'watchlist:sync:notice:pending', 'tenant-a', '10-0');
  });

  it('continues legacy publication when direct delivery fails and retains the shared pending marker', async () => {
    process.env.AI_CLIENT_MQTT_ENABLED = 'true';
    const redis = { hscan: jest.fn(async () => ['0', ['tenant-a', '10-0']]), eval: jest.fn() };
    const store = new WatchlistStore();
    Object.assign(store, { redis, ready: true, syncNoticeClient: {} });
    jest.spyOn(notices, 'loadWatchlistSyncAssociations').mockResolvedValue([association]);
    jest.spyOn(notices, 'loadDirectAiWatchlistTargets').mockResolvedValue([directRoute]);
    const legacy = jest.spyOn(notices, 'publishWatchlistSyncNotice').mockResolvedValue(undefined);
    const direct = jest.spyOn(notices, 'publishDirectAiWatchlistNotice').mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(undefined);
    await store.drainSyncNotices();
    expect(legacy).toHaveBeenCalledWith('tenant-a', association);
    expect(direct).toHaveBeenCalledWith('tenant-a', directRoute);
    expect(redis.eval).not.toHaveBeenCalled();

    await store.drainSyncNotices();
    expect(redis.hscan).toHaveBeenCalledTimes(2);
    expect(direct).toHaveBeenCalledTimes(2);
    expect(redis.eval).toHaveBeenCalledTimes(1);
  });

  it('continues through an oversized Redis scan page when earlier tenants have no recipients', async () => {
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'cloud';
    process.env.AI_CLIENT_MQTT_ENABLED = 'true';
    const rows = Array.from({ length: 20 }, (_, index) => [`unconfigured-${index}`, '1-0']).flat();
    const redis = { hscan: jest.fn().mockResolvedValue(['0', [...rows, 'tenant-a', '10-0']]), eval: jest.fn() };
    const store = new WatchlistStore();
    Object.assign(store, { redis, ready: true, syncNoticeClient: {} });
    jest.spyOn(notices, 'loadDirectAiWatchlistTargets').mockImplementation(async (tenantId) =>
      tenantId === 'tenant-a' ? [directRoute] : []);
    const publish = jest.spyOn(notices, 'publishDirectAiWatchlistNotice').mockResolvedValue(undefined);
    await store.drainSyncNotices();
    expect(publish).not.toHaveBeenCalled();
    await store.drainSyncNotices();
    expect(publish).toHaveBeenCalledWith('tenant-a', directRoute);
    expect(redis.hscan).toHaveBeenCalledTimes(1);
    expect(redis.eval).toHaveBeenCalledTimes(1);
  });
});
