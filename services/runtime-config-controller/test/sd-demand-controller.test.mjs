import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoRuntimeConfigAuthorityStore, SdDemandController } from '../dist/index.js';
import { MemoryDb } from './memory-mongo.mjs';

const HOLD_DOWN_MS = 10_000;

function policy(overrides = {}) {
  return {
    tenantId: 'kgf-studio',
    cameraRecordId: 'agent-1-cam-01',
    cameraId: 'cam-01',
    agentId: 'agent-1',
    sdEnabled: true,
    aiHdEnabled: false,
    sdMode: 'on_demand',
    version: 3,
    updatedAt: 0,
    updatedBy: 'operator',
    ...overrides,
  };
}

function harness({
  records = [policy()],
  demand = new Map(),
  holdDownMs = HOLD_DOWN_MS,
  tenantIds = undefined,
  cameraIds = undefined,
  cloudFallbackAllowed = true,
} = {}) {
  const state = {
    clock: 0,
    writes: [],
    demand,
    listCalls: 0,
    readCalls: 0,
    failSource: false,
    failAuthority: false,
    // Set by the overlap test to hold one write open. Consumed once.
    writeGate: null,
    onWriteEntered: null,
  };
  const authority = {
    listSdOnDemandStreamPolicies: async () => {
      state.listCalls += 1;
      if (state.failAuthority) throw new Error('mongo_unreachable');
      // `always` cameras are excluded by the store filter, so the controller
      // never sees them. The fake mirrors that contract.
      return records
        .filter((record) => record.sdMode === 'on_demand')
        .map((record) => ({
          ...record,
        }));
    },
  };
  const controller = {
    setCameraSdEnabled: async (input) => {
      const gate = state.writeGate;
      if (gate) {
        state.writeGate = null;
        state.onWriteEntered?.();
        await gate;
      }
      state.writes.push(input);
      const target = records.find(
        (record) => record.tenantId === input.tenantId && record.cameraRecordId === input.cameraId,
      );
      if (!target) throw new Error('runtime_config_camera_not_found');
      const changed = target.sdMode === 'on_demand' && target.sdEnabled !== input.sdEnabled;
      if (changed) target.sdEnabled = input.sdEnabled;
      if (input.sdCloudEnabled !== undefined) target.sdCloudEnabled = input.sdCloudEnabled;
      return { record: { ...target }, changed };
    },
  };
  const source = {
    readActiveDemand: async (cameras) => {
      state.readCalls += 1;
      state.asked = cameras.map((camera) => `${camera.tenantId}:${camera.cameraRecordId}`);
      if (state.failSource) throw new Error('signaling_unreachable');
      // Deliberately answers with the whole map, including cameras it was not
      // asked about, so the tests below prove the controller ignores those
      // rather than the fake hiding them.
      return new Map(state.demand);
    },
  };
  state.controller = new SdDemandController(authority, controller, source, {
    holdDownMs,
    tenantIds,
    cameraIds,
    cloudFallbackAllowed,
    now: () => state.clock,
  });
  return state;
}

test('zero to N demand publishes sdEnabled true immediately', async () => {
  const state = harness({ records: [policy({ sdEnabled: false })] });
  state.demand.set('kgf-studio:agent-1-cam-01', 1);

  await state.controller.tick();

  assert.deepEqual(state.writes, [
    {
      tenantId: 'kgf-studio',
      cameraId: 'agent-1-cam-01',
      sdEnabled: true,
      actorId: 'runtime-config-controller.sd-demand',
    },
  ]);
});

test('N to zero waits the full hold-down before publishing sdEnabled false', async () => {
  const state = harness();

  await state.controller.tick();
  assert.deepEqual(state.writes, [], 'arming tick must not write');

  state.clock = HOLD_DOWN_MS - 1;
  await state.controller.tick();
  assert.deepEqual(state.writes, [], 'one millisecond short of the hold-down must not write');

  state.clock = HOLD_DOWN_MS;
  await state.controller.tick();
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].sdEnabled, false);
});

