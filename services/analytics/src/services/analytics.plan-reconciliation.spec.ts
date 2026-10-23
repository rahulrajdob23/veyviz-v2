import { of } from 'rxjs';
import { AlertSchema } from '../models/alert.model';
import { AnalyticsQueriesService } from './analytics-queries.service';
import { AnalyticsService } from './analytics.service';

type PersistedEvent = Record<string, unknown> & {
  tenantId: string;
  perimeterId: string;
  sourceEventId: string;
};
type PerimeterSnapshot = Record<string, unknown> & {
  id: string;
  lastUpdated: number;
  latestCount: number;
};
type MeasurementAlert = Record<string, unknown> & {
  id: string;
  tenantId: string;
  type: string;
  status: string;
  ts: number;
  payload: { aiRule: Record<string, unknown> };
};

describe('Analytics plan reconciliation', () => {
  const previousInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
  beforeAll(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'analytics-plan-test-token';
  });
  afterAll(() => {
    if (previousInternalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousInternalToken;
  });

  it('reconciles distinct queue and crowd detections for one observation with independent replays', async () => {
    const eventAt = Date.now();
    const event = {
      tenantId: 'tenant-a',
      siteId: 'site-a',
      agentId: 'agent-a',
      registryId: 'camera-a',
      cameraId: 'device-a',
      calibrationVersion: 4,
      topologyCursor: 'cursor-4',
      geometryId: 'queue-area',
      criteriaRevisionId: 'criteria-1',
      criteriaHash: 'sha256:' + 'a'.repeat(64),
      eventId: 'event-shared',
      observationId: 'reading-shared',
      occurredAt: new Date(eventAt).toISOString(),
      sourceStreamName: 'ai:queue',
      sourceMessageId: 'message-shared',
      kind: 'queue_data',
      intent: 'queue_zone',
      queueDepth: 12,
      occupancy: 18,
      subjectCount: 20,
    };
    const camera = {
      id: 'camera-a',
      tenantId: 'tenant-a',
      agentId: 'agent-a',
      cameraId: 'device-a',
      siteId: 'site-a',
      name: 'Entrance',
      zoneId: 'zone-a',
      zoneLabel: 'Main Gate',
    };
    const events = new Map<string, PersistedEvent>();
    const perimeters = new Map<string, PerimeterSnapshot>();
    const alerts = new Map<string, MeasurementAlert>();
    const eventKey = (query: Pick<PersistedEvent, 'tenantId' | 'perimeterId' | 'sourceEventId'>) =>
      [query.tenantId, query.perimeterId, query.sourceEventId].join('|');
    const perimeterModel = {
      findOneAndUpdate: jest.fn(
        async (
          filter: { id: string },
          pipeline: Array<{
            $replaceWith: {
              $cond: [
                unknown,
                { $mergeObjects: [unknown, { $literal: PerimeterSnapshot }] },
                unknown,
              ];
            };
          }>,
        ) => {
          const projected = pipeline[0].$replaceWith.$cond[1].$mergeObjects[1].$literal;
          const current = perimeters.get(filter.id);
          const isNewer = !current || projected.lastUpdated > current.lastUpdated;
          const conflictsAtSameTime =
            current &&
            projected.lastUpdated === current.lastUpdated &&
            projected.latestCount !== current.latestCount;
          const row = isNewer
            ? { ...current, ...projected }
            : conflictsAtSameTime
              ? { ...current, observationConflict: true }
              : current;
          perimeters.set(filter.id, row);
          return row;
        },
      ),
      find: jest.fn(() => ({
        lean: async () => [...perimeters.values()],
        select: () => ({
          lean: async () => [...perimeters.values()],
        }),
      })),
    };
    const eventModel = {
      aggregate: jest.fn().mockResolvedValue([]),
      updateOne: jest.fn(
        async (
          filter: Pick<PersistedEvent, 'tenantId' | 'perimeterId' | 'sourceEventId'>,
          update: { $setOnInsert: PersistedEvent },
        ) => {
          const key = eventKey(filter);
          if (events.has(key)) return { matchedCount: 1, upsertedCount: 0 };
          events.set(key, update.$setOnInsert);
          return { matchedCount: 0, upsertedCount: 1 };
        },
      ),
      findOne: jest.fn(
        (filter: Pick<PersistedEvent, 'tenantId' | 'perimeterId' | 'sourceEventId'>) => ({
          lean: async () => events.get(eventKey(filter)) ?? null,
        }),
      ),
    };
    const alertModel = {
      findOne: jest.fn(() => ({ lean: async () => null })),
      updateOne: jest.fn(
        async (filter: { id: string }, update: { $setOnInsert: MeasurementAlert }) => {
          alerts.set(filter.id, update.$setOnInsert);
          return {};
        },
      ),
      aggregate: jest.fn(
        async (
          pipeline: Array<{ $match: { tenantId: string; ts: { $gte: number; $lte: number } } }>,
        ) => {
          const match = pipeline[0].$match;
          const queueAlerts = [...alerts.values()].filter(
            (alert) =>
              alert.tenantId === match.tenantId &&
              (alert.type === 'ai_rule_queue_threshold' ||
                alert.payload.aiRule.thresholdType === 'ai_rule_queue_threshold') &&
              alert.ts >= match.ts.$gte &&
              alert.ts <= match.ts.$lte,
          );
          return [
            {
              totals: [
                {
                  total: queueAlerts.length,
                  openTotal: queueAlerts.filter((alert) =>
                    ['open', 'active', 'new'].includes(alert.status),
                  ).length,
                },
              ],
              byFloor: [],
              byZone: [],
              byCamera: [],
              byRule: queueAlerts.map((alert) => ({
                ruleId: alert.payload.aiRule.ruleId,
                ruleName: alert.payload.aiRule.ruleName,
                ruleIntent: alert.payload.aiRule.intent,
                geometryId: alert.payload.aiRule.geometryId,
                calibrationVersion: alert.payload.aiRule.calibrationVersion,
                count: 1,
              })),
              items: queueAlerts,
            },
          ];
        },
      ),
    };
    const alertsSend = jest.fn(
      (_command: unknown, message: { body: MeasurementAlert; tenantId: string }) => {
        const id = message.body.id;
        const stored = alerts.get(id) ?? {
          ...message.body,
          tenantId: message.tenantId,
          status: 'new',
        };
        alerts.set(id, stored);
        return of({
          id,
          type: stored.type,
          category: stored.category ?? 'operational',
          severity: stored.severity ?? 'high',
        });
      },
    );
    const cameraModel = {
      findOne: jest.fn(() => ({ lean: async () => camera })),
    };
    const realtimeWs = { broadcast: jest.fn() };
    const operationsLedger = { evaluateAnalyticsEvents: jest.fn().mockResolvedValue(undefined) };
    const service = Object.assign(Object.create(AnalyticsService.prototype), {
      perimeterModel,
      eventModel,
      cameraModel,
      realtimeWs,
      operationsLedger,
      alertModel,
      alertsClient: { send: alertsSend },
    }) as AnalyticsService;
    const queries = Object.assign(Object.create(AnalyticsQueriesService.prototype), {
      perimeterModel,
      eventModel,
      agentModel: {
        find: jest.fn(() => ({
          select: jest.fn().mockReturnThis(),
          lean: jest.fn().mockResolvedValue([]),
        })),
      },
      alertModel,
    }) as AnalyticsQueriesService;
    const queueCriteria = {
      queueDepthThreshold: 10,
      alertTypeKey: 'queue_alert',
      ruleName: 'Queue threshold',
      contributesToAnalytics: true,
      contributesToOccupancy: true,
    };
    const crowdCriteria = {
      crowdThreshold: 15,
      alertTypeKey: 'crowd_alert',
      ruleName: 'Crowd threshold',
      contributesToAnalytics: true,
      contributesToOccupancy: true,
    };
    const queueEvent = { ...event, eventId: 'event-queue', ruleId: 'queue-rule' };
    const crowdEvent = { ...event, eventId: 'event-crowd', ruleId: 'crowd-rule' };
    const ingest = (
      body: Parameters<AnalyticsService['ingestAiRuleMeasurement']>[1],
      criteria: Parameters<AnalyticsService['ingestAiRuleMeasurement']>[2],
      overrides: Record<string, unknown> = {},
    ) => service.ingestAiRuleMeasurement('tenant-a', { ...body, ...overrides }, criteria);

    const firstQueue = await ingest(queueEvent, queueCriteria);
    const firstCrowd = await ingest(crowdEvent, crowdCriteria);
    const queueReplay = await ingest(queueEvent, queueCriteria);
    const crowdReplay = await ingest(crowdEvent, crowdCriteria);

    expect(firstQueue.data).toMatchObject({ persisted: true, eventId: 'event-queue' });
    expect(firstCrowd.data).toMatchObject({ persisted: true, eventId: 'event-crowd' });
    expect(queueReplay.data).toMatchObject({ persisted: false, eventId: 'event-queue' });
    expect(crowdReplay.data).toMatchObject({ persisted: false, eventId: 'event-crowd' });
    expect(events.size).toBe(2);
    expect([...events.values()].map((row) => row.sourceEventId).sort()).toEqual([
      'event-crowd',
      'event-queue',
    ]);
    expect([...events.values()]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          count: 18,
          queueDepth: 12,
          occupancy: 18,
          subjectCount: 20,
          sourceEventId: 'event-queue',
        }),
        expect.objectContaining({
          count: 18,
          queueDepth: 12,
          occupancy: 18,
          subjectCount: 20,
          sourceEventId: 'event-crowd',
        }),
      ]),
    );
    expect(perimeters.size).toBe(1);
    expect([...perimeters.values()][0]).toMatchObject({
      label: 'queue zone queue-rule',
      latestCount: 18,
      queueDepth: 12,
      occupancy: 18,
    });
    expect(eventModel.updateOne).toHaveBeenCalledTimes(4);
    expect(perimeterModel.findOneAndUpdate).toHaveBeenCalledTimes(4);
    expect([...alerts.keys()].sort()).toEqual([
      'ai-rule:reading-shared:crowd-rule:crowd_threshold_exceeded',
      'ai-rule:reading-shared:queue-rule:ai_rule_queue_threshold',
    ]);
    expect(alerts.get('ai-rule:reading-shared:queue-rule:ai_rule_queue_threshold')).toMatchObject({
      type: 'queue_alert',
      payload: { aiRule: { alertTypeKey: 'queue_alert', ruleId: 'queue-rule' } },
    });
    expect(alerts.get('ai-rule:reading-shared:crowd-rule:crowd_threshold_exceeded')).toMatchObject({
      type: 'crowd_alert',
      payload: { aiRule: { alertTypeKey: 'crowd_alert', ruleId: 'crowd-rule' } },
    });
    expect(alertsSend).toHaveBeenCalledTimes(4);

    const leaderboards = await queries.getLeaderboards('tenant-a');
    expect(leaderboards.directAreaReadings).toEqual([
      { name: 'queue zone queue-rule', value: 18, unit: 'people' },
    ]);
    const breaches = await queries.getQueueBreaches('tenant-a', {
      from: String(eventAt - 1),
      to: String(eventAt + 1),
    });
    expect(breaches).toMatchObject({
      total: 1,
      openTotal: 1,
      byRule: [
        {
          ruleId: 'queue-rule',
          ruleName: 'Queue threshold',
          ruleIntent: 'queue_zone',
          geometryId: 'queue-area',
          calibrationVersion: 4,
          count: 1,
        },
      ],
      items: [
        {
          ruleIntent: 'queue_zone',
          ruleId: 'queue-rule',
          queueDepth: 12,
          directReading: 18,
          subjectCount: 20,
        },
      ],
    });

    await expect(ingest(queueEvent, queueCriteria, { occupancy: 19 })).rejects.toThrow(
      'AI measurement replay conflicts with the original observation',
    );
    expect(alertsSend).toHaveBeenCalledTimes(4);
  });

  it('counts queue incidents once while retaining detection volume and unique legacy alerts', async () => {
    const eventAt = Date.now();
    const payload = {
      aiRule: {
        intent: 'queue_zone',
        ruleId: 'queue-rule',
        ruleName: 'Gate queue threshold',
        geometryId: 'queue-area',
        calibrationVersion: 4,
        metrics: { queueDepth: 12, occupancy: 18, subjectCount: 20 },
      },
    };
    const detections = [
      {
        _id: 'doc-queue-1',
        id: 'alert-queue-1',
        incidentId: 'incident-queue-1',
        ts: eventAt - 500,
        status: 'new',
        cameraId: 'camera-a',
        cameraName: 'Gate camera',
        floorId: 'floor-a',
        floorName: 'Gate floor',
        zoneId: 'zone-a',
        zoneName: 'Queue zone',
        payload,
      },
      {
        _id: 'doc-queue-2',
        id: 'alert-queue-2',
        incidentId: 'incident-queue-1',
        ts: eventAt - 250,
        status: 'active',
        cameraId: 'camera-a',
        cameraName: 'Gate camera',
        floorId: 'floor-a',
        floorName: 'Gate floor',
        zoneId: 'zone-a',
        zoneName: 'Queue zone',
        payload,
      },
      {
        _id: 'doc-legacy-queue',
        ts: eventAt,
        status: 'new',
        cameraId: 'camera-a',
        cameraName: 'Gate camera',
        floorId: 'floor-a',
        floorName: 'Gate floor',
        zoneId: 'zone-a',
        zoneName: 'Queue zone',
        payload,
      },
    ];
    const groupKey = (row: (typeof detections)[number]) =>
      row.incidentId ? `incident:${row.incidentId}` : `alert:${row.id ?? row._id}`;
    const groups = new Map<string, { latest: (typeof detections)[number]; count: number }>();
    for (const row of [...detections].sort((left, right) => right.ts - left.ts)) {
      const key = groupKey(row);
      const current = groups.get(key);
      if (current) current.count += 1;
      else groups.set(key, { latest: row, count: 1 });
    }
    const incidents = [...groups.values()];
    const countBy = (
      id: keyof (typeof detections)[number],
      name: keyof (typeof detections)[number],
    ) => [
      {
        id: incidents[0].latest[id],
        name: incidents[0].latest[name],
        count: incidents.length,
      },
    ];
    const alertModel = {
      aggregate: jest.fn().mockImplementation(async () => [
        {
          totals: [
            {
              total: incidents.length,
              detectionTotal: detections.length,
              newTotal: incidents.filter((incident) => incident.latest.status === 'new').length,
              ongoingTotal: incidents.filter((incident) =>
                ['open', 'active'].includes(incident.latest.status),
              ).length,
              openTotal: incidents.filter((incident) =>
                ['open', 'active', 'new'].includes(incident.latest.status),
              ).length,
            },
          ],
          byFloor: countBy('floorId', 'floorName'),
          byZone: countBy('zoneId', 'zoneName'),
          byCamera: countBy('cameraId', 'cameraName'),
          byRule: [
            {
              ruleId: 'queue-rule',
              ruleName: 'Gate queue threshold',
              ruleIntent: 'queue_zone',
              geometryId: 'queue-area',
              calibrationVersion: 4,
              count: incidents.length,
            },
          ],
          items: incidents.map(({ latest, count }) => ({
            ...latest,
            id: latest.incidentId ?? latest.id ?? latest._id,
            incidentId: latest.incidentId,
            detectionCountInRange: count,
          })),
        },
      ]),
    };
    const queries = Object.assign(Object.create(AnalyticsQueriesService.prototype), {
      alertModel,
    }) as AnalyticsQueriesService;

    const result = await queries.getQueueBreaches('tenant-a', {
      from: String(eventAt - 1_000),
      to: String(eventAt + 1_000),
    });

    expect(AlertSchema.path('incidentId')).toBeDefined();
    expect(result).toMatchObject({
      metric: 'grouped_incidents',
      timeBasis: 'detection_event_time',
      total: 2,
      detectionTotal: 3,
      newTotal: 1,
      ongoingTotal: 1,
      openTotal: 2,
      byCamera: [{ id: 'camera-a', count: 2 }],
      byRule: [{ ruleId: 'queue-rule', count: 2 }],
    });
    expect(result.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'incident-queue-1',
          incidentId: 'incident-queue-1',
          detectionCountInRange: 2,
        }),
        expect.objectContaining({ id: 'doc-legacy-queue', detectionCountInRange: 1 }),
      ]),
    );

    const pipeline = alertModel.aggregate.mock.calls[0][0];
    const facets = pipeline[2].$facet;
    const incidentIdentity = facets.totals[0].$group._id;
    expect(incidentIdentity.$cond[1]).toEqual({ $concat: ['incident:', '$incidentId'] });
    expect(incidentIdentity.$cond[2]).toEqual({
      $concat: ['alert:', { $toString: { $ifNull: ['$id', '$_id'] } }],
    });
    expect(facets.totals[0].$group.detectionCountInRange).toEqual({ $sum: 1 });
    expect(facets.totals[1].$group.detectionTotal).toEqual({
      $sum: '$detectionCountInRange',
    });
    expect(facets.byCamera[0].$group._id.incidentId).toEqual(incidentIdentity);
    expect(facets.items[0].$group.incidentId.$first.$cond[1]).toBe('$incidentId');
    expect(facets.items[0].$group.incidentId.$first.$cond[2]).toBeNull();
  });

  it('keeps named people readings separate from configured boundary crossings in history', async () => {
    const now = Date.now();
    const eventAt = new Date(now);
    const hour = eventAt.getHours();
    const perimeters = [
      {
        id: 'area-store',
        tenantId: 'tenant-a',
        type: 'perimeter',
        label: 'Store A',
        zoneName: 'Store A',
        agentId: 'floor-a',
        is_stall: true,
        latestCount: 18,
        lastUpdated: now,
      },
      {
        id: 'area-atrium',
        tenantId: 'tenant-a',
        type: 'perimeter',
        label: 'Atrium',
        zoneName: 'Atrium',
        agentId: 'floor-a',
        latestCount: 22,
        lastUpdated: now,
      },
      {
        id: 'mall-entry',
        tenantId: 'tenant-a',
        type: 'footfall',
        is_mall_entry: true,
      },
      {
        id: 'store-door',
        tenantId: 'tenant-a',
        type: 'footfall',
        is_stall_entry: true,
      },
    ];
    const events = [
      {
        tenantId: 'tenant-a',
        perimeterId: 'area-store',
        type: 'perimeter',
        count: 18,
        ts: now,
        tsDate: eventAt,
      },
      {
        tenantId: 'tenant-a',
        perimeterId: 'area-atrium',
        type: 'perimeter',
        count: 22,
        ts: now,
        tsDate: eventAt,
      },
      {
        tenantId: 'tenant-a',
        perimeterId: 'mall-entry',
        type: 'footfall',
        countIn: 6,
        countOut: 2,
        ts: now,
        tsDate: eventAt,
      },
      {
        tenantId: 'tenant-a',
        perimeterId: 'store-door',
        type: 'footfall',
        countIn: 40,
        countOut: 10,
        ts: now,
        tsDate: eventAt,
      },
    ];
    const perimeterModel = {
      find: jest.fn((filter: Record<string, unknown>) => ({
        select: jest.fn().mockReturnThis(),
        lean: jest
          .fn()
          .mockResolvedValue(
            perimeters.filter((row) =>
              Object.entries(filter).every(
                ([key, value]) => (row as Record<string, unknown>)[key] === value,
              ),
            ),
          ),
      })),
      distinct: jest.fn().mockResolvedValue(['Store A', 'Atrium']),
    };
    const eventModel = {
      aggregate: jest.fn(
        async (
          pipeline: Array<{
            $match: {
              tenantId: string;
              type: string;
              ts: { $gte: number };
              perimeterId?: string | { $in: string[] };
            };
          }>,
        ) => {
          const match = pipeline[0].$match;
          const matchingEvents = events.filter((event) => {
            if (event.tenantId !== match.tenantId || event.type !== match.type) return false;
            if (event.ts < match.ts.$gte) return false;
            const perimeterFilter = match.perimeterId;
            if (typeof perimeterFilter === 'string' && event.perimeterId !== perimeterFilter) {
              return false;
            }
            if (
              typeof perimeterFilter === 'object' &&
              perimeterFilter !== null &&
              !perimeterFilter.$in.includes(event.perimeterId)
            ) {
              return false;
            }
            return true;
          });
          if (match.type === 'footfall') {
            return [
              {
                _id: hour,
                entries: matchingEvents.reduce((sum, event) => sum + (event.countIn ?? 0), 0),
                exits: matchingEvents.reduce((sum, event) => sum + (event.countOut ?? 0), 0),
              },
            ];
          }
          const directReadings = matchingEvents
            .map((event) => Number(event.count))
            .filter(Number.isFinite);
          return [
            {
              _id: hour,
              avg_occupancy:
                directReadings.reduce((sum, reading) => sum + reading, 0) / directReadings.length,
              peak_occupancy: Math.max(...directReadings),
            },
          ];
        },
      ),
    };
    const queries = Object.assign(Object.create(AnalyticsQueriesService.prototype), {
      perimeterModel,
      eventModel,
      agentModel: {
        find: jest.fn(() => ({
          select: jest.fn().mockReturnThis(),
          lean: jest.fn().mockResolvedValue([]),
        })),
      },
    }) as AnalyticsQueriesService;

    const [kpis, coverage, leaderboards, history] = await Promise.all([
      queries.getKpis('tenant-a'),
      queries.getGlobalKpis('tenant-a'),
      queries.getLeaderboards('tenant-a'),
      queries.getTrends('tenant-a', 'day'),
    ]);

    expect(kpis).toMatchObject({
      totalVisitors: null,
      currentOccupancy: null,
      avgDwellMinutes: null,
      activeZones: 2,
    });
    expect(coverage.directAreaReadings).toMatchObject({
      configured: 2,
      available: 2,
      unavailable: 0,
    });
    expect(leaderboards.directAreaReadings).toEqual([
      { name: 'Atrium', value: 22, unit: 'people' },
      { name: 'Store A', value: 18, unit: 'people' },
    ]);
    expect(history.data).toEqual([
      {
        _id: hour,
        entries: 6,
        exits: 2,
        avg_occupancy: 20,
        peak_occupancy: 22,
      },
    ]);
    expect(eventModel.aggregate.mock.calls[0][0][0].$match).toMatchObject({
      tenantId: 'tenant-a',
      type: 'footfall',
      perimeterId: { $in: ['mall-entry'] },
    });
    expect(eventModel.aggregate.mock.calls[1][0][0].$match).toMatchObject({
      tenantId: 'tenant-a',
      type: 'perimeter',
    });
  });

  it('keeps vehicle detections, cameras, unique vehicles, and visits as separate figures', async () => {
    const reads = [
      {
        plateText: 'KA01ABC',
        watchlistStatus: 'blacklisted',
        direction: 'inbound',
        cameraId: 'gate-a',
      },
      {
        plateText: 'KA01ABC',
        watchlistStatus: 'unknown',
        direction: 'outbound',
        cameraId: 'gate-a',
      },
      {
        plateText: 'KA02XYZ',
        watchlistStatus: 'whitelisted',
        direction: 'unknown',
        cameraId: 'gate-b',
      },
    ];
    const visits = [
      { normalizedPlateText: 'KA01ABC', policyStatus: 'restrict', durationSeconds: 120 },
      { normalizedPlateText: 'KA01ABC', policyStatus: 'monitor', durationSeconds: 240 },
      { normalizedPlateText: 'KA02XYZ', policyStatus: 'allow', durationSeconds: 0 },
    ];
    const detections = {
      totalDetections: reads.length,
      uniquePlates: new Set(reads.map((row) => row.plateText)).size,
      watchlistHits: reads.filter((row) => row.watchlistStatus === 'blacklisted').length,
      whitelisted: reads.filter((row) => row.watchlistStatus === 'whitelisted').length,
      unknown: reads.filter((row) => row.watchlistStatus === 'unknown').length,
      inbound: reads.filter((row) => row.direction === 'inbound').length,
      outbound: reads.filter((row) => row.direction === 'outbound').length,
      unknownDirection: reads.filter((row) => row.direction === 'unknown').length,
      cameraCount: new Set(reads.map((row) => row.cameraId)).size,
    };
    const visitSummary = {
      totalVisits: visits.length,
      uniqueVehicles: new Set(visits.map((row) => row.normalizedPlateText)).size,
      monitoredHits: visits.filter((row) => row.policyStatus === 'monitor').length,
      restrictedHits: visits.filter((row) => row.policyStatus === 'restrict').length,
      averageDwellMinutes:
        Math.round(
          (visits
            .filter((row) => row.durationSeconds > 0)
            .reduce((sum, row) => sum + row.durationSeconds, 0) /
            visits.filter((row) => row.durationSeconds > 0).length /
            60) *
            10,
        ) / 10,
    };
    const lnprEventModel = { aggregate: jest.fn().mockResolvedValue([detections]) };
    const lprVisitSessionModel = { aggregate: jest.fn().mockResolvedValue([visitSummary]) };
    const queries = new AnalyticsQueriesService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const from = Date.now() - 60 * 60 * 1000;
    const to = Date.now();
    const [stats, summary] = await Promise.all([
      queries.getLnprStats('tenant-a', undefined, String(from), String(to)),
      queries.getLprVisitSummary('tenant-a', undefined, String(from), String(to)),
    ]);

    expect(stats).toEqual({
      totalDetections: 3,
      uniquePlates: 2,
      watchlistHits: 1,
      whitelisted: 1,
      unknown: 1,
      inbound: 1,
      outbound: 1,
      unknownDirection: 1,
      cameraCount: 2,
    });
    expect(summary).toEqual({
      totalVisits: 3,
      uniqueVehicles: 2,
      monitoredHits: 1,
      restrictedHits: 1,
      averageDwellMinutes: 3,
    });
    expect(stats).not.toHaveProperty('totalVisits');
    expect(summary).not.toHaveProperty('totalDetections');
    expect(lnprEventModel.aggregate.mock.calls[0][0][0].$match).toEqual({
      tenantId: 'tenant-a',
      ts: { $gte: from, $lte: to },
    });
    expect(lprVisitSessionModel.aggregate.mock.calls[0][0][0].$match).toEqual({
      tenantId: 'tenant-a',
      entryAt: { $gte: from, $lte: to },
    });
    expect(lnprEventModel.aggregate.mock.calls[0][0][1].$group).toMatchObject({
      totalDetections: { $sum: 1 },
      uniquePlates: { $addToSet: '$plateText' },
      cameraIds: { $addToSet: '$cameraId' },
    });
    expect(lprVisitSessionModel.aggregate.mock.calls[0][0][1].$group).toMatchObject({
      totalVisits: { $sum: 1 },
      uniqueVehicles: { $addToSet: '$normalizedPlateText' },
      restrictedHits: {
        $sum: { $cond: [{ $eq: ['$policyStatus', 'restrict'] }, 1, 0] },
      },
    });
  });

  it('reconciles one mock event set into explicitly labeled Analytics figures', async () => {
    const now = Date.now();
    const hour = new Date(now).getHours();
    const perimeters = [
      {
        id: 'store-area',
        tenantId: 'tenant-a',
        type: 'perimeter',
        label: 'Store A',
        zoneName: 'Store A',
        agentId: 'floor-a',
        cameraId: 'camera-a',
        is_stall: true,
        latestCount: 12,
        lastUpdated: now,
      },
      {
        id: 'lobby-area',
        tenantId: 'tenant-a',
        type: 'perimeter',
        label: 'Lobby',
        zoneName: 'Lobby',
        agentId: 'floor-a',
        cameraId: 'camera-b',
        latestCount: 6,
        lastUpdated: now,
      },
      {
        id: 'mall-entry',
        tenantId: 'tenant-a',
        type: 'footfall',
        is_mall_entry: true,
      },
      {
        id: 'store-entry',
        tenantId: 'tenant-a',
        type: 'footfall',
        zoneName: 'Store A',
        agentId: 'floor-a',
        cameraId: 'camera-a',
        is_stall_entry: true,
        label: 'Store A',
      },
      {
        id: 'lobby-flow',
        tenantId: 'tenant-a',
        type: 'footfall',
        zoneName: 'Lobby',
        agentId: 'floor-a',
        cameraId: 'camera-b',
        is_passage: true,
        label: 'Lobby passage',
      },
    ];
    const events = [
      {
        tenantId: 'tenant-a',
        perimeterId: 'mall-entry',
        type: 'footfall',
        countIn: 6,
        countOut: 2,
        ts: now,
        tsDate: new Date(now),
      },
      {
        tenantId: 'tenant-a',
        perimeterId: 'store-entry',
        type: 'footfall',
        countIn: 96,
        countOut: 12,
        ts: now,
        tsDate: new Date(now),
      },
      {
        tenantId: 'tenant-a',
        perimeterId: 'lobby-flow',
        type: 'footfall',
        countIn: 72,
        countOut: 24,
        ts: now,
        tsDate: new Date(now),
      },
      {
        tenantId: 'tenant-a',
        perimeterId: 'store-area',
        type: 'perimeter',
        count: 12,
        ts: now,
        tsDate: new Date(now),
      },
      {
        tenantId: 'tenant-a',
        perimeterId: 'lobby-area',
        type: 'perimeter',
        count: 6,
        ts: now,
        tsDate: new Date(now),
      },
    ];
    const alerts = [
      {
        id: 'queue-1a',
        incidentId: 'queue-1',
        type: 'ai_rule_queue_threshold',
        status: 'active',
        ts: now - 400,
        cameraId: 'camera-a',
        cameraName: 'Gate',
        floorId: 'floor-a',
        floorName: 'Ground',
        zoneId: 'queue-zone',
        zoneName: 'Queue',
        payload: {
          aiRule: {
            thresholdType: 'ai_rule_queue_threshold',
            ruleId: 'queue-rule',
            ruleName: 'Gate queue',
            intent: 'queue_zone',
            metrics: { queueDepth: 8, occupancy: 12, subjectCount: 13 },
          },
        },
      },
      {
        id: 'queue-1b',
        incidentId: 'queue-1',
        type: 'ai_rule_queue_threshold',
        status: 'active',
        ts: now - 300,
        cameraId: 'camera-a',
        cameraName: 'Gate',
        floorId: 'floor-a',
        floorName: 'Ground',
        zoneId: 'queue-zone',
        zoneName: 'Queue',
        payload: {
          aiRule: {
            thresholdType: 'ai_rule_queue_threshold',
            ruleId: 'queue-rule',
            ruleName: 'Gate queue',
            intent: 'queue_zone',
            metrics: { queueDepth: 9, occupancy: 12, subjectCount: 13 },
          },
        },
      },
      {
        id: 'queue-legacy',
        type: 'ai_rule_queue_threshold',
        status: 'new',
        ts: now - 200,
        cameraId: 'camera-a',
        cameraName: 'Gate',
        floorId: 'floor-a',
        floorName: 'Ground',
        zoneId: 'queue-zone',
        zoneName: 'Queue',
        payload: {
          aiRule: {
            thresholdType: 'ai_rule_queue_threshold',
            ruleId: 'queue-rule',
            ruleName: 'Gate queue',
            intent: 'queue_zone',
            metrics: { queueDepth: 10, occupancy: 12, subjectCount: 13 },
          },
        },
      },
      {
        id: 'crowd-1a',
        incidentId: 'crowd-1',
        type: 'crowd_alert',
        status: 'active',
        ts: now - 150,
        zoneId: 'atrium',
        payload: {},
      },
      {
        id: 'crowd-1b',
        incidentId: 'crowd-1',
        type: 'crowd_alert',
        status: 'active',
        ts: now - 100,
        zoneId: 'atrium',
        payload: {},
      },
      {
        id: 'restricted-1a',
        incidentId: 'restricted-1',
        type: 'ai_rule_restricted_presence',
        status: 'active',
        ts: now - 90,
        zoneId: 'staff-only',
        payload: {},
      },
      {
        id: 'restricted-1b',
        incidentId: 'restricted-1',
        type: 'ai_rule_restricted_presence',
        status: 'active',
        ts: now - 80,
        zoneId: 'staff-only',
        payload: {},
      },
    ];
    const vehicleDetections = [
      {
        plateText: 'SYNTH-A',
        watchlistStatus: 'blacklisted',
        direction: 'inbound',
        cameraId: 'camera-a',
      },
      {
        plateText: 'SYNTH-A',
        watchlistStatus: 'unknown',
        direction: 'outbound',
        cameraId: 'camera-a',
      },
      {
        plateText: 'SYNTH-B',
        watchlistStatus: 'whitelisted',
        direction: 'unknown',
        cameraId: 'camera-b',
      },
    ];
    const visits = [
      { normalizedPlateText: 'SYNTH-A', policyStatus: 'restrict', durationSeconds: 300 },
      { normalizedPlateText: 'SYNTH-B', policyStatus: 'monitor', durationSeconds: 420 },
    ];
    const matches = (row: Record<string, unknown>, filter: Record<string, unknown>): boolean =>
      Object.entries(filter).every(([key, expected]) => {
        if (key === '$or') {
          if (!Array.isArray(expected)) return false;
          return expected.some((branch) =>
            typeof branch === 'object' && branch !== null && !Array.isArray(branch)
              ? matches(row, branch as Record<string, unknown>)
              : false,
          );
        }
        const actual = row[key];
        if (expected && typeof expected === 'object') {
          const condition = expected as Record<string, unknown>;
          if (Array.isArray(condition.$in) && !condition.$in.includes(actual)) return false;
          const comparable = (value: unknown): number | string | undefined =>
            value instanceof Date
              ? value.getTime()
              : typeof value === 'number' || typeof value === 'string'
                ? value
                : undefined;
          const actualValue = comparable(actual);
          const lowerBound = comparable(condition.$gte);
          const upperBound = comparable(condition.$lte);
          if (lowerBound !== undefined && (actualValue === undefined || actualValue < lowerBound))
            return false;
          if (upperBound !== undefined && (actualValue === undefined || actualValue > upperBound))
            return false;
          if (typeof condition.$exists === 'boolean' && key in row !== condition.$exists)
            return false;
          return true;
        }
        return actual === expected;
      });
    const perimeterModel = {
      find: jest.fn((filter: Record<string, unknown>) => ({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(perimeters.filter((row) => matches(row, filter))),
      })),
      distinct: jest.fn(async (field: string, filter: Record<string, unknown>) => [
        ...new Set(
          perimeters
            .filter((row) => matches(row, filter))
            .map((row) => (row as Record<string, unknown>)[field]),
        ),
      ]),
    };
    const eventModel = {
      aggregate: jest.fn(async (pipeline: Array<Record<string, unknown>>) => {
        const filter = pipeline[0].$match;
        const rows = events.filter((row) => matches(row, filter as Record<string, unknown>));
        const group = pipeline.find((stage) => stage.$group)?.$group as
          | (Record<string, unknown> & { _id?: string | Record<string, unknown> })
          | undefined;
        if (!group) return [];
        const groupId = typeof group._id === 'object' && group._id !== null ? group._id : undefined;
        if (group._id === '$perimeterId') {
          const grouped = new Map<
            string,
            {
              _id: string;
              total?: number;
              samples?: number;
              avgOcc?: number;
              entries?: number;
              exits?: number;
              entrySamples?: number;
              exitSamples?: number;
              totalIn?: number;
            }
          >();
          for (const row of rows) {
            const value = grouped.get(row.perimeterId) ?? { _id: row.perimeterId };
            if (group.avgOcc) {
              value.total = (value.total ?? 0) + (row.count ?? 0);
              value.samples = (value.samples ?? 0) + 1;
              value.avgOcc = value.total / value.samples;
            } else {
              value.entries = (value.entries ?? 0) + (row.countIn ?? 0);
              value.exits = (value.exits ?? 0) + (row.countOut ?? 0);
              value.entrySamples = (value.entrySamples ?? 0) + Number(row.countIn !== undefined);
              value.exitSamples = (value.exitSamples ?? 0) + Number(row.countOut !== undefined);
              value.samples = (value.samples ?? 0) + 1;
              value.totalIn = (value.totalIn ?? 0) + (row.countIn ?? 0);
            }
            grouped.set(row.perimeterId, value);
          }
          return [...grouped.values()];
        }
        if (groupId?.perimeterId === '$perimeterId' && group.total) {
          return rows.map((row) => ({
            _id: { perimeterId: row.perimeterId, hour },
            total: row.countIn ?? 0,
          }));
        }
        if (groupId?.$hour === '$tsDate' && group.entries) {
          return [
            {
              _id: hour,
              entries: rows.reduce((sum, row) => sum + (row.countIn ?? 0), 0),
              exits: rows.reduce((sum, row) => sum + (row.countOut ?? 0), 0),
            },
          ];
        }
        if (groupId?.$hour === '$tsDate' && group.avg_occupancy) {
          const counts = rows.map((row) => row.count ?? 0);
          return [
            {
              _id: hour,
              avg_occupancy: counts.reduce((sum, count) => sum + count, 0) / counts.length,
              peak_occupancy: Math.max(...counts),
            },
          ];
        }
        return [];
      }),
    };
    const incidentKey = (row: (typeof alerts)[number]) => row.incidentId ?? `alert:${row.id}`;
    const groupedAlerts = (rows: typeof alerts) => {
      const groups = new Map<string, (typeof alerts)[number][]>();
      for (const row of rows)
        groups.set(incidentKey(row), [...(groups.get(incidentKey(row)) ?? []), row]);
      return [...groups].map(([key, detections]) => ({
        key,
        detections,
        latest: detections.at(-1)!,
      }));
    };
    const alertModel = {
      aggregate: jest.fn(async (_pipeline: Array<Record<string, unknown>>) => {
        const queueRows = alerts.filter((row) => row.type === 'ai_rule_queue_threshold');
        const incidents = groupedAlerts(queueRows);
        const by = (
          idKey: 'cameraId' | 'zoneId' | 'floorId',
          nameKey: 'cameraName' | 'zoneName' | 'floorName',
        ) => {
          const counts = new Map<string, { id: string; name: string | undefined; count: number }>();
          for (const item of incidents) {
            const id = item.latest[idKey];
            if (typeof id !== 'string') continue;
            const current = counts.get(id) ?? { id, name: item.latest[nameKey], count: 0 };
            current.count += 1;
            counts.set(id, current);
          }
          return [...counts.values()];
        };
        return [
          {
            totals: [
              {
                total: incidents.length,
                detectionTotal: queueRows.length,
                newTotal: 1,
                ongoingTotal: 1,
                openTotal: 2,
              },
            ],
            byFloor: by('floorId', 'floorName'),
            byZone: by('zoneId', 'zoneName'),
            byCamera: by('cameraId', 'cameraName'),
            byRule: [
              {
                ruleId: 'queue-rule',
                ruleName: 'Gate queue',
                ruleIntent: 'queue_zone',
                count: incidents.length,
              },
            ],
            items: incidents.map(({ detections, latest }) => ({
              id: latest.incidentId ?? latest.id,
              incidentId: latest.incidentId,
              detectionCountInRange: detections.length,
              ts: latest.ts,
              status: latest.status,
              cameraId: latest.cameraId,
              cameraName: latest.cameraName,
              floorId: latest.floorId,
              floorName: latest.floorName,
              zoneId: latest.zoneId,
              zoneName: latest.zoneName,
              payload: latest.payload,
            })),
          },
        ];
      }),
    };
    const vehicleModel = {
      aggregate: jest.fn().mockImplementation(async () => {
        const plates = new Set(vehicleDetections.map((row) => row.plateText));
        return [
          {
            totalDetections: vehicleDetections.length,
            uniquePlates: plates.size,
            watchlistHits: vehicleDetections.filter((row) => row.watchlistStatus === 'blacklisted')
              .length,
            whitelisted: vehicleDetections.filter((row) => row.watchlistStatus === 'whitelisted')
              .length,
            unknown: vehicleDetections.filter((row) => row.watchlistStatus === 'unknown').length,
            inbound: vehicleDetections.filter((row) => row.direction === 'inbound').length,
            outbound: vehicleDetections.filter((row) => row.direction === 'outbound').length,
            unknownDirection: vehicleDetections.filter((row) => row.direction === 'unknown').length,
            cameraCount: new Set(vehicleDetections.map((row) => row.cameraId)).size,
          },
        ];
      }),
    };
    const visitModel = {
      aggregate: jest.fn().mockImplementation(async () => [
        {
          totalVisits: visits.length,
          uniqueVehicles: new Set(visits.map((row) => row.normalizedPlateText)).size,
          monitoredHits: visits.filter((row) => row.policyStatus === 'monitor').length,
          restrictedHits: visits.filter((row) => row.policyStatus === 'restrict').length,
          averageDwellMinutes: 6,
        },
      ]),
    };
    const queries = Object.assign(Object.create(AnalyticsQueriesService.prototype), {
      perimeterModel,
      eventModel,
      alertModel,
      agentModel: {
        find: jest.fn(() => ({
          select: jest.fn().mockReturnThis(),
          lean: jest.fn().mockResolvedValue([{ id: 'floor-a', name: 'Ground Floor' }]),
        })),
      },
      lnprEventModel: vehicleModel,
      lprVisitSessionModel: visitModel,
    }) as AnalyticsQueriesService;
    const [people, directory, leaderboards, history, queue, vehicles, visitSummary] =
      await Promise.all([
        queries.getKpis('tenant-a'),
        queries.getDirectory('tenant-a'),
        queries.getLeaderboards('tenant-a'),
        queries.getTrends('tenant-a', 'day'),
        queries.getQueueBreaches('tenant-a', {
          from: String(now - 1_000),
          to: String(now + 1_000),
        }),
        queries.getLnprStats('tenant-a'),
        queries.getLprVisitSummary('tenant-a'),
      ]);
    const incidentBreakdown = [
      'ai_rule_queue_threshold',
      'crowd_alert',
      'ai_rule_restricted_presence',
    ].map((type) => {
      const rows = alerts.filter((row) => row.type === type);
      return {
        type,
        incidents: groupedAlerts(rows).length,
        detections: rows.length,
        unit: 'incidents',
      };
    });
    const figures = {
      people: {
        readings: leaderboards.directAreaReadings,
        unit: 'people',
        totalVisitors: people.totalVisitors,
      },
      crossings: {
        mallEntries: history.data[0].entries,
        mallExits: history.data[0].exits,
        storeEntries: directory.stores[0].storeEntries,
        unit: 'crossings',
      },
      queueCrowdAndRestrictedZones: incidentBreakdown,
      queueApi: { incidents: queue.total, detections: queue.detectionTotal, metric: queue.metric },
      dwell: leaderboards.topDwell,
      vehicles: {
        detections: vehicles.totalDetections,
        uniqueVehicles: vehicles.uniquePlates,
        cameras: vehicles.cameraCount,
        detectionUnit: 'detections',
        cameraUnit: 'cameras',
      },
      cameras: { lprCamerasObserved: vehicles.cameraCount, unit: 'cameras' },
      history: {
        buckets: history.data.length,
        entries: history.data[0].entries,
        exits: history.data[0].exits,
        averagePeople: history.data[0].avg_occupancy,
        peakPeople: history.data[0].peak_occupancy,
      },
      visits: {
        count: visitSummary.totalVisits,
        uniqueVehicles: visitSummary.uniqueVehicles,
        restrictedVisits: visitSummary.restrictedHits,
        averageDwellMinutes: visitSummary.averageDwellMinutes,
        unit: 'visits',
      },
    };

    expect(figures).toEqual({
      people: {
        readings: [
          { name: 'Store A', value: 12, unit: 'people' },
          { name: 'Lobby', value: 6, unit: 'people' },
        ],
        unit: 'people',
        totalVisitors: null,
      },
      crossings: { mallEntries: 6, mallExits: 2, storeEntries: 96, unit: 'crossings' },
      queueCrowdAndRestrictedZones: [
        { type: 'ai_rule_queue_threshold', incidents: 2, detections: 3, unit: 'incidents' },
        { type: 'crowd_alert', incidents: 1, detections: 2, unit: 'incidents' },
        { type: 'ai_rule_restricted_presence', incidents: 1, detections: 2, unit: 'incidents' },
      ],
      queueApi: { incidents: 2, detections: 3, metric: 'grouped_incidents' },
      dwell: [
        { name: 'Store A', value: 180, unit: 'minutes' },
        { name: 'Lobby', value: 120, unit: 'minutes' },
      ],
      vehicles: {
        detections: 3,
        uniqueVehicles: 2,
        cameras: 2,
        detectionUnit: 'detections',
        cameraUnit: 'cameras',
      },
      cameras: { lprCamerasObserved: 2, unit: 'cameras' },
      history: { buckets: 1, entries: 6, exits: 2, averagePeople: 9, peakPeople: 12 },
      visits: {
        count: 2,
        uniqueVehicles: 2,
        restrictedVisits: 1,
        averageDwellMinutes: 6,
        unit: 'visits',
      },
    });
    expect(queue.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ incidentId: 'queue-1', detectionCountInRange: 2 }),
        expect.objectContaining({ id: 'queue-legacy', detectionCountInRange: 1 }),
      ]),
    );
    expect(eventModel.aggregate).toHaveBeenCalled();
    const reportPipeline = alertModel.aggregate.mock.calls[0][0] as Array<{
      $facet?: { totals: Array<{ $group: { detectionCountInRange: unknown } }> };
    }>;
    expect(reportPipeline[2].$facet?.totals[0].$group.detectionCountInRange).toEqual({ $sum: 1 });
  });
});
