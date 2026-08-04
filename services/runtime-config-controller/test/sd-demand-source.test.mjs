import assert from 'node:assert/strict';
import test from 'node:test';
import { SignalingSdDemandSource, loadSdDemandConfig } from '../dist/index.js';

const CAMERAS = [
  {
    tenantId: 'kgf-studio',
    cameraRecordId: 'agent-1-cam-01',
    cameraId: 'cam-01',
    agentId: 'agent-1',
  },
  {
    tenantId: 'kgf-studio',
    cameraRecordId: 'agent-1-cam-02',
    cameraId: 'cam-02',
    agentId: 'agent-1',
  },
];

function source({ respond, internalToken = 'internal-token' } = {}) {
  const calls = [];
  const instance = new SignalingSdDemandSource({
    internalToken,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return respond(url, init);
    },
  });
  return { instance, calls };
}

function json(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

test('demand comes back keyed by this service own camera record id', async () => {
  const { instance, calls } = source({
    respond: () =>
      json(200, {
        data: {
          entries: [
            { tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-01', demand: 3 },
            { tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-02', demand: 0 },
          ],
        },
      }),
  });

  const demand = await instance.readActiveDemand(CAMERAS);

  assert.deepEqual(
    [...demand.entries()],
    [
      ['kgf-studio:agent-1-cam-01', 3],
      ['kgf-studio:agent-1-cam-02', 0],
    ],
  );
  assert.equal(calls[0].url, 'http://signaling:5000/internal/live-control/sd/demand');
  assert.equal(calls[0].init.headers['x-internal-token'], 'internal-token');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    entries: [
      { tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-01' },
      { tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-02' },
    ],
  });
});

test('an empty camera list asks signaling nothing', async () => {
  const { instance, calls } = source({
    respond: () => {
      throw new Error('must not be called');
    },
  });
  assert.equal((await instance.readActiveDemand([])).size, 0);
  assert.deepEqual(calls, []);
});

test('FAIL SAFE: a camera missing from the answer throws instead of reading as zero', async () => {
  const { instance } = source({
    respond: () =>
      json(200, {
        data: {
          entries: [{ tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-01', demand: 1 }],
        },
      }),
  });
  await assert.rejects(instance.readActiveDemand(CAMERAS), /sd_demand_read_incomplete/);
});

test('FAIL SAFE: a non-200 throws rather than returning an empty map', async () => {
  const { instance } = source({ respond: () => json(503, {}) });
  await assert.rejects(instance.readActiveDemand(CAMERAS), /sd_demand_read_rejected_503/);
});

test('FAIL SAFE: a transport failure propagates', async () => {
  const { instance } = source({
    respond: () => {
      throw new Error('fetch failed');
    },
  });
  await assert.rejects(instance.readActiveDemand(CAMERAS), /fetch failed/);
});

test('FAIL SAFE: a malformed body throws rather than being read as no viewers', async () => {
  for (const body of [
    {},
    { data: {} },
    { data: { entries: 'nope' } },
    { data: { entries: [{ tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-01' }] } },
    {
      data: {
        entries: [{ tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-01', demand: -1 }],
      },
    },
  ]) {
    const { instance } = source({ respond: () => json(200, body) });
    await assert.rejects(instance.readActiveDemand([CAMERAS[0]]), /sd_demand_read_/);
  }
});

test('FAIL SAFE: a demand that is not a real count is refused, never coerced to zero', async () => {
  // `Number()` was the hole: null, false, '' and [] all become 0, so a schema
  // change or a corrupted row arrived as a confident "nobody is watching" and
  // stopped a camera somebody was watching.
  for (const demand of [null, false, true, '', '0', '3', [], {}, 1.5, Number.NaN, Infinity, -0.5]) {
    const { instance } = source({
      respond: () =>
        json(200, {
          data: {
            entries: [{ tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-01', demand }],
          },
        }),
    });
    await assert.rejects(
      instance.readActiveDemand([CAMERAS[0]]),
      /sd_demand_read_malformed/,
      `demand ${JSON.stringify(demand)} must not read as a count`,
    );
  }
});

test('FAIL SAFE: identity fields are compared, not coerced', async () => {
  for (const identity of [
    { agentId: 'agent-1', cameraId: 'cam-01' },
    { tenantId: 'kgf-studio', cameraId: 'cam-01' },
    { tenantId: 'kgf-studio', agentId: 'agent-1' },
    { tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 1 },
    { tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: '' },
  ]) {
    const { instance } = source({
      respond: () => json(200, { data: { entries: [{ ...identity, demand: 0 }] } }),
    });
    await assert.rejects(instance.readActiveDemand([CAMERAS[0]]), /sd_demand_read_/);
  }
});

test('FAIL SAFE: an answer about a camera we did not ask about voids the whole tick', async () => {
  const { instance } = source({
    respond: () =>
      json(200, {
        data: {
          entries: [
            { tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-01', demand: 0 },
            { tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-99', demand: 0 },
          ],
        },
      }),
  });
  await assert.rejects(instance.readActiveDemand([CAMERAS[0]]), /sd_demand_read_unexpected_camera/);
});

test('FAIL SAFE: two answers for one camera void the whole tick', async () => {
  // Exactly one answer per camera asked about. Two disagreeing rows and a
  // last-one-wins read is how a watched camera reads as zero.
  const { instance } = source({
    respond: () =>
      json(200, {
        data: {
          entries: [
            { tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-01', demand: 4 },
            { tenantId: 'kgf-studio', agentId: 'agent-1', cameraId: 'cam-01', demand: 0 },
          ],
        },
      }),
  });
  await assert.rejects(instance.readActiveDemand([CAMERAS[0]]), /sd_demand_read_duplicate_camera/);
});

test('ids that differ only by where a separator falls are never confused', async () => {
  // A join on a printable separator would let ('a:b','c') and ('a','b:c') land
  // on one key, so one camera would answer for another.
  const cameras = [
    { tenantId: 't', cameraRecordId: 'r1', cameraId: 'c', agentId: 'a:b' },
    { tenantId: 't', cameraRecordId: 'r2', cameraId: 'b:c', agentId: 'a' },
  ];
  const { instance } = source({
    respond: () =>
      json(200, {
        data: {
          entries: [
            { tenantId: 't', agentId: 'a:b', cameraId: 'c', demand: 7 },
            { tenantId: 't', agentId: 'a', cameraId: 'b:c', demand: 0 },
          ],
        },
      }),
  });
  assert.deepEqual(
    [...(await instance.readActiveDemand(cameras)).entries()],
    [
      ['t:r1', 7],
      ['t:r2', 0],
    ],
  );
});

test('a non-allowlisted signaling address is refused at construction', () => {
  assert.throws(
    () =>
      new SignalingSdDemandSource({
        baseUrl: 'http://attacker.example',
        internalToken: 'internal-token',
      }),
    /signaling_internal_base_not_allowlisted/,
  );
  assert.doesNotThrow(
    () =>
      new SignalingSdDemandSource({
        baseUrl: 'http://signaling-alt:5000',
        allowedBaseUrls: ['http://signaling-alt:5000'],
        internalToken: 'internal-token',
      }),
  );
});

test('a missing internal token is refused at construction, not at the first poll', () => {
  assert.throws(
    () => new SignalingSdDemandSource({ internalToken: '  ' }),
    /signaling_internal_token_required/,
  );
});

test('MASTER SWITCH: both positions, including what the second switch is forced to', () => {
  const off = loadSdDemandConfig({});
  assert.equal(off.enabled, false, 'default is off: SD stays always on, exactly as today');
  assert.equal(off.seedNewCamerasOnDemand, false);

  const on = loadSdDemandConfig({ RUNTIME_CONFIG_SD_DEMAND_ENABLED: 'true' });
  assert.equal(on.enabled, true);
  assert.equal(on.holdDownMs, 600_000);
  assert.equal(on.pollIntervalMs, 30_000);
  assert.equal(on.tenantIds, undefined, 'no allowlist means every tenant');

  const seedWithoutMaster = loadSdDemandConfig({ RUNTIME_CONFIG_SD_SEED_ON_DEMAND: 'true' });
  assert.equal(
    seedWithoutMaster.seedNewCamerasOnDemand,
    false,
    'seeding a camera on-demand with no demand controller running would leave it dark forever',
  );

  const both = loadSdDemandConfig({
    RUNTIME_CONFIG_SD_DEMAND_ENABLED: 'true',
    RUNTIME_CONFIG_SD_SEED_ON_DEMAND: 'true',
    RUNTIME_CONFIG_SD_DEMAND_HOLD_DOWN_MS: '120000',
    RUNTIME_CONFIG_SD_DEMAND_POLL_MS: '5000',
    RUNTIME_CONFIG_SD_DEMAND_TENANTS: 'kgf-studio, sparemate',
  });
  assert.equal(
    both.seedNewCamerasOnDemand,
    false,
    'seeding is platform-wide, so a tenant allowlist would seed a new camera in an unlisted tenant dark with no controller watching it',
  );
  assert.equal(both.holdDownMs, 120_000);
  assert.equal(both.pollIntervalMs, 5_000);
  assert.deepEqual(both.tenantIds, ['kgf-studio', 'sparemate']);

  const seedFleetWide = loadSdDemandConfig({
    RUNTIME_CONFIG_SD_DEMAND_ENABLED: 'true',
    RUNTIME_CONFIG_SD_SEED_ON_DEMAND: 'true',
  });
  assert.equal(
    seedFleetWide.seedNewCamerasOnDemand,
    true,
    'with no allowlist every tenant is managed, so off-seeding is safe',
  );
});
