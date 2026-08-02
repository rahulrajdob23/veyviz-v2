/* eslint-disable @typescript-eslint/no-explicit-any */
import { Observable, of } from 'rxjs';
import { PublishTicketWatchService } from './publish-ticket-watch.service';

const REFUSAL_DWELL_MS = 900_000;
const SILENCE_MS = 900_000;
const LEASE_MS = 30_000;
const EPISODE_TTL_MS = 86_400_000;
const T0 = 1_800_000_000_000;

function query<T>(value: T) {
  return {
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
}

function matches(doc: any, filter: any, keyed: readonly string[]): boolean {
  for (const [field, condition] of Object.entries<any>(filter)) {
    if (keyed.includes(field)) continue;
    if (field === '$or') {
      if (!(condition as any[]).some((clause) => matches(doc, clause, keyed))) return false;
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

function applyUpdate(doc: any, update: any) {
  Object.assign(doc, update.$set ?? {});
  for (const field of Object.keys(update.$unset ?? {})) delete doc[field];
  for (const [field, value] of Object.entries<any>(update.$min ?? {})) {
    // `$min` on an absent field sets it, on a present one only ever moves it
    // earlier. That is what keeps a run of refusals anchored to its first one.
    if (doc[field] === undefined || value < doc[field]) doc[field] = value;
  }
}

/**
 * Stands in for `publish_ticket_states` with a real Map. "A run of refusals keeps
 * its start", "a grant clears the run" and "the site has not asked since" are all
 * claims about state that survives between requests, and a mock returning a canned
 * document would pass every one of them without the rule working.
 */
function makeStateModel(seed: any[] = []) {
  const docs = new Map<string, any>();
  const keyOf = (filter: any) => `${filter.tenantId}::${filter.agentId}`;
  for (const row of seed) docs.set(keyOf(row), { ...row });
  return {
    docs,
    distinct: jest.fn(() => query([...new Set([...docs.values()].map((row) => row.tenantId))])),
    find: jest.fn((filter: any) =>
      query([...docs.values()].filter((row) => row.tenantId === filter.tenantId)),
    ),
    updateOne: jest.fn((filter: any, update: any, options?: any) => {
      const key = keyOf(filter);
      let doc = docs.get(key);
      if (!doc) {
        if (!options?.upsert) return query({ acknowledged: true, modifiedCount: 0 });
        doc = { tenantId: filter.tenantId, agentId: filter.agentId };
        docs.set(key, doc);
      }
      applyUpdate(doc, update);
      return query({ acknowledged: true, modifiedCount: 1 });
    }),
  };
}

function makeEpisodeModel() {
  const docs = new Map<string, any>();
  const keyed = ['tenantId', 'groupKey'] as const;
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
      } else if (!matches(doc, filter, keyed)) {
        // The conditional claim: a filter that no longer matches the stored row
        // matches nothing, which is the whole mutual exclusion mechanism.
        return query(null);
      }
      applyUpdate(doc, update);
      return query({ ...doc });
    }),
    updateOne: jest.fn((filter: any, update: any) => {
      const doc = docs.get(keyOf(filter));
      if (!doc || !matches(doc, filter, keyed)) {
        return query({ acknowledged: true, modifiedCount: 0 });
      }
      applyUpdate(doc, update);
      return query({ acknowledged: true, modifiedCount: 1 });
    }),
    deleteOne: jest.fn((filter: any) => {
      docs.delete(keyOf(filter));
      return query({ deletedCount: 1 });
    }),
    deleteMany: jest.fn((filter: any) => {
      for (const [key, doc] of [...docs]) {
        if (doc.tenantId !== filter.tenantId) continue;
        if (Number(doc.updatedAt ?? 0) >= Number(filter.updatedAt.$lt)) continue;
        docs.delete(key);
      }
      return query({ deletedCount: 0 });
    }),
  };
}

function camera(id: string, siteId: string, tenantId = 'tenant-a') {
  return { tenantId, id, agentId: 'agent-1', cameraId: id, siteId, name: id };
}

const MANAGED_ENV_KEYS = [
  'INTERNAL_SERVICE_TOKEN',
  'PUBLISH_TICKET_ALERT_ENABLED',
  'PUBLISH_TICKET_ALERT_REFUSAL_DWELL_MS',
  'PUBLISH_TICKET_ALERT_SILENCE_MS',
  'PUBLISH_TICKET_ALERT_CLAIM_LEASE_MS',
  'PUBLISH_TICKET_ALERT_EPISODE_TTL_MS',
  'PUBLISH_TICKET_ALERT_TENANT_TIMEOUT_MS',
  'PUBLISH_TICKET_ALERT_TENANT_CONCURRENCY',
] as const;

