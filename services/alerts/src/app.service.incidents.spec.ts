import { AppService } from './app.service';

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
    expect(closeStaleIncidents).toHaveBeenCalledWith('tenant-a', now);
    expect(storeAlertIncidentLink).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a' }),
      'incident-a',
      true,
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
});
