/* eslint-disable @typescript-eslint/no-explicit-any */
import { Observable, of } from 'rxjs';
import { CameraOfflineWatchService } from './camera-offline-watch.service';

const DWELL_MS = 3600000;
const STALE_MS = 300000;
const ABANDON_MS = 604800000;
const EPISODE_TTL_MS = 86400000;
const LEASE_MS = 30000;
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
    // `agentId` is the floor, not the connector — the camera model's own
    // validator says so. `deviceId` is the connector, and is what the grouping
    // fallback keys on.
    agentId: 'floor-1',
    deviceId: 'device-1',
    status: 'online',
    ...overrides,
  };
}

function camera(id: string, siteId: string, tenantId = 'tenant-a') {
  return { tenantId, id, agentId: 'agent-1', cameraId: id, siteId, name: id };
}

/**
 * Stands in for the Mongo collection with a real Map, because "fires once per
 * episode", "re-arms after the condition clears" and "expires when the group
 * stops appearing" are claims about state that survives between polls — a mock
 * that always returns the same canned document would pass those tests without
 * the rule working.
 */
function episodeMatches(doc: any, filter: any): boolean {
  for (const [field, condition] of Object.entries<any>(filter)) {
    if (field === 'tenantId' || field === 'groupKey') continue;
    if (field === '$or') {
      if (!(condition as any[]).some((clause) => episodeMatches(doc, clause))) return false;
      continue;
    }
    if (condition && typeof condition === 'object') {
      if ('$exists' in condition && (doc[field] !== undefined) !== condition.$exists) return false;
      if ('$lte' in condition && !(doc[field] !== undefined && doc[field] <= condition.$lte)) {
        return false;
      }
      continue;
    }
    if (doc[field] !== condition) return false;
  }
  return true;
}

function applyEpisodeUpdate(doc: any, update: any) {
  Object.assign(doc, update.$set ?? {});
  for (const field of Object.keys(update.$unset ?? {})) delete doc[field];
}

function makeEpisodeModel() {
  const docs = new Map<string, any>();
  const keyOf = (filter: any) => `${filter.tenantId}::${filter.groupKey}`;
  return {
    docs,
    findOneAndUpdate: jest.fn((filter: any, update: any, options?: any) => {
      const key = keyOf(filter);
      let doc = docs.get(key);
      if (!doc) {
        if (!options?.upsert) return query(null);
        doc = { ...(update.$setOnInsert ?? {}) };
        docs.set(key, doc);
      } else if (!episodeMatches(doc, filter)) {
        // The conditional claim: a filter that no longer matches the stored row
        // matches nothing, which is the whole mutual exclusion mechanism.
        return query(null);
      }
      applyEpisodeUpdate(doc, update);
      return query({ ...doc });
    }),
    updateOne: jest.fn((filter: any, update: any) => {
      const doc = docs.get(keyOf(filter));
      if (!doc || !episodeMatches(doc, filter)) {
        return query({ acknowledged: true, modifiedCount: 0 });
      }
      applyEpisodeUpdate(doc, update);
      return query({ acknowledged: true, modifiedCount: 1 });
    }),
    deleteOne: jest.fn((filter: any) => {
      docs.delete(keyOf(filter));
      return query({ deletedCount: 1 });
    }),
    deleteMany: jest.fn((filter: any) => {
      let deletedCount = 0;
      for (const [key, doc] of [...docs]) {
        if (doc.tenantId !== filter.tenantId) continue;
        if (Number(doc.updatedAt ?? 0) >= Number(filter.updatedAt.$lt)) continue;
        docs.delete(key);
        deletedCount += 1;
      }
      return query({ deletedCount });
    }),
  };
}

