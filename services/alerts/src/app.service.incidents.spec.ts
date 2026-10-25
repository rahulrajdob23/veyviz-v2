import { AppService } from './app.service';

describe('AppService configurable ordinary incident quiet period', () => {
  const original = process.env.ALERTS_INCIDENT_QUIET_PERIOD_MS;
  beforeEach(() => { delete process.env.ALERTS_INCIDENT_QUIET_PERIOD_MS; });
  afterEach(() => {
    if (original === undefined) delete process.env.ALERTS_INCIDENT_QUIET_PERIOD_MS;
    else process.env.ALERTS_INCIDENT_QUIET_PERIOD_MS = original;
    jest.restoreAllMocks();
  });
  it('defaults to 120000 and validates/caches exactly one value per service', () => {
    expect((Object.create(AppService.prototype) as any).incidentQuietPeriodMs).toBe(120_000);
    process.env.ALERTS_INCIDENT_QUIET_PERIOD_MS = '2000';
    const service = Object.create(AppService.prototype) as any;
    expect(service.incidentQuietPeriodMs).toBe(2000);
    process.env.ALERTS_INCIDENT_QUIET_PERIOD_MS = '3000';
    expect(service.incidentQuietPeriodMs).toBe(2000);
  });
  it.each(['', '0', '-1', '1.5', ' 2000 ', 'invalid', 'Infinity', '9007199254740992'])
  ('rejects invalid configured milliseconds %p', value => {
    process.env.ALERTS_INCIDENT_QUIET_PERIOD_MS = value;
    expect(() => (Object.create(AppService.prototype) as any).incidentQuietPeriodMs)
      .toThrow('ALERTS_INCIDENT_QUIET_PERIOD_MS must be a positive safe integer');
  });
  it.each([[1000, 'active'], [2000, 'active'], [2001, 'closed']])
  ('treats ordinary silence of %pms as %s without changing operator triage', (gap, status) => {
    process.env.ALERTS_INCIDENT_QUIET_PERIOD_MS = '2000';
    const service = Object.create(AppService.prototype) as any;
    for (const triageStatus of ['new', 'acknowledged', 'resolved']) {
      const row = { status: 'active', triageStatus, lastSeenAt: 10_000 - Number(gap) };
      expect(service.incidentStatusAt(row, 10_000)).toBe(status);
      expect(row.triageStatus).toBe(triageStatus);
    }
    expect(service.incidentStatusAt({ status: 'active', lifecycle: 'rule_episode', lastSeenAt: 0 }, 10_000)).toBe('active');
    expect(service.incidentStatusAt({ status: 'closed', lifecycle: 'rule_episode', lastSeenAt: 10_000 }, 10_000)).toBe('closed');
  });
  it('expires only ordinary activity and uses the same inclusive threshold for camera counts', async () => {
    process.env.ALERTS_INCIDENT_QUIET_PERIOD_MS = '2000';
    jest.spyOn(Date, 'now').mockReturnValue(10_000);
    const updateMany = jest.fn(() => ({ exec: async () => ({}) }));
    const find = jest.fn(() => ({ select: () => ({ lean: () => ({ exec: async () => [] }) }) }));
    const service = Object.assign(Object.create(AppService.prototype), { incidentModel: { updateMany, find } }) as any;
    await service.closeStaleIncidents('tenant-a', 10_000);
    expect(updateMany).toHaveBeenCalledWith({ tenantId: 'tenant-a', status: 'active',
      lifecycle: { $ne: 'rule_episode' }, lastSeenAt: { $lt: 8000 } },
      { $set: { status: 'closed', closedAt: 10_000 } });
    const counts = await service.incidentCountsByCamera('tenant-a', [{ cameraId: 'camera-a', dayStart: 0 }]);
    expect(counts.quietPeriodMs).toBe(2000);
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ $or: [
      { lifecycle: 'rule_episode' }, { lastSeenAt: { $gte: 8000 } },
    ] }));
  });
});

