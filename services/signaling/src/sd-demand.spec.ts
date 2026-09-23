import assert from 'node:assert/strict';
import test from 'node:test';
import { SdDemandAggregator } from './sd-demand.ts';
import type { ViewerSessionRecord, ViewerSessionSelector } from './viewer-session-types.ts';

type Session = Pick<ViewerSessionRecord, 'tenantId' | 'agentId' | 'cameraId'> &
  Partial<ViewerSessionRecord>;

const NOW = 1_000_000;
const STORE_EPOCH_KEY = 'live:sd-demand:store-epoch:v1';

function harness({
  sessions = [] as Session[],
  leases = {} as Record<string, string[]>,
  fallback = {} as Record<string, number>,
  pageSize = 500,
  maxPages = 200,
  failViewers = false,
  failLeases = false,
  failFallback = false,
  // A store that has stood since well before the settle window. Absent means an
  // instance that was just wiped or has never been used.
  cloudViewer = false,
  storeEpoch = '1000' as string | null,
} = {}) {
  const keys = new Map<string, string>(storeEpoch === null ? [] : [[STORE_EPOCH_KEY, storeEpoch]]);
  const state = {
    sessions,
    leases,
    fallback,
    keys,
    scardKeys: [] as string[],
    listedTenants: [] as string[],
    strictPages: [] as boolean[],
    pages: 0,
  };
  const sessionStore = {
    async listPage(
      selector: ViewerSessionSelector,
      cursor: string | undefined,
      limit: number,
      options: { strict?: boolean } = {},
    ) {
      if (failViewers) throw new Error('redis down');
      state.pages += 1;
      state.strictPages.push(options.strict === true);
      if (selector.kind !== 'tenant') throw new Error('unexpected selector');
      if (!cursor) state.listedTenants.push(selector.tenantId);
      const rows = state.sessions.filter((row) => row.tenantId === selector.tenantId);
      const offset = Number(cursor ?? '0');
      const slice = rows.slice(offset, offset + Math.min(limit, pageSize));
      const next = offset + slice.length;
      return {
        records: slice as ViewerSessionRecord[],
        ...(next < rows.length ? { cursor: String(next) } : {}),
      };
    },
  };
  const leaseStore = {
    async getLease() {
      return cloudViewer ? ({ cloudActive: true, expiresAt: NOW + 30_000 } as never) : null;
    },
    async listCameraLeaseIds(
      kind: 'hd' | 'sd_h264' | 'sd_viewer',
      tenantId: string,
      agentId: string,
      cameraId: string,
    ) {
      if (failLeases) throw new Error('redis down');
      return state.leases[`${kind}|${tenantId}|${agentId}|${cameraId}`] ?? [];
    },
  };
  const redis = {
    async scard(key: string) {
      if (failFallback) throw new Error('redis down');
      state.scardKeys.push(key);
      return state.fallback[key] ?? 0;
    },
    async get(key: string) {
      return keys.get(key) ?? null;
    },
    async set(key: string, value: string, _mode: 'NX') {
      if (keys.has(key)) return null;
      keys.set(key, value);
      return 'OK';
    },
  };
  const aggregator = new SdDemandAggregator(sessionStore, leaseStore, redis, {
    viewerSessionPageSize: pageSize,
    viewerSessionMaxPages: maxPages,
    now: () => NOW,
  });
  return { state, aggregator };
}

