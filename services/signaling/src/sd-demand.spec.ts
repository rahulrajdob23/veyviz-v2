import assert from 'node:assert/strict';
import test from 'node:test';
import { SdDemandAggregator } from './sd-demand.ts';
import type { ViewerSessionRecord, ViewerSessionSelector } from './viewer-session-types.ts';

type Session = Pick<ViewerSessionRecord, 'tenantId' | 'agentId' | 'cameraId'> &
  Partial<ViewerSessionRecord>;

function harness({
  sessions = [] as Session[],
  leases = {} as Record<string, string[]>,
  fallback = {} as Record<string, number>,
  pageSize = 500,
  maxPages = 200,
  failViewers = false,
  failLeases = false,
  failFallback = false,
} = {}) {
  const state = {
    sessions,
    leases,
    fallback,
    scardKeys: [] as string[],
    listedTenants: [] as string[],
    pages: 0,
  };
  const sessionStore = {
    async listPage(selector: ViewerSessionSelector, cursor: string | undefined, limit: number) {
      if (failViewers) throw new Error('redis down');
      state.pages += 1;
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
    async listCameraLeaseIds(
      kind: 'hd' | 'sd_h264',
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
  };
  const aggregator = new SdDemandAggregator(sessionStore, leaseStore, redis, {
    viewerSessionPageSize: pageSize,
    viewerSessionMaxPages: maxPages,
    now: () => 1_000,
  });
  return { state, aggregator };
}

const CAM = { tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-01' };

test('a camera nobody is watching reports zero from every signal', async () => {
  const { aggregator } = harness();
  const result = await aggregator.read([CAM]);
  assert.deepEqual(result.entries, [
    { ...CAM, viewers: 0, sdH264Leases: 0, fallbackClients: 0, demand: 0 },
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
    },
    { fallbackDemandKeyPrefix: 'other' },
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

test('a malformed entry is refused rather than counted as zero', async () => {
  const { aggregator } = harness();
  await assert.rejects(aggregator.read('nope'), /entries must be an array/);
  await assert.rejects(aggregator.read([{ tenantId: 'kgf-studio', agentId: '' }]), /agentId/);
  await assert.rejects(aggregator.read([{ ...CAM, cameraId: '   ' }]), /cameraId/);
});