describe('PublishTicketWatchService', () => {
  const previousEnv = Object.fromEntries(
    MANAGED_ENV_KEYS.map((key) => [key, process.env[key]]),
  ) as Record<string, string | undefined>;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    process.env.PUBLISH_TICKET_ALERT_ENABLED = 'true';
    process.env.PUBLISH_TICKET_ALERT_REFUSAL_DWELL_MS = String(REFUSAL_DWELL_MS);
    process.env.PUBLISH_TICKET_ALERT_SILENCE_MS = String(SILENCE_MS);
    process.env.PUBLISH_TICKET_ALERT_CLAIM_LEASE_MS = String(LEASE_MS);
    process.env.PUBLISH_TICKET_ALERT_EPISODE_TTL_MS = String(EPISODE_TTL_MS);
    delete process.env.PUBLISH_TICKET_ALERT_TENANT_TIMEOUT_MS;
    delete process.env.PUBLISH_TICKET_ALERT_TENANT_CONCURRENCY;
  });

  afterAll(() => {
    for (const key of MANAGED_ENV_KEYS) {
      if (previousEnv[key] === undefined) delete process.env[key];
      else process.env[key] = previousEnv[key];
    }
  });

  function fixture(options: {
    states?: any[];
    cameras?: Record<string, any[]>;
    alertTypes?: Record<string, unknown>[];
    hangingTenants?: string[];
    stateModel?: ReturnType<typeof makeStateModel>;
    episodeModel?: ReturnType<typeof makeEpisodeModel>;
  }) {
    const stateModel = options.stateModel ?? makeStateModel(options.states ?? []);
    const camerasByTenant = options.cameras ?? {};
    const cameraModel = {
      find: jest.fn((filter: any) => query(camerasByTenant[filter.tenantId] ?? [])),
    };
    const episodeModel = options.episodeModel ?? makeEpisodeModel();
    const listed = options.alertTypes ?? [];
    const hanging = new Set(options.hangingTenants ?? []);
    const send = jest.fn((pattern: any, payload: any) => {
      if (hanging.has(payload?.tenantId)) return new Observable<never>(() => undefined);
      return pattern.cmd === 'alert-types.list' ? of(listed) : of({ id: 'created-alert' });
    });
    const service = new PublishTicketWatchService(
      stateModel as never,
      cameraModel as never,
      episodeModel as never,
    );
    (service as any).alertsClient = { send };
    return { service, send, stateModel, cameraModel, episodeModel };
  }

  const createCalls = (send: any) =>
    (send.mock.calls as any[][]).filter(([pattern]) => pattern.cmd === 'alerts.create');

  const state = (overrides: Record<string, unknown>) => ({
    tenantId: 'tenant-a',
    agentId: 'agent-1',
    deviceId: 'device-1',
    cameraId: 'cam-1',
    lastOutcome: 'granted',
    lastRequestAt: T0,
    lastGrantedAt: T0,
    ...overrides,
  });

  const oneSite = { 'tenant-a': [camera('cam-1', 'site-1'), camera('cam-2', 'site-1')] };

  describe('recording an outcome', () => {
    it('anchors a run of refusals to the first refusal, not the latest one', async () => {
      // Without this the tenth refusal in a row resets the clock the first one
      // started, and a site refused for 36 hours never looks refused for more
      // than a minute — the alarm would never fire during the only event it
      // exists for.
      const { service, stateModel } = fixture({});

      await service.record({
        tenantId: 'tenant-a',
        agentId: 'agent-1',
        deviceId: 'device-1',
        cameraId: 'cam-1',
        outcome: 'refused',
        ts: T0,
      });
      await service.record({
        tenantId: 'tenant-a',
        agentId: 'agent-1',
        outcome: 'refused',
        ts: T0 + 600_000,
      });

      const [row] = [...stateModel.docs.values()];
      expect(row.refusedSince).toBe(T0);
      expect(row.lastRequestAt).toBe(T0 + 600_000);
    });

    it('clears the run the moment the hub answers again, granted or denied', async () => {
      // A deliberate "no" is the hub working. Leaving the run open through it
      // would report a healthy hub as refusing.
      const { service, stateModel } = fixture({});
      const base = { tenantId: 'tenant-a', agentId: 'agent-1' } as const;

      await service.record({ ...base, outcome: 'refused', ts: T0 });
      await service.record({ ...base, outcome: 'denied', ts: T0 + 60_000 });
      expect([...stateModel.docs.values()][0].refusedSince).toBeUndefined();

      await service.record({ ...base, outcome: 'refused', ts: T0 + 120_000 });
      await service.record({ ...base, outcome: 'granted', ts: T0 + 180_000 });
      const [row] = [...stateModel.docs.values()];
      expect(row.refusedSince).toBeUndefined();
      expect(row.lastGrantedAt).toBe(T0 + 180_000);
    });
  });

  it('raises nothing for a site the hub is answering normally', async () => {
    const { service, send, episodeModel } = fixture({
      states: [state({ lastRequestAt: T0 - 30_000, lastGrantedAt: T0 - 30_000 })],
      cameras: oneSite,
    });

    await service.evaluateOnce(T0);

    expect(createCalls(send)).toHaveLength(0);
    expect(episodeModel.docs.size).toBe(0);
  });

  it('raises nothing while a run of refusals is still short of the dwell', async () => {
    const { service, send } = fixture({
      states: [
        state({
          lastOutcome: 'refused',
          lastRequestAt: T0 - 60_000,
          refusedSince: T0 - REFUSAL_DWELL_MS + 1,
        }),
      ],
      cameras: oneSite,
    });

    await service.evaluateOnce(T0);

    expect(createCalls(send)).toHaveLength(0);
  });

  it('raises the alarm when the hub has refused a site without a break for long enough', async () => {
    const { service, send } = fixture({
      states: [
        state({
          lastOutcome: 'refused',
          lastRequestAt: T0 - 60_000,
          refusedSince: T0 - REFUSAL_DWELL_MS - 60_000,
        }),
      ],
      cameras: oneSite,
    });

    await service.evaluateOnce(T0);

    const [[, message]] = createCalls(send);
    expect(message).toEqual(
      expect.objectContaining({ tenantId: 'tenant-a', internalToken: 'test-token' }),
    );
    expect(message.body).toEqual(
      expect.objectContaining({
        cameraId: 'cam-1',
        type: 'video_publishing_blocked',
        category: 'operational',
        severity: 'critical',
      }),
    );
    expect(message.body.payload.videoPublishingBlocked).toMatchObject({
      reason: 'refused',
      siteId: 'site-1',
      agentIds: ['agent-1'],
    });
    // Written for a person, not an engineer: the hub is at fault, not the site.
    expect(message.body.payload.message).toContain('refused permission to send video');
  });

  it('raises the alarm for a site that has gone quiet, which no count of refusals can see', async () => {
    // The truer detector. A site that cannot reach the hub at all never lands a
    // request, so it produces no refusals to count and the refusal detector
    // stays quiet for exactly the site that is worst off.
    const { service, send } = fixture({
      states: [state({ lastRequestAt: T0 - SILENCE_MS - 60_000 })],
      cameras: oneSite,
    });

    await service.evaluateOnce(T0);

    const [[, message]] = createCalls(send);
    expect(message.body.payload.videoPublishingBlocked).toMatchObject({
      reason: 'silent',
      siteId: 'site-1',
    });
    expect(message.body.payload.message).toContain('can no longer reach the hub');
  });

  it('calls a site that went quiet mid-refusal silent, not refused', async () => {
    // A stale `refusedSince` from just before the site went dark would otherwise
    // point the operator at the hub when it is the site's link that is down.
    const { service, send } = fixture({
      states: [
        state({
          lastOutcome: 'refused',
          lastRequestAt: T0 - SILENCE_MS - 60_000,
          refusedSince: T0 - SILENCE_MS - 120_000,
        }),
      ],
      cameras: oneSite,
    });

    await service.evaluateOnce(T0);

    const [[, message]] = createCalls(send);
    expect(message.body.payload.videoPublishingBlocked.reason).toBe('silent');
  });

  it('leaves a site alone while one of its agents is still being answered', async () => {
    const { service, send } = fixture({
      states: [
        state({
          agentId: 'agent-1',
          cameraId: 'cam-1',
          lastOutcome: 'refused',
          lastRequestAt: T0 - 60_000,
          refusedSince: T0 - REFUSAL_DWELL_MS - 60_000,
        }),
        state({ agentId: 'agent-2', cameraId: 'cam-2', lastRequestAt: T0 - 30_000 }),
      ],
      cameras: oneSite,
    });

    await service.evaluateOnce(T0);

    expect(createCalls(send)).toHaveLength(0);
  });

  it('sends once per episode however long the outage runs, and re-arms once it clears', async () => {
    const stateModel = makeStateModel([state({ lastRequestAt: T0 - SILENCE_MS - 60_000 })]);
    const { service, send } = fixture({ stateModel, cameras: oneSite });

    await service.evaluateOnce(T0);
    await service.evaluateOnce(T0 + 3_600_000);
    expect(createCalls(send)).toHaveLength(1);

    // The site starts asking again, then falls over a second time.
    await service.record({
      tenantId: 'tenant-a',
      agentId: 'agent-1',
      cameraId: 'cam-1',
      outcome: 'granted',
      ts: T0 + 3_700_000,
    });
    await service.evaluateOnce(T0 + 3_700_000);
    await service.evaluateOnce(T0 + 3_700_000 + SILENCE_MS + 1);
    expect(createCalls(send)).toHaveLength(2);
  });

  it('raises nothing for a site whose cameras have left the registry', async () => {
    // Decommissioning a site must not leave a permanent silence alarm nobody can
    // clear: the row lingers because nothing deletes it, so the registry, not
    // the row's age, is what says the site is gone.
    const { service, send } = fixture({
      states: [state({ lastRequestAt: T0 - SILENCE_MS - 60_000 })],
      cameras: { 'tenant-a': [camera('cam-9', 'site-9')] },
    });

    await service.evaluateOnce(T0);

    expect(createCalls(send)).toHaveLength(0);
  });

  it('retakes a claim whose lease has run out, so a pod killed mid-send does not silence the site', async () => {
    const { service, send, episodeModel } = fixture({
      states: [state({ lastRequestAt: T0 - SILENCE_MS - 60_000 })],
      cameras: oneSite,
    });

    // The send goes the way a SIGKILL does: the claim is taken and nothing ever
    // comes back, and the pod never gets the chance to hand it back.
    process.env.PUBLISH_TICKET_ALERT_TENANT_TIMEOUT_MS = '20';
    (service as any).sendAlert = jest.fn(() => new Promise(() => undefined));
    await service.evaluateOnce(T0);
    delete process.env.PUBLISH_TICKET_ALERT_TENANT_TIMEOUT_MS;
    expect(createCalls(send)).toHaveLength(0);
    const [held] = [...episodeModel.docs.values()];
    expect(held.claimToken).toEqual(expect.any(String));
    expect(held.alertedAt).toBeUndefined();

    delete (service as any).sendAlert;
    // Still inside the lease: another replica must find nothing to take.
    await service.evaluateOnce(T0 + LEASE_MS - 1);
    expect(createCalls(send)).toHaveLength(0);

    // Past it: the next poll retakes the claim and the alert goes out.
    await service.evaluateOnce(T0 + LEASE_MS + 1);
    expect(createCalls(send)).toHaveLength(1);
  });

  it('sends exactly once when two replicas evaluate the same episode at the same moment', async () => {
    // Analytics declares no replica count but its HPA goes to six, so two pods
    // really can hold the same tick.
    const rows = [state({ lastRequestAt: T0 - SILENCE_MS - 60_000 })];
    const episodeModel = makeEpisodeModel();
    const first = fixture({ states: rows, cameras: oneSite, episodeModel });
    const second = fixture({ states: rows, cameras: oneSite, episodeModel });

    await Promise.all([first.service.evaluateOnce(T0), second.service.evaluateOnce(T0)]);

    expect(createCalls(first.send).length + createCalls(second.send).length).toBe(1);
  });

  it('evaluates a later tenant even when an earlier one never answers', async () => {
    process.env.PUBLISH_TICKET_ALERT_TENANT_TIMEOUT_MS = '50';
    process.env.PUBLISH_TICKET_ALERT_TENANT_CONCURRENCY = '1';
    const { service, send } = fixture({
      states: [
        state({ tenantId: 'tenant-slow', lastRequestAt: T0 - SILENCE_MS - 60_000 }),
        state({
          tenantId: 'tenant-b',
          cameraId: 'b-cam-1',
          lastRequestAt: T0 - SILENCE_MS - 60_000,
        }),
      ],
      cameras: {
        'tenant-slow': [camera('cam-1', 'site-slow', 'tenant-slow')],
        'tenant-b': [camera('b-cam-1', 'site-b', 'tenant-b')],
      },
      hangingTenants: ['tenant-slow'],
    });

    await service.evaluateOnce(T0);

    const created = createCalls(send);
    expect(created).toHaveLength(1);
    expect(created[0][1].tenantId).toBe('tenant-b');
  });

  it('gives a site with its own alert-type row that row, not the tenant-wide one', async () => {
    const { service, send } = fixture({
      states: [
        state({ agentId: 'agent-1', cameraId: 'cam-1', lastRequestAt: T0 - SILENCE_MS - 1 }),
        state({ agentId: 'agent-2', cameraId: 'cam-3', lastRequestAt: T0 - SILENCE_MS - 1 }),
      ],
      cameras: {
        'tenant-a': [camera('cam-1', 'site-1'), camera('cam-3', 'site-3')],
      },
      alertTypes: [
        {
          key: 'video_publishing_blocked',
          category: 'operational',
          defaultSeverity: 'medium',
          enabled: true,
        },
        {
          key: 'video_publishing_blocked',
          category: 'operational',
          defaultSeverity: 'high',
          enabled: true,
          scope: { siteIds: ['site-1'] },
        },
      ],
    });

    await service.evaluateOnce(T0);

    const created = createCalls(send);
    expect(created).toHaveLength(2);
    const bySite = Object.fromEntries(
      created.map(([, message]) => [
        message.body.payload.videoPublishingBlocked.siteId,
        message.body.severity,
      ]),
    );
    expect(bySite).toEqual({ 'site-1': 'high', 'site-3': 'medium' });
  });

  it('silences only the site whose own alert-type row is switched off', async () => {
    const { service, send } = fixture({
      states: [
        state({ agentId: 'agent-1', cameraId: 'cam-1', lastRequestAt: T0 - SILENCE_MS - 1 }),
        state({ agentId: 'agent-2', cameraId: 'cam-3', lastRequestAt: T0 - SILENCE_MS - 1 }),
      ],
      cameras: {
        'tenant-a': [camera('cam-1', 'site-1'), camera('cam-3', 'site-3')],
      },
      alertTypes: [
        { key: 'video_publishing_blocked', defaultSeverity: 'high', enabled: true },
        { key: 'video_publishing_blocked', enabled: false, scope: { siteIds: ['site-1'] } },
      ],
    });

    await service.evaluateOnce(T0);

    const created = createCalls(send);
    expect(created).toHaveLength(1);
    expect(created[0][1].body.payload.videoPublishingBlocked.siteId).toBe('site-3');
  });

  it('still raises for a tenant that has never configured this alert type', async () => {
    // Today that is every tenant: the shared taxonomy does not carry
    // `video_publishing_blocked` yet, so without the shipped fallback the rule
    // would ship dead everywhere.
    const { service, send } = fixture({
      states: [state({ lastRequestAt: T0 - SILENCE_MS - 60_000 })],
      cameras: oneSite,
      alertTypes: [],
    });

    await service.evaluateOnce(T0);

    expect(createCalls(send)).toHaveLength(1);
  });

  it('never mixes two tenants into one site group', async () => {
    const { service, send } = fixture({
      states: [
        state({ lastRequestAt: T0 - SILENCE_MS - 1 }),
        state({ tenantId: 'tenant-b', lastRequestAt: T0 - SILENCE_MS - 1 }),
      ],
      cameras: {
        'tenant-a': [camera('cam-1', 'site-1')],
        'tenant-b': [camera('cam-1', 'site-1', 'tenant-b')],
      },
    });

    await service.evaluateOnce(T0);

    const tenants = createCalls(send).map(([, message]) => message.tenantId);
    expect(tenants.sort()).toEqual(['tenant-a', 'tenant-b']);
  });

  it('does not start a second pass on top of one that is still running', async () => {
    // A pass that overruns its interval used to start another on top of itself,
    // so a slow tenant did not just delay the tick, it multiplied the passes
    // fighting over it.
    const { service } = fixture({ states: [state({})], cameras: oneSite });
    let running = 0;
    let peak = 0;
    (service as any).evaluateOnce = jest.fn(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running -= 1;
    });

    await Promise.all([service.runScheduledPass(T0), service.runScheduledPass(T0)]);

    expect(peak).toBe(1);
  });
});
