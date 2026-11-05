import { BadRequestException } from '@nestjs/common';
import { AppService, type IncidentAnalyticsQuery } from './app.service';
import { AlertsDomainService } from './domains/alerts/alerts.service';

describe('Alerts-owned grouped incident analytics', () => {
  const query: IncidentAnalyticsQuery = {
    tenantId: 'tenant-a',
    cameraIds: ['camera-a'],
    from: 100,
    to: 200,
  };
  const aggregate = jest.fn();
  const service = Object.assign(Object.create(AppService.prototype), {
    alertModel: { aggregate },
  }) as AppService;

  beforeEach(() => aggregate.mockReset().mockResolvedValue([]));

  it('groups floor/category and zone/category by incident before counting, without the item limit', async () => {
    const byFloorCategory = [
      { floorId: 'floor-a', floorName: 'Floor A', category: 'operational', count: 74 },
      { floorId: 'floor-a', floorName: 'Floor A', category: 'suspicious', count: 3 },
    ];
    const byZoneCategory = [
      { zoneId: 'zone-a', zoneName: 'Zone A', category: 'operational', count: 74 },
    ];
    aggregate.mockResolvedValue([{ byFloorCategory, byZoneCategory, items: [] }]);
    expect(await service.incidentAnalytics(query)).toMatchObject({ byFloorCategory, byZoneCategory });
    const facets = aggregate.mock.calls[0][0].at(-1).$facet;
    for (const [facet, field] of [['byFloorCategory', 'floor'], ['byZoneCategory', 'zone']] as const) {
      expect(facets[facet][1].$group._id).toBe('$incidentId');
      expect(facets[facet][3].$group).toEqual({
        _id: {
          id: { $ifNull: [`$${field}Id`, 'unknown'] },
          category: { $ifNull: ['$category', 'unknown'] },
        },
        name: { $first: `$${field}Name` },
        count: { $sum: 1 },
      });
      expect(facets[facet]).toContainEqual({
        $project: {
          _id: 0,
          [`${field}Id`]: '$_id.id',
          [`${field}Name`]: '$name',
          category: '$_id.category',
          count: 1,
        },
      });
      expect(facets[facet].some((stage: object) => '$limit' in stage)).toBe(false);
    }
  });

  it('returns authoritative empty crossgroups when no incidents match', async () => {
    expect(await service.incidentAnalytics({ ...query, cameraIds: [] })).toMatchObject({
      byFloorCategory: [],
      byZoneCategory: [],
    });
    expect(aggregate.mock.calls[0][0][0].$match.cameraId).toEqual({ $in: [] });
  });

  it('counts a group of 74 detections as one incident and 74 detections', async () => {
    // Mongo's facet result: the pipeline shape below pins the real grouping operation.
    aggregate.mockResolvedValue([
      {
        totals: [
          {
            total: 1,
            detectionTotal: 74,
            newTotal: 1,
            ongoingTotal: 0,
            openTotal: 1,
            missingMetadataTotal: 0,
          },
        ],
        byFloor: [{ id: 'floor-a', count: 1 }],
        byZone: [{ id: 'zone-a', count: 1 }],
        byCamera: [{ id: 'camera-a', count: 1 }],
        byRule: [{ id: 'rule-a', count: 1 }],
        byCategory: [{ category: 'operational', count: 1 }],
        byType: [{ type: 'ai_rule_queue_threshold', count: 1 }],
        items: [
          {
            id: 'incident-a',
            detectionCountInRange: 74,
            latestDetectionAt: 199,
          },
        ],
      },
    ]);
    const result = await service.incidentAnalytics(query);
    expect(result).toMatchObject({
      total: 1,
      detectionTotal: 74,
      newTotal: 1,
      ongoingTotal: 0,
      openTotal: 1,
      completeness: 'complete',
      metric: 'grouped_incidents',
      timeBasis: 'detection_event_time',
      byCamera: [{ id: 'camera-a', count: 1 }],
      byCategory: [{ category: 'operational', count: 1 }],
      byType: [{ type: 'ai_rule_queue_threshold', count: 1 }],
      items: [{ id: 'incident-a', detectionCountInRange: 74 }],
    });
    const pipeline = aggregate.mock.calls[0][0];
    const facets = pipeline.at(-1).$facet;
    expect(facets.items[1]).toEqual({
      $group: {
        _id: '$incidentId',
        cameraId: { $first: '$cameraId' },
        detectionCountInRange: { $sum: 1 },
        latestDetectionAt: { $max: '$ts' },
        latestAlert: { $first: '$$ROOT' },
        incident: { $first: '$incident' },
      },
    });
    expect(facets.totals[3].$group).toMatchObject({
      total: { $sum: 1 },
      detectionTotal: { $sum: '$detectionCountInRange' },
      newTotal: {
        $sum: {
          $cond: [
            {
              $and: [
                '$metadataPresent',
                { $gte: ['$firstSeenAt', 100] },
                { $lt: ['$firstSeenAt', 200] },
              ],
            },
            1,
            0,
          ],
        },
      },
      ongoingTotal: {
        $sum: {
          $cond: [
            { $and: ['$metadataPresent', { $lt: ['$firstSeenAt', 100] }] },
            1,
            0,
          ],
        },
      },
    });
    expect(facets.items).toContainEqual({ $limit: 50 });
    expect(facets.byCategory[3].$group._id).toEqual({
      $ifNull: ['$category', 'unknown'],
    });
    expect(facets.byType[3].$group._id).toEqual({
      $ifNull: ['$type', 'unknown'],
    });
    expect(
      pipeline.slice(0, -1).some((stage: object) => '$limit' in stage),
    ).toBe(false);
    expect(Object.keys(facets)).not.toEqual(
      expect.arrayContaining(['incidents', 'buckets']),
    );
    expect(facets).not.toHaveProperty('hourly');
    expect(facets).not.toHaveProperty('daily');
    expect(pipeline.filter((stage: object) => '$facet' in stage)).toHaveLength(
      1,
    );
    expect(
      Object.values(facets).some((branch) =>
        (branch as object[]).some((stage: object) => '$facet' in stage),
      ),
    ).toBe(false);
    expect(aggregate).toHaveBeenCalledTimes(1);
  });

  it('adds UTC hour and day buckets only when requested and counts each incident once per bucket', async () => {
    aggregate.mockResolvedValueOnce([
      {
        totals: [
          {
            total: 1,
            detectionTotal: 2,
            newTotal: 1,
            ongoingTotal: 0,
            openTotal: 1,
            missingMetadataTotal: 0,
          },
        ],
        hourly: [
          { from: 0, to: 3_600_000, incidentCount: 1, detectionCount: 2 },
        ],
        daily: [
          { from: 0, to: 86_400_000, incidentCount: 1, detectionCount: 2 },
        ],
      },
    ]);

    const result = await service.incidentAnalytics({
      ...query,
      siteId: 'site-a',
      severity: 'medium',
      includeBuckets: true,
    });

    expect(result.hourly).toEqual([
      { from: 0, to: 3_600_000, incidentCount: 1, detectionCount: 2 },
    ]);
    expect(result.daily).toEqual([
      { from: 0, to: 86_400_000, incidentCount: 1, detectionCount: 2 },
    ]);
    expect(aggregate).toHaveBeenCalledTimes(1);
    const pipeline = aggregate.mock.calls[0][0];
    expect(pipeline[0].$match).toMatchObject({
      tenantId: 'tenant-a',
      siteId: 'site-a',
      ts: { $gte: 100, $lt: 200 },
    });
    const facets = pipeline.at(-1).$facet;
    for (const [name, branch] of Object.entries(facets)) {
      if (name !== 'missingMetadata') expect((branch as object[])[0]).toEqual({
        $match: { 'incident.severity': { $in: ['medium'] } },
      });
    }
    expect(facets.hourly[1].$group._id).toMatchObject({
      incidentId: '$incidentId',
      bucket: { $dateTrunc: { unit: 'hour', timezone: 'UTC' } },
    });
    expect(facets.daily[1].$group._id.bucket.$dateTrunc.unit).toBe('day');
    expect(Object.keys(facets)).toEqual(
      expect.arrayContaining(['totals', 'items', 'hourly', 'daily']),
    );
    expect(
      Object.values(facets).some((branch) =>
        (branch as object[]).some((stage: object) => '$facet' in stage),
      ),
    ).toBe(false);
  });

  it('applies every event filter before grouping, and scopes the metadata join', async () => {
    await service.incidentAnalytics({
      ...query,
      siteId: 'site-a',
      floorId: 'floor-a',
      agentId: 'agent-a',
      zoneId: 'zone-a',
      cameraId: 'camera-a',
      ruleIntent: 'queue_zone',
      ruleId: 'rule-a',
      geometryId: 'geometry-a',
      calibrationVersion: '12',
      type: 'ai_rule_queue_threshold',
    });
    const pipeline = aggregate.mock.calls[0][0];
    expect(pipeline[0]).toEqual({
      $match: {
        tenantId: 'tenant-a',
        cameraId: { $in: ['camera-a'] },
        ts: { $gte: 100, $lt: 200 },
        incidentId: { $type: 'string', $ne: '' },
        siteId: 'site-a',
        floorId: 'floor-a',
        agentId: 'agent-a',
        zoneId: 'zone-a',
        'payload.aiRule.intent': 'queue_zone',
        'payload.aiRule.ruleId': 'rule-a',
        'payload.aiRule.geometryId': 'geometry-a',
        'payload.aiRule.calibrationVersion': { $in: ['12', 12] },
        type: { $in: ['ai_rule_queue_threshold'] },
      },
    });
    expect(pipeline[1].$lookup.pipeline[0]).toEqual({
      $match: {
        tenantId: 'tenant-a',
        $expr: {
          $and: [
            { $eq: ['$id', '$$incidentId'] },
            { $eq: ['$cameraId', '$$cameraId'] },
          ],
        },
      },
    });
  });

  it('filters grouped incidents by the persisted incident severity', async () => {
    await service.incidentAnalytics({ ...query, severity: 'medium,high' });

    const pipeline = aggregate.mock.calls[0][0];
    expect(pipeline.at(-1).$facet.totals[0]).toEqual({
      $match: { 'incident.severity': { $in: ['medium', 'high'] } },
    });
    expect(pipeline.at(-1).$facet.totals[4].$group.total).toEqual({ $sum: 1 });
  });

  it('reports pre-severity missing metadata without adding it to filtered counts', async () => {
    aggregate.mockResolvedValue([{ totals: [{ total: 1, detectionTotal: 2, missingMetadataTotal: 0 }],
      missingMetadata: [{ missing: true }], items: [{ id: 'known-medium' }] }]);
    expect(await service.incidentAnalytics({ ...query, severity: 'medium', includeBuckets: true }))
      .toMatchObject({ total: 1, detectionTotal: 2, completeness: 'partial', items: [{ id: 'known-medium' }] });
    const pipeline = aggregate.mock.calls[0][0];
    expect(pipeline).not.toContainEqual({ $match: { 'incident.severity': { $in: ['medium'] } } });
    expect(pipeline.at(-1).$facet.missingMetadata).toEqual([
      { $match: { 'incident.id': { $exists: false } } },
      { $limit: 1 },
      { $project: { _id: 0, missing: { $literal: true } } },
    ]);
    for (const [name, branch] of Object.entries(pipeline.at(-1).$facet)) {
      if (name !== 'missingMetadata') expect((branch as object[])[0]).toEqual({
        $match: { 'incident.severity': { $in: ['medium'] } },
      });
    }
    aggregate.mockResolvedValue([{ missingMetadata: [{ missing: true }] }]);
    expect(await service.incidentAnalytics({ ...query, severity: 'high' }))
      .toMatchObject({ total: 0, detectionTotal: 0, completeness: 'partial', items: [] });
  });

  it.each([
    { cameraIds: [], cameraId: undefined },
    { cameraIds: ['camera-a'], cameraId: 'camera-other-tenant' },
  ])('cannot widen authorized camera scope: %j', async (scope) => {
    expect(
      await service.incidentAnalytics({ ...query, ...scope }),
    ).toMatchObject({
      total: 0,
      detectionTotal: 0,
      newTotal: 0,
      ongoingTotal: 0,
      openTotal: 0,
      items: [],
    });
    expect(aggregate.mock.calls[0][0][0].$match.cameraId).toEqual({ $in: [] });
  });

  it('keeps orphaned groups in totals and reports missing incident metadata', async () => {
    aggregate.mockResolvedValue([
      {
        totals: [
          {
            total: 1,
            detectionTotal: 74,
            newTotal: 0,
            ongoingTotal: 0,
            openTotal: 0,
            missingMetadataTotal: 1,
          },
        ],
      },
    ]);
    expect(await service.incidentAnalytics(query)).toMatchObject({
      total: 1,
      detectionTotal: 74,
      completeness: 'partial',
    });
    expect(
      aggregate.mock.calls[0][0][2].$unwind.preserveNullAndEmptyArrays,
    ).toBe(true);
  });

  it('rejects missing camera scope and invalid ranges before reading', async () => {
    await expect(
      service.incidentAnalytics({ ...query, cameraIds: undefined } as any),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.incidentAnalytics({ ...query, from: 201 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(aggregate).not.toHaveBeenCalled();
  });

  it('uses a half-open detection interval for a matching incident-list drilldown', async () => {
    const distinct = jest.fn(() => ({
      exec: jest.fn().mockResolvedValue(['incident-a']),
    }));
    const countDocuments = jest.fn((filter: Record<string, unknown>) => {
      void filter;
      return { exec: jest.fn().mockResolvedValue(0) };
    });
    const find = jest.fn(() => ({
      sort: () => ({
        skip: () => ({
          limit: () => ({
            lean: () => ({ exec: jest.fn().mockResolvedValue([]) }),
          }),
        }),
      }),
    }));
    const listService = Object.assign(Object.create(AppService.prototype), {
      alertModel: { distinct },
      incidentModel: { countDocuments, find, aggregate:(pipeline:Array<Record<string,any>>)=>({exec:async()=>{
        const match=pipeline.filter(stage=>stage.$match).at(-1)?.$match;
        if(pipeline.some(stage=>stage.$group))return [{total:await countDocuments(match).exec(),detectionCount:0}];
        return [];
      }}) },
      closeStaleIncidents: jest.fn(),
    }) as AppService;

    await listService.listIncidents(
      {
        page: 1,
        limit: 50,
        cameraIds: ['camera-a'],
        siteId: 'site-a',
        from: 100,
        to: 200,
        timeBasis: 'detection_event_time',
      },
      'tenant-a',
    );

    expect(distinct).toHaveBeenCalledWith('incidentId', {
      tenantId: 'tenant-a',
      cameraId: { $in: ['camera-a'] },
      siteId: 'site-a',
      ts: { $gte: 100, $lt: 200 },
      incidentId: { $type: 'string', $ne: '' },
    });
    expect(countDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ id: { $in: ['incident-a'] } }),
    );
    expect(countDocuments.mock.calls[0][0]).not.toHaveProperty('lastSeenAt');
  });
});

describe('alerts.stats incident view boundary', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const appService = {
    incidentAnalytics: jest.fn().mockResolvedValue({ total: 1 }),
    stats: jest.fn().mockResolvedValue({ total: 74 }),
    list: jest.fn().mockResolvedValue({ data: [], meta: { total: 0 } }),
  };
  const service = Object.assign(Object.create(AlertsDomainService.prototype), {
    appService,
  }) as AlertsDomainService;
  const payload = {
    tenantId: 'tenant-a',
    internalToken: 'incident-analytics-test',
    from: 100,
    to: 200,
    cameraIds: ['camera-a'],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = payload.internalToken;
  });
  afterAll(() => {
    if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = originalToken;
  });

  it('preserves raw stats by default and dispatches only the explicit incident view', async () => {
    expect(await service.stats(payload)).toEqual({ total: 74 });
    expect(appService.incidentAnalytics).not.toHaveBeenCalled();
    expect(
      await service.stats({
        ...payload,
        view: 'incidents',
        ruleId: 'rule-a',
        siteId: 'site-a',
        includeBuckets: true,
      }),
    ).toEqual({ total: 1 });
    expect(appService.incidentAnalytics).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraIds: ['camera-a'],
        from: 100,
        to: 200,
        ruleId: 'rule-a',
        siteId: 'site-a',
        includeBuckets: true,
      }),
    );
  });

  it('requires internal authentication, tenant, and camera scope', async () => {
    await expect(
      service.stats({ ...payload, view: 'incidents', internalToken: 'wrong' }),
    ).rejects.toThrow();
    await expect(
      service.stats({ ...payload, view: 'incidents', tenantId: '' }),
    ).rejects.toThrow();
    await expect(
      service.stats({ ...payload, view: 'incidents', cameraIds: undefined }),
    ).rejects.toThrow();
    expect(appService.incidentAnalytics).not.toHaveBeenCalled();
  });

  it.each([undefined, 'incident-list-request'])('forwards the detection-time basis and optional request correlation to the incident list (%s)', async (requestId) => {
    await service.list({
      tenantId: 'tenant-a',
      requestId,
      internalToken: payload.internalToken,
      query: {
        page: 1,
        limit: 50,
        view: 'incidents',
        timeBasis: 'detection_event_time',
        from: 100,
        to: 200,
        cameraIds: ['camera-a'],
      },
    });

    expect(appService.list).toHaveBeenCalledWith(
      expect.objectContaining({
        view: 'incidents',
        timeBasis: 'detection_event_time',
        from: 100,
        to: 200,
      }),
      'tenant-a',
      requestId,
    );
  });
});