test('demand returning during the hold-down cancels it and re-arms from scratch', async () => {
  const state = harness();

  await state.controller.tick();
  state.clock = HOLD_DOWN_MS - 1;
  state.demand.set('kgf-studio:agent-1-cam-01', 2);
  await state.controller.tick();
  assert.deepEqual(state.writes, [], 'sd is already enabled, so returning demand writes nothing');

  state.demand.clear();
  state.clock = HOLD_DOWN_MS;
  await state.controller.tick();
  state.clock = HOLD_DOWN_MS * 2 - 1;
  await state.controller.tick();
  assert.deepEqual(state.writes, [], 'the cancelled hold-down must restart, not resume');

  state.clock = HOLD_DOWN_MS * 2;
  await state.controller.tick();
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].sdEnabled, false);
});

test('an always camera is never written even when the source names it', async () => {
  const state = harness({
    records: [policy({ sdMode: 'always', sdEnabled: false })],
  });
  state.demand.set('kgf-studio:agent-1-cam-01', 5);

  await state.controller.tick();
  state.demand.clear();
  state.clock = HOLD_DOWN_MS * 3;
  await state.controller.tick();

  assert.deepEqual(state.writes, []);
});

test('a fresh instance at zero demand re-arms the full hold-down instead of publishing false', async () => {
  const state = harness();
  await state.controller.tick();
  state.clock = HOLD_DOWN_MS;
  await state.controller.tick();
  assert.equal(state.writes.length, 1, 'baseline: the first instance does publish false');

  // Restart: a new instance starts with an empty idle map, so an already-idle
  // camera must serve a fresh hold-down rather than be blanked on boot.
  const restarted = harness();
  restarted.clock = HOLD_DOWN_MS * 10;
  await restarted.controller.tick();
  assert.deepEqual(restarted.writes, [], 'restart must not publish false on the first tick');

  restarted.clock = HOLD_DOWN_MS * 11 - 1;
  await restarted.controller.tick();
  assert.deepEqual(restarted.writes, [], 'the full window must elapse after the restart');

  restarted.clock = HOLD_DOWN_MS * 11;
  await restarted.controller.tick();
  assert.equal(restarted.writes.length, 1);
  assert.equal(restarted.writes[0].sdEnabled, false);
});

test('a demand source failure writes nothing and resets every armed hold-down', async () => {
  const state = harness();

  await state.controller.tick();
  state.clock = HOLD_DOWN_MS - 1;
  state.failSource = true;
  await state.controller.tick();
  assert.deepEqual(state.writes, []);
  // The list comes first now — the source is asked about exactly the cameras
  // this controller may act on — so a failed read costs one authority pass and
  // still writes nothing.
  assert.equal(state.listCalls, 2);

  state.failSource = false;
  state.clock = HOLD_DOWN_MS;
  await state.controller.tick();
  assert.deepEqual(state.writes, [], 'the outage must reset the hold-down, not resume it');

  state.clock = HOLD_DOWN_MS * 2;
  await state.controller.tick();
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].sdEnabled, false);
});

test('WAKE EVERYTHING: a demand source outage turns stopped cameras back ON', async () => {
  // "I do not know" must mean wake everything up, not change nothing. Clearing
  // the hold-downs is not enough on its own: a camera already stopped stays
  // stopped, so somebody opening the app during a signaling outage gets a dark
  // tile and nothing in the product ever fixes it.
  const state = harness({
    records: [
      policy({ cameraRecordId: 'stopped', sdEnabled: false }),
      policy({ cameraRecordId: 'streaming', sdEnabled: true }),
    ],
  });

  state.failSource = true;
  await state.controller.tick();

  assert.deepEqual(
    state.writes,
    [
      {
        tenantId: 'kgf-studio',
        cameraId: 'stopped',
        sdEnabled: true,
        sdCloudEnabled: true,
        actorId: 'runtime-config-controller.sd-demand',
      },
    ],
    'only the stopped camera is written, and it is written ON',
  );
});