describe('AppService incidentCountsByCamera', () => {
  afterEach(() => jest.restoreAllMocks());

  it('counts only active incidents seen during each camera site day', async () => {
    const now = Date.parse('2026-09-28T08:00:00.000Z');
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const find = jest.fn(() => ({
      select: jest.fn(() => ({
        lean: jest.fn(() => ({
          exec: jest.fn().mockResolvedValue([
            { cameraId: 'cam-a', lastSeenAt: now - 30_000 },
            { cameraId: 'cam-a', lastSeenAt: now - 90_000 },
            { cameraId: 'cam-b', lastSeenAt: now - 30_000 },
          ]),
        })),
      })),
    }));
    const updateMany = jest.fn(() => ({
      exec: jest.fn().mockResolvedValue({}),
    }));
    const service = Object.create(AppService.prototype) as AppService;
    (service as any).incidentModel = { find, updateMany };

    const result = await service.incidentCountsByCamera('tenant-a', [
      { cameraId: 'cam-a', dayStart: now - 60_000 },
      { cameraId: 'cam-b', dayStart: now + 1 },
      { cameraId: 'cam-c', dayStart: now - 60_000 },
    ]);

    expect(result.counts).toEqual([
      { cameraId: 'cam-a', count: 1 },
      { cameraId: 'cam-b', count: 0 },
      { cameraId: 'cam-c', count: 0 },
    ]);
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', status: 'active' }),
    );
    expect(result.quietPeriodMs).toBe(120_000);
  });

  it('repairs the alert-to-incident link when an event is delivered again', async () => {
    const now = Date.parse('2026-09-28T08:00:00.000Z');
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const incident = {
      id: 'incident-a',
      status: 'active',
      severity: 'high',
      summary: 'Restricted zone presence',
      firstSeenAt: now - 30_000,
      lastSeenAt: now - 10_000,
      detectionCount: 2,
      lastNotificationEventId: 'event-a',
      sourceEventIds: ['event-a', 'event-b'],
    };
    const findOne = jest.fn(() => ({
      lean: () => ({ exec: jest.fn().mockResolvedValue(incident) }),
    }));
    const service = Object.create(AppService.prototype) as AppService;
    (service as any).incidentModel = { findOne };
    const closeStaleIncidents = jest.fn();
    const storeAlertIncidentLink = jest.fn();
    (service as any).closeStaleIncidents = closeStaleIncidents;
    (service as any).storeAlertIncidentLink = storeAlertIncidentLink;

    const result = await (service as any).linkAlertToIncident(
      {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        cameraId: 'camera-a',
        type: 'ai_rule_restricted_presence',
        severity: 'high',
        ts: now - 10_000,
      },
      'event-a',
      {},
    );

    expect(result).toMatchObject({
      id: 'incident-a',
      detectionCount: 2,
      shouldNotify: true,
    });
    expect(closeStaleIncidents).toHaveBeenCalledWith(
      'tenant-a',
      now,
      undefined,
    );
    expect(storeAlertIncidentLink).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a' }),
      'event-a',
      'incident-a',
      true,
      undefined,
    );
  });

  it('retries a concurrent active-key opener and journals the winning incident link', async () => {
    const now = Date.parse('2026-09-28T08:00:00.000Z');
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const duplicateKey = Object.assign(new Error('active incident key race'), {
      code: 11000,
    });
    const winner = {
      id: 'incident-winner',
      status: 'active',
      severity: 'high',
      summary: 'Restricted zone presence',
      firstSeenAt: now - 1_000,
      lastSeenAt: now - 500,
      detectionCount: 1,
      lastNotificationEventId: 'event-race',
    };
    const query = (value: unknown) => {
      const chain: any = {
        session: jest.fn().mockReturnThis(),
        sort: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn(async () => value),
      };
      return chain;
    };
    const findOne = jest
      .fn()
      .mockReturnValueOnce(query(null))
      .mockReturnValueOnce(query(null))
      .mockReturnValueOnce(query(winner));
    const save = jest.fn().mockRejectedValueOnce(duplicateKey);
    class IncidentModel {
      id: string;
      save = save;
      constructor(value: { id: string }) {
        this.id = value.id;
      }
      static findOne = findOne;
      static updateMany = jest.fn(() => query({}));
    }
    const sessions = [
      {
        withTransaction: jest.fn(async (operation: () => Promise<unknown>) =>
          operation(),
        ),
        endSession: jest.fn(async () => undefined),
      },
      {
        withTransaction: jest.fn(async (operation: () => Promise<unknown>) =>
          operation(),
        ),
        endSession: jest.fn(async () => undefined),
      },
    ];
    const updateOne = jest.fn(() => query({}));
    const appendInSession = jest.fn(async (_input: unknown) => ({
      created: true,
      event: { revision: 1 },
    }));
    const service = Object.create(AppService.prototype) as AppService;
    (service as any).incidentModel = IncidentModel;
    (service as any).alertModel = {
      db: { startSession: jest.fn(async () => sessions.shift()) },
      updateOne,
    };
    (service as any).incidentJournal = { appendInSession };

    const result = await (service as any).linkAlertToIncident(
      {
        tenantId: 'tenant-a',
        dedupeKey: 'dedupe-a',
        siteId: 'site-a',
        cameraId: 'camera-a',
        type: 'ai_rule_restricted_presence',
        severity: 'high',
        ts: now - 500,
      },
      'event-race',
      {},
    );

    expect(result).toMatchObject({ id: 'incident-winner', shouldNotify: true });
    expect(findOne).toHaveBeenCalledTimes(3);
    expect(save).toHaveBeenCalledTimes(1);
    expect(appendInSession).toHaveBeenCalledTimes(1);
    expect(appendInSession.mock.calls[0][0]).toMatchObject({
      tenantId: 'tenant-a',
      sourceEventId: 'event-race',
      incidentId: 'incident-winner',
    });
    expect(updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', dedupeKey: 'dedupe-a' },
      {
        $set: expect.objectContaining({
          incidentId: 'incident-winner',
          incidentJournalRevision: 1,
        }),
      },
      { session: expect.anything() },
    );
  });

  it('uses the current stored last-seen time when a late event updates status', async () => {
    const now = Date.parse('2026-09-28T08:00:00.000Z');
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const existing = {
      _id: 'mongo-incident-a',
      id: 'incident-a',
      status: 'active',
      severity: 'high',
      severityRank: 2,
      firstSeenAt: now - 200_000,
      lastSeenAt: now - 121_000,
      detectionCount: 2,
      sourceEventIds: [],
    };
    const findOne = jest
      .fn()
      .mockReturnValueOnce({ lean: () => ({ exec: async () => null }) })
      .mockReturnValueOnce({
        sort: () => ({ lean: () => ({ exec: async () => existing }) }),
      });
    let updatePipeline: Record<string, any>[] | undefined;
    const findOneAndUpdate = jest.fn((_filter, pipeline) => {
      updatePipeline = pipeline;
      return { lean: () => ({ exec: async () => ({ ...existing }) }) };
    });
    const service = Object.create(AppService.prototype) as AppService;
    (service as any).incidentModel = { findOne, findOneAndUpdate };
    (service as any).alertModel = {
      updateOne: () => ({ exec: async () => ({}) }),
    };
    (service as any).closeStaleIncidents = jest.fn();

    await (service as any).linkAlertToIncident(
      {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        cameraId: 'camera-a',
        type: 'ai_rule_restricted_presence',
        severity: 'low',
        ts: now - 150_000,
        dedupeKey: 'event-late',
      },
      'event-late',
      {},
    );

    const set = updatePipeline?.[0]?.$set;
    expect(set?.lastSeenAt).toEqual({
      $max: [{ $ifNull: ['$lastSeenAt', now - 150_000] }, now - 150_000],
    });
    expect(set?.status).toEqual({
      $cond: [{ $gte: [set.lastSeenAt, now - 120_000] }, 'active', 'closed'],
    });
    expect(set?.closedAt.$cond[1]).toBe('$$REMOVE');
  });

  it('keeps matching an incident by its latest detection after it lasts over two minutes', async () => {
    const now = Date.parse('2026-09-28T08:00:00.000Z');
    const eventTs = now - 10_000;
    jest.spyOn(Date, 'now').mockReturnValue(now);
    const existing = {
      _id: 'mongo-incident-a',
      id: 'incident-a',
      status: 'active',
      severity: 'high',
      severityRank: 3,
      summary: 'Restricted zone presence',
      firstSeenAt: now - 300_000,
      lastSeenAt: now - 60_000,
      detectionCount: 2,
      sourceEventIds: [],
    };
    let matchFilter: Record<string, any> | undefined;
    const findOne = jest.fn((filter: Record<string, any>) => {
      if (filter.sourceEventIds) {
        return { lean: () => ({ exec: async () => null }) };
      }
      matchFilter = filter;
      return {
        sort: () => ({ lean: () => ({ exec: async () => existing }) }),
      };
    });
    const updated = {
      ...existing,
      lastSeenAt: eventTs,
      detectionCount: 3,
      sourceEventIds: ['event-c'],
    };
    const service = Object.create(AppService.prototype) as AppService;
    (service as any).incidentModel = {
      findOne,
      findOneAndUpdate: () => ({ lean: () => ({ exec: async () => updated }) }),
    };
    (service as any).closeStaleIncidents = jest.fn();
    (service as any).storeAlertIncidentLink = jest.fn();

    await (service as any).linkAlertToIncident(
      {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        cameraId: 'camera-a',
        type: 'ai_rule_restricted_presence',
        severity: 'low',
        ts: eventTs,
      },
      'event-c',
      {},
    );

    expect(matchFilter?.lastSeenAt).toEqual({
      $gte: eventTs - 120_000,
      $lte: eventTs + 120_000,
    });
    expect(matchFilter).not.toHaveProperty('firstSeenAt');
  });

  it('reports total, linked, and pending counts without writing during a dry run', async () => {
    const countDocuments = jest.fn((filter: Record<string, unknown>) => ({
      exec: jest.fn().mockResolvedValue('$or' in filter ? 2 : 5),
    }));
    const find = jest.fn();
    const service = Object.create(AppService.prototype) as AppService;
    (service as any).alertModel = { countDocuments, find };

    const result = await (service as any).backfillIncidentReadModel(
      'tenant-a',
      { dryRun: true },
    );

    expect(result).toEqual({
      tenantId: 'tenant-a',
      dryRun: true,
      total: 5,
      linked: 3,
      pending: 2,
      processed: 0,
    });
    expect(countDocuments).toHaveBeenCalledTimes(2);
    expect(find).not.toHaveBeenCalled();
  });

  it('backfills a tenant in timestamp order without sending notifications', async () => {
    const alerts = [
      {
        _id: { toString: () => 'event-a' },
        id: 'event-a',
        tenantId: 'tenant-a',
        ts: 100,
        payload: {},
      },
      {
        _id: { toString: () => 'event-b' },
        id: 'event-b',
        tenantId: 'tenant-a',
        ts: 200,
        payload: {},
      },
    ];
    const batches: (typeof alerts)[] = [alerts, []];
    const exec = jest
      .fn()
      .mockImplementation(() => Promise.resolve(batches.shift() ?? []));
    const find = jest.fn(() => ({
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec,
    }));
    const counts = [2, 2, 0];
    const countDocuments = jest.fn(() => ({
      exec: jest.fn().mockImplementation(() => Promise.resolve(counts.shift())),
    }));
    const service = Object.create(AppService.prototype) as AppService;
    (service as any).alertModel = { find, countDocuments };
    const linkAlertToIncident = jest
      .fn()
      .mockResolvedValue({ id: 'incident-a' });
    (service as any).linkAlertToIncident = linkAlertToIncident;

    const result = await (service as any).backfillIncidentReadModel(
      'tenant-a',
      { dryRun: false, batchSize: 2 },
    );

    expect(result).toEqual({
      tenantId: 'tenant-a',
      dryRun: false,
      total: 2,
      linked: 0,
      pending: 2,
      processed: 2,
      remaining: 0,
    });
    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a' }),
    );
    expect(linkAlertToIncident).toHaveBeenNthCalledWith(
      1,
      alerts[0],
      'event-a',
      {},
      { suppressNotifications: true },
    );
    expect(linkAlertToIncident).toHaveBeenNthCalledWith(
      2,
      alerts[1],
      'event-b',
      {},
      { suppressNotifications: true },
    );
  });

  it('repairs already-linked legacy alerts with a journal event atomically', async () => {
    const alert = {
      id: 'event-legacy',
      tenantId: 'tenant-a',
      incidentId: 'incident-legacy',
      incidentNotification: true,
      ts: 100,
      cameraId: 'camera-a',
      type: 'queue_threshold',
      category: 'operational',
      severity: 'high',
      payload: {},
    };
    const batches: (typeof alert)[][] = [[alert], []];
    const exec = jest
      .fn()
      .mockImplementation(() => Promise.resolve(batches.shift() ?? []));
    const find = jest.fn(() => ({
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec,
    }));
    const counts = [1, 1, 0];
    const countDocuments = jest.fn(() => ({
      exec: jest.fn().mockImplementation(() => Promise.resolve(counts.shift())),
    }));
    const session = {
      withTransaction: jest.fn(async (operation: () => Promise<unknown>) =>
        operation(),
      ),
      endSession: jest.fn(async () => undefined),
    };
    const updateOne = jest.fn(() => ({
      exec: jest.fn().mockResolvedValue({}),
    }));
    const appendInSession = jest.fn(async (_input: unknown) => ({
      created: true,
      event: { revision: 42 },
    }));
    const service = Object.create(AppService.prototype) as AppService;
    (service as any).alertModel = {
      db: { startSession: jest.fn(async () => session) },
      find,
      countDocuments,
      updateOne,
    };
    (service as any).incidentJournal = { appendInSession };

    const result = await (service as any).backfillIncidentReadModel(
      'tenant-a',
      { dryRun: false },
    );

    expect(result).toMatchObject({ processed: 1, remaining: 0 });
    expect(session.withTransaction).toHaveBeenCalledTimes(1);
    expect(appendInSession).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceEventId: 'event-legacy',
        incidentId: 'incident-legacy',
      }),
      session,
    );
    expect(updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a' }),
      { $set: expect.objectContaining({ incidentJournalRevision: 42 }) },
      { session },
    );
  });

  it('reports legacy coverage on the initial page and pins later pages to its cursor', async () => {
    const countExec = jest.fn().mockResolvedValue(2);
    const countDocuments = jest.fn(() => ({ exec: countExec }));
    const page = {
      events: [],
      afterRevision: 0,
      nextCursor: 0,
      highWatermark: 4,
      retainedFromRevision: 1,
      hasMore: false,
      resetRequired: false,
    };
    const readPage = jest.fn().mockResolvedValue(page);
    const service = Object.create(AppService.prototype) as AppService;
    (service as any).alertModel = { countDocuments };
    (service as any).incidentJournal = { readPage };

    const first = await (service as any).readIncidentJournalPage(
      ' tenant-a ',
      0,
      100,
    );
    const next = await (service as any).readIncidentJournalPage(
      'tenant-a',
      2,
      100,
      4,
    );

    expect(first.baselineComplete).toBe(false);
    expect(next).not.toHaveProperty('baselineComplete');
    expect(countDocuments).toHaveBeenCalledTimes(1);
    expect(countDocuments).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      $or: [
        { incidentJournalRevision: { $exists: false } },
        { incidentJournalRevision: null },
      ],
    });
    expect(readPage).toHaveBeenNthCalledWith(1, 'tenant-a', 0, 100, undefined);
    expect(readPage).toHaveBeenNthCalledWith(2, 'tenant-a', 2, 100, 4);
  });

  it('fails closed instead of linking incidents without production transaction support', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const findOne = jest.fn();
      const service = Object.create(AppService.prototype) as AppService;
      (service as any).alertModel = {};
      (service as any).incidentModel = { findOne };

      await expect(
        (service as any).linkAlertToIncident(
          {
            tenantId: 'tenant-a',
            dedupeKey: 'dedupe-a',
            cameraId: 'camera-a',
            type: 'queue_threshold',
            severity: 'high',
            ts: 100,
          },
          'event-a',
          {},
        ),
      ).rejects.toThrow('Mongo transactions are required');
      expect(findOne).not.toHaveBeenCalled();
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
  });
});