const MANAGED_ENV_KEYS = [
  'INTERNAL_SERVICE_TOKEN',
  'CAMERA_OFFLINE_ALERT_ENABLED',
  'CAMERA_OFFLINE_ALERT_DWELL_MS',
  'CAMERA_OFFLINE_ALERT_STALE_MS',
  'CAMERA_OFFLINE_ALERT_ABANDON_MS',
  'CAMERA_OFFLINE_ALERT_EPISODE_TTL_MS',
  'CAMERA_OFFLINE_ALERT_MIN_CAMERAS',
  'CAMERA_OFFLINE_ALERT_CLAIM_LEASE_MS',
  'CAMERA_OFFLINE_ALERT_TENANT_TIMEOUT_MS',
  'CAMERA_OFFLINE_ALERT_TENANT_CONCURRENCY',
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
    process.env.CAMERA_OFFLINE_ALERT_ABANDON_MS = String(ABANDON_MS);
    process.env.CAMERA_OFFLINE_ALERT_EPISODE_TTL_MS = String(EPISODE_TTL_MS);
    process.env.CAMERA_OFFLINE_ALERT_MIN_CAMERAS = '2';
    process.env.CAMERA_OFFLINE_ALERT_CLAIM_LEASE_MS = String(LEASE_MS);
    delete process.env.CAMERA_OFFLINE_ALERT_TENANT_TIMEOUT_MS;
    delete process.env.CAMERA_OFFLINE_ALERT_TENANT_CONCURRENCY;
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
    /** Full list, for the per-site resolution tests. Wins over `alertType`. */
    alertTypes?: Record<string, unknown>[];
    /** Tenants whose `alerts.create` never settles, for the slow-tenant test. */
    hangingTenants?: string[];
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
    const listed = options.alertTypes ?? (alertType ? [alertType] : []);
    const hanging = new Set(options.hangingTenants ?? []);
    const send = jest.fn((pattern: any, payload: any) => {
      if (hanging.has(payload?.tenantId)) return new Observable<never>(() => undefined);
      return pattern.cmd === 'alert-types.list' ? of(listed) : of({ id: 'created-alert' });
    });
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

  /**
   * `alerts.create` and not `alerts.notify`: notify never writes the alert down,
   * so an alert raised that way cannot be listed or acknowledged. Asserting on
   * the command is the only thing that keeps that from silently coming back.
   */
  const createCalls = (send: any) =>
    (send.mock.calls as any[][]).filter(([pattern]) => pattern.cmd === 'alerts.create');

  it('fires above the threshold, but only after the dwell period has elapsed', async () => {
    const { run, send } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
          liveState({ cameraId: 'agent-1-cam-2', status: 'offline' }),
          liveState({ cameraId: 'agent-1-cam-3', status: 'online' }),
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
    expect(createCalls(send)).toHaveLength(0);

    await run(T0 + DWELL_MS);

    const [[, message]] = createCalls(send);
    expect(message).toEqual(
      expect.objectContaining({ tenantId: 'tenant-a', internalToken: 'test-token' }),
    );
    expect(message.body).toEqual(
      expect.objectContaining({
        id: `cameras-offline:site-1:${T0}`,
        cameraId: 'agent-1-cam-1',
        ts: T0 + DWELL_MS,
        type: 'cameras_offline',
        category: 'operational',
        severity: 'high',
      }),
    );
    // Neither is sent on purpose. `alerts.create` fills both from its own camera
    // document, and cross-checks any we send against it — a site whose cameras
    // sit on two connectors would disagree, be rejected, and never alert at all.
    expect(message.body.siteId).toBeUndefined();
    expect(message.body.agentId).toBeUndefined();
    // Recipients are resolved by the alerts service from the tenant's taxonomy;
    // shipping them on the wire would be a second, drifting copy of the list.
    expect(message.body.notifications).toBeUndefined();
    // The sentence has to be in the payload or the alerts service synthesises a
    // JSON blob and sends that to WhatsApp instead.
    expect(message.body.payload.message).toBe('2 of 3 cameras have sent no video for over 1 hour.');
    expect(message.body.payload.camerasOffline).toEqual(
      expect.objectContaining({
        siteId: 'site-1',
        offlineCameras: 2,
        totalCameras: 3,
        offlinePercent: 67,
        thresholdPercent: 50,
      }),
    );
  });

  it('sends no connector id for a site whose cameras are split across two connectors', async () => {
    // The regression this guards: the alert took its agent from the first camera
    // in the group and its camera from the first OFFLINE one. On a split site
    // those are different connectors, `alerts.create` rejects the mismatch, the
    // episode un-claims itself, and the site retries forever without ever
    // alerting. Nothing about the failure is visible except one warn line.
    const { run, send } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'conn-1-cam-1', deviceId: 'device-1', status: 'online' }),
          liveState({ cameraId: 'conn-2-cam-1', deviceId: 'device-2', status: 'offline' }),
          liveState({ cameraId: 'conn-2-cam-2', deviceId: 'device-2', status: 'offline' }),
        ],
      },
      cameras: {
        'tenant-a': [
          { ...camera('conn-1-cam-1', 'site-1'), agentId: 'floor-1' },
          { ...camera('conn-2-cam-1', 'site-1'), agentId: 'floor-2' },
          { ...camera('conn-2-cam-2', 'site-1'), agentId: 'floor-2' },
        ],
      },
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    const [[, message]] = createCalls(send);
    expect(message.body.cameraId).toBe('conn-2-cam-1');
    expect(message.body.agentId).toBeUndefined();
    expect(message.body.siteId).toBeUndefined();
  });

  it('fires at one hundred per cent when the operator asks for every camera', async () => {
    // `> threshold` is what "more than half" means, but at 100 there is nothing
    // above it — read literally, "tell me when every camera is dark" would be
    // permanent silence.
    const { run, send } = fixture({
      alertType: {
        key: 'cameras_offline',
        category: 'operational',
        defaultSeverity: 'high',
        thresholds: { low: 0, medium: 100, high: 100 },
        enabled: true,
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

    expect(createCalls(send)).toHaveLength(1);
  });

  it('fires on a single dark camera when the operator sets the threshold to zero', async () => {
    // Zero is a real request - "as soon as anything goes dark" - and was being
    // silently rejected as if it were unset, which turned it back into half.
    const { run, send } = fixture({
      alertType: {
        key: 'cameras_offline',
        category: 'operational',
        defaultSeverity: 'high',
        thresholds: { low: 0, medium: 0, high: 50 },
        enabled: true,
      },
      states: {
        'tenant-a': [
          liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
          liveState({ cameraId: 'agent-1-cam-2', status: 'online' }),
          liveState({ cameraId: 'agent-1-cam-3', status: 'online' }),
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

    const [[, message]] = createCalls(send);
    expect(message.body.payload.camerasOffline).toEqual(
      expect.objectContaining({ offlineCameras: 1, totalCameras: 3, thresholdPercent: 0 }),
    );
  });

  it('does not fire at exactly the threshold: half a site dark is not more than half', async () => {
    const { run, send, episodeModel } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
          liveState({ cameraId: 'agent-1-cam-2' }),
        ],
      },
      cameras: {
        'tenant-a': [camera('agent-1-cam-1', 'site-1'), camera('agent-1-cam-2', 'site-1')],
      },
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    expect(createCalls(send)).toHaveLength(0);
    expect(episodeModel.docs.size).toBe(0);
  });

  it('does not fire for a group with nothing reporting, and never reads 0 of 0 as 100 per cent', async () => {
    const { run, send } = fixture({
      states: { 'tenant-a': [] },
      cameras: { 'tenant-a': [camera('agent-1-cam-1', 'site-1')] },
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    expect(createCalls(send)).toHaveLength(0);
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
    expect(createCalls(send)).toHaveLength(0);

    await run(T0 + DWELL_MS);
    expect(createCalls(send)).toHaveLength(1);

    // Three more polls across a still-broken site must stay silent.
    await run(T0 + DWELL_MS + 300000);
    await run(T0 + DWELL_MS + 600000);
    await run(T0 + DWELL_MS + 900000);
    expect(createCalls(send)).toHaveLength(1);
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
    expect(createCalls(send)).toHaveLength(1);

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
    expect(createCalls(send)).toHaveLength(1);

    await run(secondOutageAt + DWELL_MS);
    expect(createCalls(send)).toHaveLength(2);
  });

  it('expires an episode whose group stops appearing, so a later outage is not silenced forever', async () => {
    const states: Record<string, any[]> = {
      'tenant-a': [
        liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
        liveState({ cameraId: 'agent-1-cam-2', status: 'offline' }),
      ],
    };
    const cameras: Record<string, any[]> = {
      'tenant-a': [camera('agent-1-cam-1', 'site-1'), camera('agent-1-cam-2', 'site-1')],
    };
    const { run, send, episodeModel } = fixture({ states, cameras });

    await run(T0);
    await run(T0 + DWELL_MS);
    expect(createCalls(send)).toHaveLength(1);

    // The site-1 group stops being produced at all — its cameras were replaced
    // by a healthy pair on another site. Nothing ever clears the site-1 episode.
    states['tenant-a'] = [
      liveState({ cameraId: 'agent-1-cam-3' }),
      liveState({ cameraId: 'agent-1-cam-4' }),
    ];
    cameras['tenant-a'] = [camera('agent-1-cam-3', 'site-2'), camera('agent-1-cam-4', 'site-2')];
    const afterTtl = T0 + DWELL_MS + EPISODE_TTL_MS + 1;
    await run(afterTtl);
    expect(episodeModel.docs.size).toBe(0);

    // Site 1 comes back, and comes back dark.
    states['tenant-a'] = [
      liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
      liveState({ cameraId: 'agent-1-cam-2', status: 'offline' }),
    ];
    cameras['tenant-a'] = [camera('agent-1-cam-1', 'site-1'), camera('agent-1-cam-2', 'site-1')];
    await run(afterTtl + 1);
    await run(afterTtl + 1 + DWELL_MS);
    expect(createCalls(send)).toHaveLength(2);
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

    const [[, message]] = createCalls(send);
    expect(message.body.payload.message).toBe('2 of 2 cameras have sent no video for over 1 hour.');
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

    expect(createCalls(send)).toHaveLength(0);
  });

  it('drops rows whose camera has left the registry from both the offline count and the total', async () => {
    // Two rows for cameras that are no longer on the books are decommissioned
    // cameras. Counted as offline they would be 2/3 = 67 % and hold this site in
    // an alert that can never clear; dropped, one live camera is below the
    // minimum and the site stays quiet.
    const { run, send, episodeModel } = fixture({
      states: {
        'tenant-a': [
          liveState({
            cameraId: 'agent-1-cam-1',
            status: 'online',
            updatedAt: T0 - ABANDON_MS - 1,
          }),
          liveState({
            cameraId: 'agent-1-cam-2',
            status: 'online',
            updatedAt: T0 - ABANDON_MS - 1,
          }),
          liveState({ cameraId: 'agent-1-cam-3', status: 'online' }),
        ],
      },
      cameras: { 'tenant-a': [camera('agent-1-cam-3', 'site-1')] },
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    expect(createCalls(send)).toHaveLength(0);
    expect(episodeModel.docs.size).toBe(0);
  });

  it('counts a camera that is still registered however long it has been silent', async () => {
    // The rule used to call a row nobody had written for a week a decommissioned
    // camera and drop it. A month of silence is not what a removed camera looks
    // like, it is what the worst outage looks like — so switching this rule on
    // during an outage older than a week detected nothing at all, which is
    // exactly the case it exists for. Being taken off the camera registry is
    // what makes a camera gone.
    const MONTH_MS = 30 * 24 * 3600_000;
    const { run, send } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'agent-1-cam-1', status: 'online', updatedAt: T0 - MONTH_MS }),
          liveState({ cameraId: 'agent-1-cam-2', status: 'online', updatedAt: T0 - MONTH_MS }),
        ],
      },
      cameras: {
        'tenant-a': [camera('agent-1-cam-1', 'site-1'), camera('agent-1-cam-2', 'site-1')],
      },
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    const created = createCalls(send);
    expect(created).toHaveLength(1);
    expect(created[0][1].body.payload.camerasOffline).toMatchObject({
      offlineCameras: 2,
      totalCameras: 2,
    });
  });

  it('retakes a claim whose lease has run out, so a pod killed mid-send does not silence the site', async () => {
    // The old rule wrote a permanent `alertedAt` flag *before* sending. A pod
    // killed between the two left the episode marked as alerted for an alert
    // nobody ever received, and nothing ever clears that flag — so the site
    // stayed silent for the rest of the outage. The claim is a lease now.
    const states = {
      'tenant-a': [
        liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
        liveState({ cameraId: 'agent-1-cam-2', status: 'offline' }),
      ],
    };
    const cameras = {
      'tenant-a': [camera('agent-1-cam-1', 'site-1'), camera('agent-1-cam-2', 'site-1')],
    };
    const { service, run, send, episodeModel } = fixture({ states, cameras });

    await run(T0);
    // The send goes the way a SIGKILL does: the claim is taken and nothing ever
    // comes back, and the pod never gets the chance to hand it back. The pass
    // timeout is what ends the tick, not the send.
    process.env.CAMERA_OFFLINE_ALERT_TENANT_TIMEOUT_MS = '20';
    (service as any).sendAlert = jest.fn(() => new Promise(() => undefined));
    await service.evaluateOnce(T0 + DWELL_MS);
    delete process.env.CAMERA_OFFLINE_ALERT_TENANT_TIMEOUT_MS;
    expect(createCalls(send)).toHaveLength(0);
    const [held] = [...episodeModel.docs.values()];
    expect(held.claimToken).toEqual(expect.any(String));
    expect(held.alertedAt).toBeUndefined();

    // A replica polling before the lease runs out must find nothing to take.
    delete (service as any).sendAlert;
    await run(T0 + DWELL_MS + LEASE_MS - 1);
    expect(createCalls(send)).toHaveLength(0);

    // Once it has run out, the next poll retakes it and the alert goes out.
    await run(T0 + DWELL_MS + LEASE_MS + 1);
    expect(createCalls(send)).toHaveLength(1);
  });

  it('sends exactly once when two replicas evaluate the same episode at the same moment', async () => {
    const states = {
      'tenant-a': [
        liveState({ cameraId: 'agent-1-cam-1', status: 'offline' }),
        liveState({ cameraId: 'agent-1-cam-2', status: 'offline' }),
      ],
    };
    const cameras = {
      'tenant-a': [camera('agent-1-cam-1', 'site-1'), camera('agent-1-cam-2', 'site-1')],
    };
    const first = fixture({ states, cameras });
    // Two services, one collection: analytics declares no replica count but its
    // HPA goes to six, so two pods really can hold the same tick.
    const second = fixture({ states, cameras });
    (second.service as any).episodeModel = first.episodeModel;

    await Promise.all([first.run(T0), second.run(T0)]);
    await Promise.all([
      first.service.evaluateOnce(T0 + DWELL_MS),
      second.service.evaluateOnce(T0 + DWELL_MS),
    ]);

    expect(createCalls(first.send).length + createCalls(second.send).length).toBe(1);
  });

  it('evaluates a later tenant even when an earlier one never answers', async () => {
    // The walk used to be serial, unbounded and un-timed, so one tenant whose
    // alerts RPC hung silenced every tenant behind it — the same outage the rule
    // exists to report, caused by the rule.
    process.env.CAMERA_OFFLINE_ALERT_TENANT_TIMEOUT_MS = '50';
    process.env.CAMERA_OFFLINE_ALERT_TENANT_CONCURRENCY = '1';
    const dark = (prefix: string, tenantId: string) => [
      liveState({ tenantId, cameraId: `${prefix}-cam-1`, status: 'offline' }),
      liveState({ tenantId, cameraId: `${prefix}-cam-2`, status: 'offline' }),
    ];
    const { run, send } = fixture({
      states: { 'tenant-slow': dark('slow', 'tenant-slow'), 'tenant-b': dark('b', 'tenant-b') },
      cameras: {
        'tenant-slow': [
          camera('slow-cam-1', 'site-slow', 'tenant-slow'),
          camera('slow-cam-2', 'site-slow', 'tenant-slow'),
        ],
        'tenant-b': [
          camera('b-cam-1', 'site-b', 'tenant-b'),
          camera('b-cam-2', 'site-b', 'tenant-b'),
        ],
      },
      hangingTenants: ['tenant-slow'],
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    const created = createCalls(send);
    expect(created).toHaveLength(1);
    expect(created[0][1].tenantId).toBe('tenant-b');
  });

  it('gives a site with its own alert-type row that row, not the tenant-wide one', async () => {
    // An operator who raises the severity or the threshold for one critical site
    // used to change nothing: the rule took the first row with a matching key
    // and applied it to every site in the tenant.
    const { run, send } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'a-cam-1', status: 'offline' }),
          liveState({ cameraId: 'a-cam-2', status: 'online' }),
          liveState({ cameraId: 'a-cam-3', status: 'offline' }),
          liveState({ cameraId: 'b-cam-1', status: 'offline' }),
          liveState({ cameraId: 'b-cam-2', status: 'online' }),
          liveState({ cameraId: 'b-cam-3', status: 'offline' }),
        ],
      },
      cameras: {
        'tenant-a': [
          camera('a-cam-1', 'site-a'),
          camera('a-cam-2', 'site-a'),
          camera('a-cam-3', 'site-a'),
          camera('b-cam-1', 'site-b'),
          camera('b-cam-2', 'site-b'),
          camera('b-cam-3', 'site-b'),
        ],
      },
      alertTypes: [
        {
          key: 'cameras_offline',
          category: 'operational',
          defaultSeverity: 'medium',
          thresholds: { low: 0, medium: 90, high: 95 },
          enabled: true,
        },
        {
          key: 'cameras_offline',
          category: 'operational',
          defaultSeverity: 'critical',
          thresholds: { low: 0, medium: 50, high: 75 },
          enabled: true,
          scope: { siteIds: ['site-a'] },
        },
      ],
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    const created = createCalls(send);
    // 2 of 3 is 67 %: over the site's own 50 % and under the tenant's 90 %, so
    // only the site with its own row fires, and it fires at its own severity.
    expect(created).toHaveLength(1);
    expect(created[0][1].body.severity).toBe('critical');
    expect(created[0][1].body.payload.camerasOffline).toMatchObject({
      siteId: 'site-a',
      thresholdPercent: 50,
    });
  });

  it('silences only the site whose own alert-type row is switched off', async () => {
    const { run, send } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'a-cam-1', status: 'offline' }),
          liveState({ cameraId: 'a-cam-2', status: 'offline' }),
          liveState({ cameraId: 'b-cam-1', status: 'offline' }),
          liveState({ cameraId: 'b-cam-2', status: 'offline' }),
        ],
      },
      cameras: {
        'tenant-a': [
          camera('a-cam-1', 'site-a'),
          camera('a-cam-2', 'site-a'),
          camera('b-cam-1', 'site-b'),
          camera('b-cam-2', 'site-b'),
        ],
      },
      alertTypes: [
        {
          key: 'cameras_offline',
          category: 'operational',
          defaultSeverity: 'high',
          thresholds: { low: 0, medium: 50, high: 75 },
          enabled: true,
        },
        {
          key: 'cameras_offline',
          enabled: false,
          scope: { siteIds: ['site-a'] },
        },
      ],
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    const created = createCalls(send);
    expect(created).toHaveLength(1);
    expect(created[0][1].body.payload.camerasOffline.siteId).toBe('site-b');
  });

  it('groups site-less cameras by their connector, so one dead site is not diluted by the others', async () => {
    // No camera rows at all: the registry cache is cold, which is exactly when
    // pooling everything tenant-wide would read 3 of 6 and stay silent.
    const { run, send } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'cam-1', deviceId: 'device-1', status: 'offline' }),
          liveState({ cameraId: 'cam-2', deviceId: 'device-1', status: 'offline' }),
          liveState({ cameraId: 'cam-3', deviceId: 'device-1', status: 'offline' }),
          liveState({ cameraId: 'cam-4', deviceId: 'device-2' }),
          liveState({ cameraId: 'cam-5', deviceId: 'device-2' }),
          liveState({ cameraId: 'cam-6', deviceId: 'device-2' }),
        ],
      },
      cameras: {},
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    const created = createCalls(send);
    expect(created).toHaveLength(1);
    expect(created[0][1].body).toEqual(expect.objectContaining({ cameraId: 'cam-1' }));
    expect(created[0][1].body).not.toHaveProperty('agentId');
    expect(created[0][1].body).not.toHaveProperty('siteId');
    expect(created[0][1].body.payload.message).toBe(
      '3 of 3 cameras have sent no video for over 1 hour.',
    );
  });

  it('falls back to one tenant-wide group when a camera has neither site nor connector', async () => {
    const { run, send } = fixture({
      states: {
        'tenant-a': [
          liveState({ cameraId: 'cam-1', agentId: '', deviceId: '', status: 'offline' }),
          liveState({ cameraId: 'cam-2', agentId: '', deviceId: '', status: 'offline' }),
        ],
      },
      cameras: {},
    });

    await run(T0);
    await run(T0 + DWELL_MS);

    const created = createCalls(send);
    expect(created).toHaveLength(1);
    expect(created[0][1].body).toEqual(
      expect.objectContaining({ id: `cameras-offline:__unassigned__:${T0}` }),
    );
    expect(created[0][1].body).not.toHaveProperty('siteId');
    expect(created[0][1].body).not.toHaveProperty('agentId');
  });

  it('restarts the dwell when the clock steps backwards instead of delaying by the whole skew', async () => {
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
    const steppedBackTo = T0 - 600000;
    await run(steppedBackTo);

    await run(steppedBackTo + DWELL_MS - 1);
    expect(createCalls(send)).toHaveLength(0);

    await run(steppedBackTo + DWELL_MS);
    expect(createCalls(send)).toHaveLength(1);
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

    expect(createCalls(send)).toHaveLength(0);
  });

  it('still raises the alert for a tenant that has never configured this alert type', async () => {
    // Live tenants were provisioned before the taxonomy entry existed, so the
    // rule would ship dead on all of them if a missing row meant silence.
    const { run, send } = fixture({
      alertType: null,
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

    const created = createCalls(send);
    expect(created).toHaveLength(1);
    expect(created[0][1].body).toEqual(
      expect.objectContaining({
        type: 'cameras_offline',
        category: 'operational',
        severity: 'high',
      }),
    );
    expect(created[0][1].body.payload.camerasOffline).toEqual(
      expect.objectContaining({ thresholdPercent: 50 }),
    );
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
    const created = createCalls(send);
    expect(created).toHaveLength(1);
    expect(created[0][1]).toEqual(expect.objectContaining({ tenantId: 'tenant-a' }));
    expect(created[0][1].body.payload.message).toBe(
      '2 of 2 cameras have sent no video for over 1 hour.',
    );
  });
});