test('WAKE EVERYTHING: an authority outage wakes the last fleet this controller saw', async () => {
  const state = harness({ records: [policy({ cameraRecordId: 'a', sdEnabled: false })] });

  state.failAuthority = true;
  await state.controller.tick();
  assert.deepEqual(state.writes, [], 'nothing has ever been listed, so there is nothing to wake');

  state.failAuthority = false;
  await state.controller.tick();
  assert.deepEqual(state.writes, [], 'a healthy tick with no demand only arms the hold-down');

  state.failAuthority = true;
  await state.controller.tick();
  assert.deepEqual(
    state.writes.map((write) => `${write.cameraId}:${write.sdEnabled}`),
    ['a:true'],
    'the fleet is remembered, so the outage can still wake it',
  );
});

test('demand outage restores cloud fallback after peer-only delivery disabled the cloud sink', async () => {
  const state = harness({ records: [policy({ sdEnabled:true, sdCloudEnabled:false })] });
  state.failSource = true;
  await state.controller.tick();
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].sdEnabled, true);
  assert.equal(state.writes[0].sdCloudEnabled, true);
});

test('excluded cloud stays off during demand and demand-source recovery', async () => {
  const state = harness({
    records: [policy({ sdEnabled: false, sdCloudEnabled: true })],
    cloudFallbackAllowed: false,
  });
  state.demand.set('kgf-studio:agent-1-cam-01', { demand: 1, cloudDemand: 1 });
  await state.controller.tick();
  assert.equal(state.writes.at(-1).sdCloudEnabled, false);
  state.failSource = true;
  await state.controller.tick();
  assert.equal(state.writes.length, 1);
});

test('WAKE EVERYTHING writes nothing when every camera is already streaming', async () => {
  const state = harness({ records: [policy({ sdEnabled: true })] });
  state.failSource = true;
  await state.controller.tick();
  assert.deepEqual(state.writes, [], 'an outage must not churn versions on healthy cameras');
});

test('a lease that expired is indistinguishable from one that was released', async () => {
  const released = harness();
  released.demand.set('kgf-studio:agent-1-cam-01', 1);
  await released.controller.tick();
  released.demand.set('kgf-studio:agent-1-cam-01', 0);
  await released.controller.tick();
  released.clock = HOLD_DOWN_MS;
  await released.controller.tick();

  // Expiry emits no event, so the future port is a poll: the camera simply
  // stops appearing in the map with no prior release.
  const expired = harness();
  expired.demand.set('kgf-studio:agent-1-cam-01', 1);
  await expired.controller.tick();
  expired.demand.delete('kgf-studio:agent-1-cam-01');
  await expired.controller.tick();
  expired.clock = HOLD_DOWN_MS;
  await expired.controller.tick();

  assert.deepEqual(expired.writes, released.writes);
  assert.equal(expired.writes.length, 1);
  assert.equal(expired.writes[0].sdEnabled, false);
});

test('a camera that leaves on_demand drops its idle mark instead of keeping a stale one', async () => {
  const record = policy();
  const state = harness({ records: [record] });

  await state.controller.tick();
  record.sdMode = 'always';
  state.clock = HOLD_DOWN_MS;
  await state.controller.tick();
  assert.deepEqual(state.writes, [], 'an always camera is not listed, so it is not written');

  record.sdMode = 'on_demand';
  state.clock = HOLD_DOWN_MS * 2;
  await state.controller.tick();
  assert.deepEqual(state.writes, [], 'coming back must re-arm, not fire the stale mark');

  state.clock = HOLD_DOWN_MS * 3;
  await state.controller.tick();
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].sdEnabled, false);
});

