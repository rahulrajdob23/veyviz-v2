/* eslint-disable @typescript-eslint/no-explicit-any */
import { of } from 'rxjs';
import { CameraOfflineWatchService } from './camera-offline-watch.service';

const DWELL_MS = 3600000;
const STALE_MS = 300000;
const T0 = 1_800_000_000_000;

function query<T>(value: T) {
  return {
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
}

function liveState(overrides: Record<string, unknown>) {
  return {
    tenantId: 'tenant-a',
    agentId: 'agent-1',
    status: 'online',
    ...overrides,
  };
}

function camera(id: string, siteId: string, tenantId = 'tenant-a') {
  return { tenantId, id, agentId: 'agent-1', cameraId: id, siteId, name: id };
}

/**
 * Stands in for the Mongo collection with a real Map, because "fires once per
 * episode" and "re-arms after the condition clears" are claims about state that
 * survives between polls — a mock that always returns the same canned document
 * would pass those tests without the rule working.
 */
function makeEpisodeModel() {
  const docs = new Map<string, any>();
  const keyOf = (filter: any) => `${filter.tenantId}::${filter.groupKey}`;
  return {
    docs,
    findOneAndUpdate: jest.fn((filter: any, update: any, options?: any) => {
      const key = keyOf(filter);
      let doc = docs.get(key);
      if (doc && filter.alertedAt?.$exists === false && doc.alertedAt) {
        return query(null);
      }
      if (!doc) {
        if (!options?.upsert) return query(null);
        doc = { ...(update.$setOnInsert ?? {}) };
        docs.set(key, doc);
      }
      Object.assign(doc, update.$set ?? {});
      return query({ ...doc });
    }),
    updateOne: jest.fn((filter: any, update: any) => {
      const doc = docs.get(keyOf(filter));
      if (doc && update.$unset) {
        for (const field of Object.keys(update.$unset)) delete doc[field];
      }
      return query({ acknowledged: true });
    }),
    deleteOne: jest.fn((filter: any) => {
      docs.delete(keyOf(filter));
      return query({ deletedCount: 1 });
    }),
  };
}

const MANAGED_ENV_KEYS = [
  'INTERNAL_SERVICE_TOKEN',
  'CAMERA_OFFLINE_ALERT_ENABLED',
  'CAMERA_OFFLINE_ALERT_DWELL_MS',
  'CAMERA_OFFLINE_ALERT_STALE_MS',
  'CAMERA_OFFLINE_ALERT_MIN_CAMERAS',
] as const;

describe('CameraOfflineWatchService', () => {
  const previousEnv = Object.fromEntries(
    MANAGED_ENV_KEYS.map((key) => [key, process.env[key]]),
  ) as Record<string, string | undefined>;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    process.env.CAMERA_OFFLINE_ALERT_ENABLED = 'true';
    process.env.CAMERA_OFFLINE_ALERT_DWELL_MS = String(DWELL_MS);
    process.env.CAMERA_OFFLINE_ALERT_STALE_MS = String(STALE_MS);
    process.env.CAMERA_OFFLINE_ALERT_MIN_CAMERAS = '2';
  });

  afterAll(() => {
    for (const key of MANAGED_ENV_KEYS) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
  });

  function fixture(options: {
    states: Record<string, any[]>;
    cameras?: Record<string, any[]>;
    alertType?: Record<string, unknown> | null;
  }) {
    const camerasByTenant = options.cameras ?? {};
    let evaluatedAt = T0;
    const liveStateModel = {
      distinct: jest.fn(() => query(Object.keys(options.states))),
      find: jest.fn((filter: any) =>
        query(
          (options.states[filter.tenantId] ?? []).map((row) => ({
            // Rows are stamped as reported at the moment of evaluation unless a
            // test pins updatedAt itself; otherwise merely moving the clock
            // forward would age every row past the stale window and make each
            // test secretly a stale-row test.
            updatedAt: evaluatedAt,
            ...row,
          })),
        ),
      ),
    };
    const cameraModel = {
      find: jest.fn((filter: any) => query(camerasByTenant[filter.tenantId] ?? [])),
    };
    const episodeModel = makeEpisodeModel();
    const alertType =
      options.alertType === undefined
        ? {
            key: 'cameras_offline',
            category: 'operational',
            defaultSeverity: 'high',
            thresholds: { low: 0, medium: 50, high: 75 },
            enabled: true,
            notifications: { whatsapp: ['+919876543210'] },
          }
        : options.alertType;
    const send = jest.fn((pattern: any) =>
      pattern.cmd === 'alert-types.list'
        ? of(alertType ? [alertType] : [])
        : of({ acknowledged: true }),
    );
    const service = new CameraOfflineWatchService(
      liveStateModel as never,
      cameraModel as never,
      episodeModel as never,
    );
    (service as any).alertsClient = { send };
    const run = (now: number) => {
      evaluatedAt = now;
      return service.evaluateOnce(now);
    };
    return { service, run, send, liveStateModel, cameraModel, episodeModel };
  }

  const notifyCalls = (send: any) =>
    (send.mock.calls as any[][]).filter(([pattern]) => pattern.cmd === 'alerts.notify');

  it('fires at exactly the threshold, but only after the dwell period has elapsed', async () => {
    const { run, send } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
          liveState({ cameraId: 'agent-1-cam-2', status: 'online' }),
        ],
      },
      cameras: {
        'tenant-a': [camera('agent-1-cam-1', 'site-1'), camera('agent-1-cam-2', 'site-1')],
      },
    });

    await run(T0);
    expect(notifyCalls(send)).toHaveLength(0);

    await run(T0 + DWELL_MS);

    const [[, message]] = notifyCalls(send);
    expect(message).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        type: 'cameras_offline',
        category: 'operational',
        severity: 'high',
        internalToken: 'test-token',
        message: '1 of 2 cameras have sent no video for over 1 hour.',
        notifications: { whatsapp: ['+919876543210'] },
      }),
    );
    expect(message.payload).toEqual({
      camerasOffline: expect.objectContaining({
        siteId: 'site-1',
        offlineCameras: 1,
        totalCameras: 2,
        offlinePercent: 50,
        thresholdPercent: 50,
      }),
    });
  });

  it('does not fire below the threshold', async () => {
    const { run, send, episodeModel } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
          liveState({ cameraId: 'agent-1-cam-2' }),
          liveState({ cameraId: 'agent-1-cam-3' }),
        ],
      },
      cameras: {
        'tenant-a': [
          camera('agent-1-cam-1', 'site-1'),
          camera('agent-1-cam-2', 'site-1'),
          camera('agent-1-cam-3', 'site-1'),
        ],
      },
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    expect(notifyCalls(send)).toHaveLength(0);
    expect(episodeModel.docs.size).toBe(0);
  });

  it('does not fire for a group with nothing reporting, and never reads 0 of 0 as 100 per cent', async () => {
    const { run, send } = fixture({
      states: { 'tenant-a': [] },
      cameras: { 'tenant-a': [camera('agent-1-cam-1', 'site-1')] },
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    expect(notifyCalls(send)).toHaveLength(0);
  });

  it('stays silent until the dwell has fully elapsed, then fires exactly once per episode', async () => {
    const { run, send } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
          liveState({ cameraId: 'agent-1-cam-2', status: 'offline' }),
        ],
      },
      cameras: {
        'tenant-a': [camera('agent-1-cam-1', 'site-1'), camera('agent-1-cam-2', 'site-1')],
      },
    });

    await run(T0);
    await run(T0 + DWELL_MS - 1);
    expect(notifyCalls(send)).toHaveLength(0);

    await run(T0 + DWELL_MS);
    expect(notifyCalls(send)).toHaveLength(1);

    // Three more polls across a still-broken site must stay silent.
    await run(T0 + DWELL_MS + 300000);
    await run(T0 + DWELL_MS + 600000);
    await run(T0 + DWELL_MS + 900000);
    expect(notifyCalls(send)).toHaveLength(1);
  });

  it('re-arms only after the condition clears', async () => {
    const states: Record<string, any[]> = {
      'tenant-a': [
        liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
        liveState({ cameraId: 'agent-1-cam-2', status: 'offline' }),
      ],
    };
    const { run, send, episodeModel } = fixture({
      states,
      cameras: {
        'tenant-a': [camera('agent-1-cam-1', 'site-1'), camera('agent-1-cam-2', 'site-1')],
      },
    });

    await run(T0);
    await run(T0 + DWELL_MS);
    expect(notifyCalls(send)).toHaveLength(1);

    // Cameras recover: the episode is closed, so the rule is armed again.
    const recoveredAt = T0 + DWELL_MS + 300000;
    states['tenant-a'] = [
      liveState({ cameraId: 'agent-1-cam-1' }),
      liveState({ cameraId: 'agent-1-cam-2' }),
    ];
    await run(recoveredAt);
    expect(episodeModel.docs.size).toBe(0);

    const secondOutageAt = recoveredAt + 600000;
    states['tenant-a'] = [
      liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
      liveState({ cameraId: 'agent-1-cam-2', status: 'offline' }),
    ];
    await run(secondOutageAt);
    expect(notifyCalls(send)).toHaveLength(1);

    await run(secondOutageAt + DWELL_MS);
    expect(notifyCalls(send)).toHaveLength(2);
  });

  it('counts a stale row as offline even while it still claims to be online', async () => {
    const { run, send } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'agent-1-cam-1', status: 'online', updatedAt: T0 - STALE_MS - 1 }),
          liveState({ cameraId: 'agent-1-cam-2', status: 'online', updatedAt: T0 - STALE_MS - 1 }),
        ],
      },
      cameras: {
        'tenant-a': [camera('agent-1-cam-1', 'site-1'), camera('agent-1-cam-2', 'site-1')],
      },
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    const [[, message]] = notifyCalls(send);
    expect(message.message).toBe('2 of 2 cameras have sent no video for over 1 hour.');
  });

  it('treats a registered camera with no live state as unknown, not offline', async () => {
    // Two of four cameras never reported. Counting them as offline would be
    // 2/4 = 50 % and fire; treating them as unknown is 0/2 = 0 % and stays quiet.
    const { run, send } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'agent-1-cam-1' }),
          liveState({ cameraId: 'agent-1-cam-2' }),
        ],
      },
      cameras: {
        'tenant-a': [
          camera('agent-1-cam-1', 'site-1'),
          camera('agent-1-cam-2', 'site-1'),
          camera('agent-1-cam-3', 'site-1'),
          camera('agent-1-cam-4', 'site-1'),
        ],
      },
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    expect(notifyCalls(send)).toHaveLength(0);
  });

  it('sends nothing for a tenant whose alert type is switched off', async () => {
    const { run, send } = fixture({
      alertType: {
        key: 'cameras_offline',
        category: 'operational',
        defaultSeverity: 'high',
        thresholds: { low: 0, medium: 50, high: 75 },
        enabled: false,
      },
      states: {
        'tenant-a': [
          liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
          liveState({ cameraId: 'agent-1-cam-2', status: 'offline' }),
        ],
      },
      cameras: {
        'tenant-a': [camera('agent-1-cam-1', 'site-1'), camera('agent-1-cam-2', 'site-1')],
      },
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    expect(notifyCalls(send)).toHaveLength(0);
  });

  it('never mixes two tenants into one group', async () => {
    const { run, send, liveStateModel } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
          liveState({ cameraId: 'agent-1-cam-2', status: 'offline' }),
        ],
        'tenant-b': [
          liveState({ tenantId: 'tenant-b', cameraId: 'agent-1-cam-1' }),
          liveState({ tenantId: 'tenant-b', cameraId: 'agent-1-cam-2' }),
        ],
      },
      cameras: {
        'tenant-a': [camera('agent-1-cam-1', 'site-1'), camera('agent-1-cam-2', 'site-1')],
        'tenant-b': [
          camera('agent-1-cam-1', 'site-1', 'tenant-b'),
          camera('agent-1-cam-2', 'site-1', 'tenant-b'),
        ],
      },
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    expect(liveStateModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
    expect(liveStateModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-b' });
    const notified = notifyCalls(send);
    expect(notified).toHaveLength(1);
    expect(notified[0][1]).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        message: '2 of 2 cameras have sent no video for over 1 hour.',
      }),
    );
  });
});