const CAM = { tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-01' };

test('a camera nobody is watching reports zero from every signal', async () => {
  const { aggregator } = harness();
  const result = await aggregator.read([CAM]);
  assert.deepEqual(result.entries, [
    {
      ...CAM,
      viewers: 0,
      machineViewers: 0,
      sdH264Leases: 0,
      sdViewerLeases: 0,
      fallbackClients: 0,
      demand: 0,
      cloudDemand: 0,
    },
  ]);
});

test('each of the three signals alone is enough to report demand', async () => {
  const viewerOnly = harness({ sessions: [{ ...CAM }] });
  const leaseOnly = harness({ leases: { 'sd_h264|kgf-studio|agent-1|cam-01': ['lease-a'] } });
  const wsSdOnly = harness({
    fallback: { 'mqtt-bridge:sd-fallback-demand:group:kgf-studio:agent-1:cam-01': 2 },
  });

  assert.equal((await viewerOnly.aggregator.read([CAM])).entries[0].demand, 1);
  assert.equal((await leaseOnly.aggregator.read([CAM])).entries[0].demand, 1);
  assert.equal((await wsSdOnly.aggregator.read([CAM])).entries[0].demand, 2);
});

test('the /ws/sd JPEG viewer signal is read from the key mqtt-bridge writes', async () => {
  // The one signal that is not signaling's own. If this key shape drifts from
  // RedisFallbackDemandStore, every SD preview viewer becomes invisible and
  // their camera goes dark under them.
  const { aggregator, state } = harness();
  await aggregator.read([{ tenantId: 'kgf/studio', agentId: 'agent 1', cameraId: 'cam:01' }]);
  assert.deepEqual(state.scardKeys, [
    'mqtt-bridge:sd-fallback-demand:group:kgf%2Fstudio:agent%201:cam%3A01',
  ]);
});

test('a customised mqtt-bridge key prefix is honoured', async () => {
  const { aggregator } = harness();
  const custom = new SdDemandAggregator(
    { listPage: async () => ({ records: [] }) },
    { listCameraLeaseIds: async () => [] },
    {
      scard: async (key: string) => (key === 'other:group:kgf-studio:agent-1:cam-01' ? 4 : 0),
      get: async () => '1000',
      set: async () => null,
    },
    { fallbackDemandKeyPrefix: 'other', now: () => NOW },
  );
  assert.equal((await aggregator.read([CAM])).entries[0].fallbackClients, 0);
  assert.equal((await custom.read([CAM])).entries[0].fallbackClients, 4);
});

test('REFERENCE COUNT: one viewer leaving still reports demand while another watches', async () => {
  // The rule that makes this safe. Two people watching the same camera through
  // two different signals; either one leaving must leave the count above zero.
  const both = harness({
    sessions: [{ ...CAM }],
    fallback: { 'mqtt-bridge:sd-fallback-demand:group:kgf-studio:agent-1:cam-01': 1 },
  });
  assert.equal((await both.aggregator.read([CAM])).entries[0].demand, 2);

  both.state.sessions = [];
  assert.equal(
    (await both.aggregator.read([CAM])).entries[0].demand,
    1,
    'the mobile viewer left; the web SD preview viewer must keep the stream up',
  );

  both.state.fallback = {};
  assert.equal((await both.aggregator.read([CAM])).entries[0].demand, 0, 'now nobody is watching');
});

test('REFERENCE COUNT: viewers of one camera never hold up another camera', async () => {
  const { aggregator } = harness({ sessions: [{ ...CAM }, { ...CAM }] });
  const result = await aggregator.read([CAM, { ...CAM, cameraId: 'cam-02' }]);
  assert.equal(result.entries[0].viewers, 2);
  assert.equal(result.entries[1].viewers, 0);
});

test('a viewer on any variant counts, not only the SD one', async () => {
  const { aggregator } = harness({ sessions: [{ ...CAM, variant: 'hd' }] });
  assert.equal((await aggregator.read([CAM])).entries[0].viewers, 1);
});

test('one tenant never sees another tenant viewers', async () => {
  const { aggregator, state } = harness({
    sessions: [{ ...CAM }, { ...CAM, tenantId: 'sparemate' }],
  });
  const result = await aggregator.read([CAM]);
  assert.equal(result.entries[0].viewers, 1);
  assert.deepEqual(state.listedTenants, ['kgf-studio']);
});

test('viewer sessions are scanned to exhaustion across pages', async () => {
  const { aggregator, state } = harness({
    sessions: Array.from({ length: 7 }, () => ({ ...CAM })),
    pageSize: 2,
  });
  assert.equal((await aggregator.read([CAM])).entries[0].viewers, 7);
  assert.equal(state.pages, 4);
});

test('FAIL SAFE: a scan that runs out of pages throws instead of reporting what it saw', async () => {
  const { aggregator } = harness({
    sessions: Array.from({ length: 20 }, () => ({ ...CAM })),
    pageSize: 2,
    maxPages: 3,
  });
  await assert.rejects(aggregator.read([CAM]), /viewer session scan did not complete/);
});

test('FAIL SAFE: any signal failing rejects the whole read, never a partial count', async () => {
  for (const failure of ['failViewers', 'failLeases', 'failFallback'] as const) {
    const { aggregator } = harness({ [failure]: true });
    await assert.rejects(aggregator.read([CAM]), /redis down/, failure);
  }
});

test('FAIL SAFE: a wiped store cannot answer zero, and re-arms its own settle window', async () => {
  // The fleet-killer. Flush the Redis and every signal still SUCCEEDS with an
  // empty result, so without this the very next poll reports "nobody is
  // watching anywhere" and one hold-down later every camera in every tenant is
  // dark with every health signal green.
  const wiped = harness({ sessions: [{ ...CAM }], storeEpoch: null });
  await assert.rejects(wiped.aggregator.read([CAM]), /not been used|only just established/);
  assert.equal(
    wiped.state.keys.get(STORE_EPOCH_KEY),
    String(NOW),
    'the reader plants the epoch it will later require',
  );

  // Still inside the settle window: refused again, not counted.
  const settling = harness({ storeEpoch: String(NOW - 599_999) });
  await assert.rejects(settling.aggregator.read([CAM]), /sd demand store has not stood/);

  // One millisecond past it, the same empty store is finally allowed to say zero.
  const settled = harness({ storeEpoch: String(NOW - 600_000) });
  assert.equal((await settled.aggregator.read([CAM])).entries[0].demand, 0);
});

test('FAIL SAFE: an epoch that cannot be read is a store we do not vouch for', async () => {
  // Number(null) and Number('') are both 0, which would otherwise read as an
  // epoch established at the beginning of time and therefore settled forever.
  for (const epoch of ['', '   ', 'not-a-number', '0', '-1', String(NOW + 1)]) {
    const { aggregator } = harness({ storeEpoch: epoch });
    await assert.rejects(aggregator.read([CAM]), /sd_demand_store_not_settled|has not stood/);
  }
});

test('the viewer page is read in strict mode, so an unreadable row is not a missing viewer', async () => {
  const { aggregator, state } = harness({ sessions: [{ ...CAM }] });
  await aggregator.read([CAM]);
  assert.deepEqual(state.strictPages, [true]);
});

test('a machine reader is reported but does not hold SD up on its own', async () => {
  // The AI service client on hd_ai is always-on by design; letting it count as
  // demand would mean SD never stops on any camera an AI vendor is attached to,
  // which is the whole saving. The transcoder is the other machine reader and
  // it cannot hold a read ticket without a live sd_h264/hd lease, so the human
  // behind it is still counted through signal 2.
  const { aggregator } = harness({
    sessions: [
      { ...CAM, clientSurface: 'machine' },
      { ...CAM, clientSurface: 'machine' },
    ],
  });
  const entry = (await aggregator.read([CAM])).entries[0];
  assert.equal(entry.machineViewers, 2, 'the exclusion is visible, not silent');
  assert.equal(entry.viewers, 0);
  assert.equal(entry.demand, 0);

  const withHuman = harness({
    sessions: [
      { ...CAM, clientSurface: 'machine' },
      { ...CAM, clientSurface: 'web' },
    ],
  });
  const shared = (await withHuman.aggregator.read([CAM])).entries[0];
  assert.equal(shared.viewers, 1);
  assert.equal(shared.demand, 1, 'a person watching still holds the stream up');
});

test('a machine reader serving a human is still counted through its lease', async () => {
  const { aggregator } = harness({
    sessions: [{ ...CAM, clientSurface: 'machine' }],
    leases: { 'sd_h264|kgf-studio|agent-1|cam-01': ['lease-a'] },
  });
  const entry = (await aggregator.read([CAM])).entries[0];
  assert.equal(entry.viewers, 0);
  assert.equal(entry.demand, 1, 'the transcoder cannot read without this lease being live');
});

test('a malformed entry is refused rather than counted as zero', async () => {
  const { aggregator } = harness();
  await assert.rejects(aggregator.read('nope'), /entries must be an array/);
  await assert.rejects(aggregator.read([{ tenantId: 'kgf-studio', agentId: '' }]), /agentId/);
  await assert.rejects(aggregator.read([{ ...CAM, cameraId: '   ' }]), /cameraId/);
});

test('pre-media viewer lease wakes SD without a transcoder lease', async () => {
  const { aggregator } = harness({
    leases: { 'sd_viewer|kgf-studio|agent-1|cam-01': ['viewer-1'] },
  });
  const { entries } = await aggregator.read([CAM]);
  assert.equal(entries[0].demand, 1);
  assert.equal(entries[0].sdViewerLeases, 1);
  assert.equal(entries[0].sdH264Leases, 0);
});

test('only a lease explicitly preparing cloud media requests cloud publication', async () => {
  const leases = { 'sd_viewer|kgf-studio|agent-1|cam-01': ['viewer-1'] };
  const local = await harness({ leases }).aggregator.read([CAM]);
  assert.equal(local.entries[0].demand, 1);
  assert.equal(local.entries[0].cloudDemand, 0);
  const cloud = await harness({ leases, cloudViewer: true }).aggregator.read([CAM]);
  assert.equal(cloud.entries[0].cloudDemand, 1);
});