test('repeated ticks at steady state produce zero writes', async () => {
  const watched = harness({ records: [policy({ sdEnabled: true })] });
  watched.demand.set('kgf-studio:agent-1-cam-01', 4);
  const idle = harness({ records: [policy({ sdEnabled: false })] });

  for (let i = 0; i < 5; i += 1) {
    watched.clock += 60_000;
    idle.clock += 60_000;
    await watched.controller.tick();
    await idle.controller.tick();
  }

  assert.deepEqual(watched.writes, [], 'a watched camera already enabled needs no version churn');
  assert.deepEqual(idle.writes, [], 'an idle camera already disabled needs no version churn');
});

test('a tick that starts while another is running joins it instead of racing it', async () => {
  const record = policy({ sdEnabled: true });
  const state = harness({ records: [record] });

  await state.controller.tick();
  assert.equal(state.readCalls, 1, 'the arming tick reads demand once');

  state.clock = HOLD_DOWN_MS;
  let releaseWrite;
  let writeEntered;
  const entered = new Promise((resolve) => {
    writeEntered = resolve;
  });
  state.onWriteEntered = writeEntered;
  state.writeGate = new Promise((resolve) => {
    releaseWrite = resolve;
  });

  // The disable write is now in flight against a zero-demand snapshot.
  const slow = state.controller.tick();
  await entered;

  // A viewer arrives before that write lands. Without serialization this second
  // tick reads demand 1, clears the idle mark, finds sdEnabled still true and
  // writes nothing — then the first tick's stale false lands on top, leaving a
  // watched camera disabled.
  state.demand.set('kgf-studio:agent-1-cam-01', 1);
  const overlapping = state.controller.tick();

  releaseWrite();
  await Promise.all([slow, overlapping]);

  assert.equal(state.readCalls, 2, 'the overlapping tick must not open a second demand read');
  assert.equal(state.listCalls, 2, 'the overlapping tick must not open a second authority pass');
  assert.deepEqual(
    state.writes.map((write) => write.sdEnabled),
    [false],
  );

  // The next poll is the one that observes the viewer, and it re-enables SD.
  await state.controller.tick();
  assert.deepEqual(
    state.writes.map((write) => write.sdEnabled),
    [false, true],
  );
  assert.equal(record.sdEnabled, true);
});

test('the source is asked about exactly the on_demand cameras, never an always one', async () => {
  const state = harness({
    records: [
      policy({ cameraRecordId: 'a' }),
      policy({ cameraRecordId: 'b', sdMode: 'always' }),
      policy({ tenantId: 'sparemate', cameraRecordId: 'c' }),
    ],
  });

  await state.controller.tick();

  assert.deepEqual(state.asked, ['kgf-studio:a', 'sparemate:c']);
});

test('a tenant allowlist keeps every other tenant on today always-on behaviour', async () => {
  const state = harness({
    records: [
      policy({ cameraRecordId: 'a' }),
      policy({ tenantId: 'sparemate', cameraRecordId: 'c' }),
    ],
    tenantIds: ['kgf-studio'],
  });

  await state.controller.tick();
  assert.deepEqual(state.asked, ['kgf-studio:a'], 'an unlisted tenant is not even read');

  state.clock = HOLD_DOWN_MS;
  await state.controller.tick();

  assert.deepEqual(
    state.writes.map((write) => `${write.tenantId}:${write.cameraId}`),
    ['kgf-studio:a'],
    'an unlisted tenant camera is never turned off',
  );
});

test('an empty tenant allowlist means every tenant, not no tenant', async () => {
  const state = harness({
    records: [
      policy({ cameraRecordId: 'a' }),
      policy({ tenantId: 'sparemate', cameraRecordId: 'c' }),
    ],
    tenantIds: [],
  });

  await state.controller.tick();
  state.clock = HOLD_DOWN_MS;
  await state.controller.tick();

  assert.deepEqual(state.writes.map((write) => `${write.tenantId}:${write.cameraId}`).sort(), [
    'kgf-studio:a',
    'sparemate:c',
  ]);
});

test('REFERENCE COUNT: SD only stops when the last viewer of that camera is gone', async () => {
  // The whole safety rule, end to end. Two viewers, then one, then none. One
  // person closing their app must never cut the other person off.
  const state = harness({ records: [policy({ sdEnabled: true })] });
  const key = 'kgf-studio:agent-1-cam-01';

  state.demand.set(key, 2);
  await state.controller.tick();
  state.clock = HOLD_DOWN_MS * 5;
  await state.controller.tick();
  assert.deepEqual(state.writes, [], 'two viewers: nothing is turned off');

  state.demand.set(key, 1);
  state.clock = HOLD_DOWN_MS * 10;
  await state.controller.tick();
  assert.deepEqual(state.writes, [], 'ONE VIEWER LEFT: the other viewer keeps the stream up');

  state.demand.set(key, 0);
  await state.controller.tick();
  assert.deepEqual(state.writes, [], 'the last viewer just left: the hold-down arms, no write yet');

  state.clock = HOLD_DOWN_MS * 11;
  await state.controller.tick();
  assert.deepEqual(
    state.writes.map((write) => write.sdEnabled),
    [false],
    'only now, with nobody watching for the whole hold-down, does SD stop',
  );
});

test('the store lists only on_demand policies, platform-wide', async () => {
  const db = new MemoryDb();
  const store = new MongoRuntimeConfigAuthorityStore(db);
  const collection = db.collection('runtime_config_camera_stream_policies');
  collection.rows.set('kgf-studio:a', { _id: 'kgf-studio:a', ...policy({ cameraRecordId: 'a' }) });
  collection.rows.set('sparemate:b', {
    _id: 'sparemate:b',
    ...policy({ tenantId: 'sparemate', cameraRecordId: 'b' }),
  });
  collection.rows.set('kgf-studio:c', {
    _id: 'kgf-studio:c',
    ...policy({ cameraRecordId: 'c', sdMode: 'always' }),
  });
  // Written before `sdMode` existed: absent means `always`.
  const legacy = policy({ cameraRecordId: 'd' });
  delete legacy.sdMode;
  collection.rows.set('kgf-studio:d', { _id: 'kgf-studio:d', ...legacy });

  const listed = await store.listSdOnDemandStreamPolicies();

  assert.deepEqual(listed.map((record) => `${record.tenantId}:${record.cameraRecordId}`).sort(), [
    'kgf-studio:a',
    'sparemate:b',
  ]);
  assert.ok(!('_id' in listed[0]));
});

test('direct demand keeps local source on without cloud publication and switches cloud independently', async () => {
  const state = harness({ records: [policy({ sdEnabled: false, sdCloudEnabled: false })] });
  const key = 'kgf-studio:agent-1-cam-01';
  state.demand.set(key, { demand: 1, cloudDemand: 0 });
  await state.controller.tick();
  assert.equal(state.writes.at(-1).sdEnabled, true);
  assert.equal(state.writes.at(-1).sdCloudEnabled, false);
  state.demand.set(key, { demand: 1, cloudDemand: 1 });
  await state.controller.tick();
  assert.equal(state.writes.at(-1).sdCloudEnabled, true);
  state.demand.set(key, { demand: 1, cloudDemand: 0 });
  await state.controller.tick();
  assert.equal(state.writes.at(-1).sdEnabled, true);
  assert.equal(state.writes.at(-1).sdCloudEnabled, false);
});

test('camera rollout allowlist uses canonical resource ID and also enforces tenant boundary', async () => {
  const state = harness({
    records: [
      policy(),
      policy({ cameraRecordId: 'agent-2-cam-01', agentId: 'agent-2' }),
      policy({ tenantId: 'other' }),
    ],
    tenantIds: ['kgf-studio'],
    cameraIds: ['agent-1-cam-01'],
  });
  await state.controller.tick();
  state.clock = HOLD_DOWN_MS;
  await state.controller.tick();
  assert.deepEqual(state.asked, ['kgf-studio:agent-1-cam-01']);
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].cameraId, 'agent-1-cam-01');
});
