import { TENANT_PURGE_OWNED_COLLECTIONS } from '@veyviz/contracts';
import { AnalyticsQueriesService } from './analytics-queries.service';
import { MeasurementConfigProjectionService } from './measurement-config-projection.service';
import {MeasurementV2Service} from './measurement-v2.service';
import {MEASUREMENT_V2_DURABLE_MODELS,MEASUREMENT_V2_PURGE_KEYS} from '../models/measurement-v2.model';
import { QueueIncidentProjectionService } from '../queue-provenance/queue-projection.service';

describe('AnalyticsQueriesService LNPR', () => {
  function mockLeanResult<T>(value: T) {
    return {
      lean: jest.fn().mockResolvedValue(value),
    };
  }

  it('returns perimeter calibration correlation fields unchanged', async () => {
    const findChain = mockLeanResult([
      {
        id: 'cam-1_p1',
        tenantId: 'tenant-a',
        type: 'perimeter',
        cameraId: 'cam-1',
        label: 'Lobby Density',
        polygonCalibrationId: 'cal_poly_lobby_density',
        calibrationVersion: 7,
        topologyCursor: '123',
      },
    ]);
    const perimeterModel = {
      find: jest.fn().mockReturnValue(findChain),
    };
    const service = new AnalyticsQueriesService(
      perimeterModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.listPerimeters('tenant-a')).resolves.toEqual({
      crossingTotals: {
        status: 'unavailable',
        reason: 'saved_site_reporting_window_required',
        source: 'operator_facts_required',
      },
      items: [
        expect.objectContaining({
          id: 'cam-1_p1',
          polygonCalibrationId: 'cal_poly_lobby_density',
          calibrationVersion: 7,
          topologyCursor: '123',
        }),
      ],
    });
  });

  it('returns history calibration correlation fields unchanged', async () => {
    const findChain = {
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([
        {
          perimeterId: 'cam-1_f1',
          tenantId: 'tenant-a',
          type: 'footfall',
          countIn: 1,
          lineCalibrationId: 'cal_line_main_entrance',
          calibrationVersion: 7,
          topologyCursor: '123',
        },
      ]),
    };
    const eventModel = {
      find: jest.fn().mockReturnValue(findChain),
    };
    const service = new AnalyticsQueriesService(
      {} as never,
      eventModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.getHistory('tenant-a', 'cam-1_f1')).resolves.toEqual({
      items: [
        expect.objectContaining({
          perimeterId: 'cam-1_f1',
          lineCalibrationId: 'cal_line_main_entrance',
          calibrationVersion: 7,
          topologyCursor: '123',
        }),
      ],
    });
  });

  it('resolves canonical camera unit history to short camera perimeter history when registry row is absent', async () => {
    const eventRows = [
      {
        _id: 9,
        entries: 7,
        exits: 2,
        entrySamples: 1,
        exitSamples: 1,
        directReading: 4,
        peakDirectReading: 6,
        directSamples: 1,
      },
    ];
    const eventModel = {
      aggregate: jest.fn((pipeline: Array<Record<string, unknown>>) => {
        const match = pipeline.find((stage) => '$match' in stage)?.$match as
          | Record<string, unknown>
          | undefined;
        const group = pipeline.find((stage) => '$group' in stage)?.$group as
          | Record<string, unknown>
          | undefined;
        if (group && 'averageDirectReading' in group) {
          return Promise.resolve([]);
        }
        const perimeterFilter = match?.perimeterId as { $in?: string[] } | undefined;
        if (Array.isArray(perimeterFilter?.$in) && perimeterFilter.$in.includes('cam-03_f1')) {
          return Promise.resolve(eventRows);
        }
        return Promise.resolve([]);
      }),
    };
    const perimeterModel = {
      find: jest.fn((query: Record<string, unknown>) => {
        const cameraFilter = query.cameraId as { $in?: string[] } | undefined;
        const cameraIds = Array.isArray(cameraFilter?.$in) ? cameraFilter.$in : [];
        const rows = cameraIds.includes('cam-03') ? [{ id: 'cam-03_f1' }] : [];
        return {
          select: jest.fn().mockReturnThis(),
          lean: jest.fn().mockResolvedValue(rows),
        };
      }),
    };
    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(null),
      }),
    };

    const service = new AnalyticsQueriesService(
      perimeterModel as never,
      eventModel as never,
      {} as never,
      {} as never,
      cameraModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.getUnitHistory('tenant-a', 'full-screen-cinemas-ground-cam-03', 'day', 'camera'),
    ).resolves.toEqual({
      trendData: [
        {
          label: '9:00',
          entries: 7,
          exits: 2,
          directReading: 4,
          peakDirectReading: 6,
        },
      ],
      patternData: [],
    });
    expect(perimeterModel.find).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraId: expect.objectContaining({
          $in: expect.arrayContaining(['cam-03']),
        }),
      }),
    );
  });

  it('returns shared camera lens data for canonical camera ids with scoped short ids', async () => {
    const now = Date.now();
    const perimeterRows = [
      {
        id: 'cam-03_line_main',
        tenantId: 'tenant-a',
        type: 'footfall',
        cameraId: 'cam-03',
        label: 'Main entry line',
        zoneName: 'Entrance',
        totalIn: 12,
        totalOut: 4,
        is_mall_entry: true,
        lastUpdated: now,
      },
      {
        id: 'cam-03_perimeter_lobby',
        tenantId: 'tenant-a',
        type: 'perimeter',
        cameraId: 'cam-03',
        label: 'Lobby occupancy',
        zoneName: 'Lobby',
        latestCount: 7,
        category: 'common',
        lastUpdated: now,
      },
    ];
    const perimeterModel = {
      find: jest.fn((query: Record<string, unknown>) => {
        expect(query).toEqual(
          expect.objectContaining({
            tenantId: 'tenant-a',
            cameraId: expect.objectContaining({
              $in: expect.arrayContaining(['cam-03']),
            }),
          }),
        );
        return {
          lean: jest.fn().mockResolvedValue(perimeterRows),
        };
      }),
    };
    const alertModel = {
      aggregate: jest.fn().mockResolvedValue([{ _id: { hour: 13, type: 'suspicious' }, total: 2 }]),
    };

    const service = new AnalyticsQueriesService(
      perimeterModel as never,
      {} as never,
      alertModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.getCameraAnalytics('tenant-a', 'full-screen-cinemas-ground-cam-03', [
        'full-screen-cinemas-ground-cam-03',
      ]),
    ).resolves.toMatchObject({
      cameraId: 'full-screen-cinemas-ground-cam-03',
      configSummary: {
        totalPerimeters: 1,
        totalLines: 1,
        items: [
          expect.objectContaining({ id: 'cam-03_line_main', type: 'Tripwire' }),
          expect.objectContaining({ id: 'cam-03_perimeter_lobby', type: 'Perimeter' }),
        ],
      },
      directionalFlow: [
        expect.objectContaining({
          id: 'cam-03_line_main',
          totalIn: null,
          totalOut: null,
          net: null,
          direction: 'unavailable',
        }),
      ],
      livePerimeters: [
        expect.objectContaining({
          id: 'cam-03_perimeter_lobby',
          directReading: 7,
          status: 'available',
          isStale: false,
        }),
      ],
    });
    expect(alertModel.aggregate).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          $match: expect.objectContaining({
            tenantId: 'tenant-a',
            cameraId: expect.objectContaining({
              $in: expect.arrayContaining(['cam-03']),
            }),
          }),
        }),
      ]),
    );
  });

  it('resolves shared camera lens data from tenant-scoped short camera ids', async () => {
    const now = Date.now();
    const canonicalCameraId = 'full-screen-cinemas-ground-cam-03';
    const perimeterRows = [
      {
        id: `${canonicalCameraId}_line_main`,
        tenantId: 'tenant-a',
        type: 'footfall',
        cameraId: canonicalCameraId,
        label: 'Main entry line',
        totalIn: 12,
        totalOut: 4,
        is_mall_entry: true,
        lastUpdated: now,
      },
      {
        id: `${canonicalCameraId}_perimeter_lobby`,
        tenantId: 'tenant-a',
        type: 'perimeter',
        cameraId: canonicalCameraId,
        label: 'Lobby occupancy',
        latestCount: 7,
        category: 'common',
        lastUpdated: now,
      },
    ];
    const perimeterModel = {
      find: jest.fn((query: Record<string, unknown>) => {
        expect(query).toEqual(
          expect.objectContaining({
            tenantId: 'tenant-a',
            cameraId: expect.objectContaining({
              $in: expect.arrayContaining([canonicalCameraId]),
            }),
          }),
        );
        return {
          lean: jest.fn().mockResolvedValue(perimeterRows),
        };
      }),
    };
    const alertModel = {
      aggregate: jest.fn().mockResolvedValue([]),
    };
    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue({
          id: canonicalCameraId,
          cameraId: 'cam-03',
        }),
      }),
    };

    const service = new AnalyticsQueriesService(
      perimeterModel as never,
      {} as never,
      alertModel as never,
      {} as never,
      cameraModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.getCameraAnalytics('tenant-a', 'cam-03', [canonicalCameraId]);

    expect(cameraModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      $or: [{ id: { $in: expect.any(Array) } }, { cameraId: { $in: expect.any(Array) } }],
    });
    expect(result.configSummary.totalLines).toBe(1);
    expect(result.configSummary.totalPerimeters).toBe(1);
    expect(result.directionalFlow).toHaveLength(1);
    expect(result.livePerimeters).toHaveLength(1);
  });

  it('queries canonical shared camera lens rows when allowed scope contains the short camera id', async () => {
    const canonicalCameraId = 'full-screen-cinemas-ground-cam-03';
    const perimeterRows = [
      {
        id: `${canonicalCameraId}_line_main`,
        tenantId: 'tenant-a',
        type: 'footfall',
        cameraId: canonicalCameraId,
        label: 'Main entry line',
      },
      {
        id: `${canonicalCameraId}_perimeter_lobby`,
        tenantId: 'tenant-a',
        type: 'perimeter',
        cameraId: canonicalCameraId,
        label: 'Lobby occupancy',
      },
    ];
    const perimeterModel = {
      find: jest.fn((query: Record<string, unknown>) => {
        expect(query).toEqual(
          expect.objectContaining({
            tenantId: 'tenant-a',
            cameraId: expect.objectContaining({
              $in: expect.arrayContaining([canonicalCameraId]),
            }),
          }),
        );
        return {
          lean: jest.fn().mockResolvedValue(perimeterRows),
        };
      }),
    };
    const alertModel = {
      aggregate: jest.fn().mockResolvedValue([]),
    };
    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue({
          id: canonicalCameraId,
          cameraId: 'cam-03',
        }),
      }),
    };

    const service = new AnalyticsQueriesService(
      perimeterModel as never,
      {} as never,
      alertModel as never,
      {} as never,
      cameraModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.getCameraAnalytics('tenant-a', 'cam-03', ['cam-03']);

    expect(result.configSummary.totalLines).toBe(1);
    expect(result.configSummary.totalPerimeters).toBe(1);
    expect(result.directionalFlow).toHaveLength(1);
    expect(result.livePerimeters).toHaveLength(1);
  });

  it('queries canonical shared camera lens rows from allowed scope when camera projection is missing', async () => {
    const canonicalCameraId = 'full-screen-cinemas-ground-cam-03';
    const perimeterRows = [
      {
        id: `${canonicalCameraId}_line_main`,
        tenantId: 'tenant-a',
        type: 'footfall',
        cameraId: canonicalCameraId,
        label: 'Main entry line',
      },
      {
        id: `${canonicalCameraId}_perimeter_lobby`,
        tenantId: 'tenant-a',
        type: 'perimeter',
        cameraId: canonicalCameraId,
        label: 'Lobby occupancy',
      },
    ];
    const perimeterModel = {
      find: jest.fn((query: Record<string, unknown>) => {
        expect(query).toEqual(
          expect.objectContaining({
            tenantId: 'tenant-a',
            cameraId: expect.objectContaining({
              $in: expect.arrayContaining([canonicalCameraId]),
            }),
          }),
        );
        return {
          lean: jest.fn().mockResolvedValue(perimeterRows),
        };
      }),
    };
    const alertModel = {
      aggregate: jest.fn().mockResolvedValue([]),
    };
    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(null),
      }),
    };

    const service = new AnalyticsQueriesService(
      perimeterModel as never,
      {} as never,
      alertModel as never,
      {} as never,
      cameraModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.getCameraAnalytics('tenant-a', 'cam-03', [
      canonicalCameraId,
      'cam-03',
    ]);

    expect(result.configSummary.totalLines).toBe(1);
    expect(result.configSummary.totalPerimeters).toBe(1);
    expect(result.directionalFlow).toHaveLength(1);
    expect(result.livePerimeters).toHaveLength(1);
  });

  it('returns empty shared camera lens data when the camera is outside the allowed scope', async () => {
    const perimeterModel = {
      find: jest.fn(),
    };
    const alertModel = {
      aggregate: jest.fn(),
    };

    const service = new AnalyticsQueriesService(
      perimeterModel as never,
      {} as never,
      alertModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.getCameraAnalytics(
      'tenant-a',
      'full-screen-cinemas-ground-cam-03',
      ['pukalakkatt-builders-edappally-cam-01'],
    );

    expect(result).toMatchObject({
      cameraId: 'full-screen-cinemas-ground-cam-03',
      configSummary: {
        totalPerimeters: 0,
        totalLines: 0,
        items: [],
      },
      directionalFlow: [],
      livePerimeters: [],
    });
    expect(result.alertDensity).toHaveLength(24);
    expect(result.alertDensity.every((bucket) => bucket.total === 0)).toBe(true);
    expect(result.alertDensity.every((bucket) => Object.keys(bucket.byType).length === 0)).toBe(
      true,
    );
    expect(perimeterModel.find).not.toHaveBeenCalled();
    expect(alertModel.aggregate).not.toHaveBeenCalled();
  });

  it('returns paginated lnpr events newest first', async () => {
    const findChain = {
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([
        {
          id: 'lnpr-2',
          tenantId: 'tenant-a',
          cameraId: 'gate-cam-01',
          cameraName: 'Gate Cam 01',
          agentId: 'gate-floor-agent',
          zoneId: 'gate-zone',
          zoneName: 'Gate',
          ts: 1_770_000_000_000,
          plateText: 'DL10CV8821',
          confidence: 0.984,
          direction: 'inbound',
          bbox: [0.35, 0.4, 0.15, 0.12],
          watchlistStatus: 'blacklisted',
          watchlistLabel: 'Denied vehicle',
          vehicleClass: 'sedan',
        },
      ]),
    };
    const lnprEventModel = {
      countDocuments: jest.fn().mockResolvedValue(1),
      find: jest.fn().mockReturnValue(findChain),
      aggregate: jest.fn(),
    };

    const service = new AnalyticsQueriesService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      lnprEventModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.getLnprEvents(
      'tenant-a',
      'gate-cam-01',
      '1769990000000',
      '1770010000000',
      '2',
      '25',
      ['gate-cam-01'],
    );

    expect(lnprEventModel.countDocuments).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a' }),
    );
    expect(findChain.sort).toHaveBeenCalledWith({ ts: -1 });
    expect(findChain.skip).toHaveBeenCalledWith(25);
    expect(findChain.limit).toHaveBeenCalledWith(25);
    expect(result.meta).toEqual({ page: 2, limit: 25, total: 1 });
    expect(result.data[0]).toEqual(
      expect.objectContaining({
        id: 'lnpr-2',
        cameraId: 'gate-cam-01',
        plateText: 'DL10CV8821',
        ts: '2026-02-02T02:40:00.000Z',
      }),
    );
  });

  it('returns zero results when the requested camera is outside the allowed scope', async () => {
    const lnprEventModel = {
      countDocuments: jest.fn(),
      find: jest.fn(),
      aggregate: jest.fn(),
    };

    const service = new AnalyticsQueriesService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      lnprEventModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.getLnprEvents(
        'tenant-a',
        'restricted-cam',
        undefined,
        undefined,
        undefined,
        undefined,
        ['allowed-cam'],
      ),
    ).resolves.toEqual({
      data: [],
      meta: {
        page: 1,
        limit: 50,
        total: 0,
      },
    });
    expect(lnprEventModel.countDocuments).not.toHaveBeenCalled();
    expect(lnprEventModel.find).not.toHaveBeenCalled();
  });

  it('returns scoped lnpr stats', async () => {
    const lnprEventModel = {
      countDocuments: jest.fn(),
      find: jest.fn(),
      aggregate: jest.fn().mockResolvedValue([
        {
          totalDetections: 4,
          uniquePlates: 3,
          watchlistHits: 1,
          whitelisted: 2,
          unknown: 1,
          inbound: 2,
          outbound: 1,
          unknownDirection: 1,
          cameraCount: 2,
        },
      ]),
    };

    const service = new AnalyticsQueriesService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      lnprEventModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.getLnprStats(
        'tenant-a',
        'gate-cam-01',
        '1769990000000',
        '1770010000000',
        ['gate-cam-01'],
        'floor-a',
      ),
    ).resolves.toEqual({
      totalDetections: 4,
      uniquePlates: 3,
      watchlistHits: 1,
      whitelisted: 2,
      unknown: 1,
      inbound: 2,
      outbound: 1,
      unknownDirection: 1,
      cameraCount: 2,
    });
    expect(lnprEventModel.aggregate).toHaveBeenCalledWith(
      expect.arrayContaining([
        {
          $match: expect.objectContaining({
            tenantId: 'tenant-a',
            cameraId: { $in: ['gate-cam-01'] },
            agentId: 'floor-a',
          }),
        },
      ]),
    );
  });

  it('does not coerce missing alert categories into operational infrastructure totals', async () => {
    const perimeterModel = {
      distinct: jest.fn().mockResolvedValue(['floor-a']),
      aggregate: jest.fn().mockResolvedValue([{ total: 1 }]),
    };
    const agentFindChain = {
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([{ id: 'floor-a', name: 'Floor A' }]),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(agentFindChain),
    };
    const alertModel = {
      aggregate: jest
        .fn()
        .mockResolvedValueOnce([
          { _id: { name: 'floor-a', category: 'suspicious' }, count: 2 },
          { _id: { name: 'floor-a', category: null }, count: 4 },
        ])
        .mockResolvedValueOnce([
          { _id: { name: 'Zone A', category: 'operational' }, count: 1 },
          { _id: { name: 'Zone A', category: null }, count: 3 },
        ]),
    };

    const service = new AnalyticsQueriesService(
      perimeterModel as never,
      {} as never,
      alertModel as never,
      agentModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.getInfrastructure('tenant-a')).resolves.toEqual({
      floors: 1,
      stores: 1,
      storesPerFloor: 1,
      alertCountMetric: 'grouped_incidents',
      alertsByFloor: [{ name: 'Floor A', count: 2, category: 'suspicious' }],
      alertsByZone: [{ name: 'Zone A', count: 1, category: 'operational' }],
    });
    const [floorPipeline, zonePipeline] = alertModel.aggregate.mock.calls.map(
      ([pipeline]) => pipeline,
    );
    expect(floorPipeline[2].$group._id).toEqual({
      $cond: [
        {
          $and: [{ $eq: [{ $type: '$incidentId' }, 'string'] }, { $ne: ['$incidentId', ''] }],
        },
        { $concat: ['incident:', '$incidentId'] },
        { $concat: ['alert:', { $toString: { $ifNull: ['$id', '$_id'] } }] },
      ],
    });
    expect(zonePipeline[2].$group._id).toEqual(floorPipeline[2].$group._id);
  });

  it('returns source-backed queue breach totals with rule provenance filters and camera scope', async () => {
    const alertModel = {
      aggregate: jest.fn().mockResolvedValue([
        {
          totals: [{ total: 1, detectionTotal: 2, newTotal: 0, ongoingTotal: 1, openTotal: 1 }],
          byFloor: [{ id: 'floor-a', name: 'Floor A', count: 1 }],
          byZone: [{ id: 'zone-1', name: 'Queue Zone', count: 1 }],
          byCamera: [{ id: 'cam-1', name: 'Gate Cam', count: 1 }],
          byRule: [
            {
              ruleId: 'rule-queue-1',
              ruleName: 'Gate queue too long',
              ruleIntent: 'queue_zone',
              geometryId: 'geom-queue-1',
              calibrationVersion: 12,
              count: 1,
            },
          ],
          items: [
            {
              id: 'incident-queue-1',
              incidentId: 'incident-queue-1',
              detectionCountInRange: 2,
              ts: 1_772_481_600_000,
              status: 'open',
              severity: 'high',
              siteId: 'site-1',
              floorId: 'floor-a',
              floorName: 'Floor A',
              zoneId: 'zone-1',
              zoneName: 'Queue Zone',
              cameraId: 'cam-1',
              cameraName: 'Gate Cam',
              payload: {
                aiRule: {
                  intent: 'queue_zone',
                  ruleId: 'rule-queue-1',
                  ruleName: 'Gate queue too long',
                  geometryId: 'geom-queue-1',
                  calibrationVersion: 12,
                  criteriaHash: 'sha256:queue',
                  criteriaSummary: 'Queue depth >= 8',
                  metrics: {
                    queueDepth: 11,
                    occupancy: 14,
                    subjectCount: 12,
                  },
                },
              },
            },
          ],
        },
      ]),
    };
    const service = new AnalyticsQueriesService(
      {} as never,
      {} as never,
      alertModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.getQueueBreaches(
        'tenant-a',
        {
          from: '1772481600000',
          to: '1772567999999',
          siteId: 'site-1',
          floorId: 'floor-a',
          zoneId: 'zone-1',
          cameraId: 'cam-1',
          ruleIntent: 'queue_zone',
          ruleId: 'rule-queue-1',
          geometryId: 'geom-queue-1',
          calibrationVersion: '12',
        },
        ['cam-1'],
      ),
    ).resolves.toEqual({
      total: 1,
      detectionTotal: 2,
      newTotal: 0,
      ongoingTotal: 1,
      openTotal: 1,
      metric: 'grouped_incidents',
      timeBasis: 'detection_event_time',
      from: 1_772_481_600_000,
      to: 1_772_567_999_999,
      byFloor: [{ id: 'floor-a', name: 'Floor A', count: 1 }],
      byZone: [{ id: 'zone-1', name: 'Queue Zone', count: 1 }],
      byCamera: [{ id: 'cam-1', name: 'Gate Cam', count: 1 }],
      byRule: [
        {
          ruleId: 'rule-queue-1',
          ruleName: 'Gate queue too long',
          ruleIntent: 'queue_zone',
          geometryId: 'geom-queue-1',
          calibrationVersion: 12,
          count: 1,
        },
      ],
      items: [
        expect.objectContaining({
          id: 'incident-queue-1',
          incidentId: 'incident-queue-1',
          detectionCountInRange: 2,
          ruleIntent: 'queue_zone',
          ruleId: 'rule-queue-1',
          geometryId: 'geom-queue-1',
          calibrationVersion: 12,
          queueDepth: 11,
          directReading: 14,
          subjectCount: 12,
        }),
      ],
    });

    expect(alertModel.aggregate).toHaveBeenCalledWith(
      expect.arrayContaining([
        {
          $match: expect.objectContaining({
            tenantId: 'tenant-a',
            $or: [
              { type: 'ai_rule_queue_threshold' },
              {
                'payload.aiRule.thresholdType': 'ai_rule_queue_threshold',
              },
            ],
            ts: { $gte: 1_772_481_600_000, $lte: 1_772_567_999_999 },
            siteId: 'site-1',
            floorId: 'floor-a',
            zoneId: 'zone-1',
            cameraId: { $in: ['cam-1'] },
            'payload.aiRule.intent': 'queue_zone',
            'payload.aiRule.ruleId': 'rule-queue-1',
            'payload.aiRule.geometryId': 'geom-queue-1',
            'payload.aiRule.calibrationVersion': 12,
          }),
        },
      ]),
    );
  });

  it('returns visit sessions with entry, exit, and recording evidence intact', async () => {
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          _id: 'session-1',
          tenantId: 'tenant-a',
          siteId: 'site-1',
          plateText: 'DL10CV8821',
          normalizedPlateText: 'DL10CV8821',
          cameraId: 'gate-floor-agent-cam-1',
          cameraName: 'Gate Cam 01',
          agentId: 'gate-floor-agent',
          zoneId: 'gate-zone',
          zoneName: 'Gate',
          entryAt: 1_770_000_000_000,
          firstDetectionAt: 1_770_000_000_000,
          latestDetectionAt: 1_770_000_120_000,
          detectionCount: 3,
          exitAt: 1_770_000_120_000,
          durationSeconds: 120,
          status: 'exited',
          policyStatus: 'monitor',
          confidence: 0.98,
          direction: 'outbound',
          watchlistStatus: 'blacklisted',
          watchlistLabel: 'Denied vehicle',
          vehicleClass: 'sedan',
          aiRuleId: 'rule_lpr_gate_1',
          aiRuleGeometryId: 'cal_line_lpr_gate_1',
          aiRuleLineId: 'cal_line_lpr_gate_1',
          criteriaHash: 'sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
          criteriaRevisionId: 'crit-lpr-1',
          sourceEventId: 'evt-lpr-1',
          calibrationVersion: 12,
          topologyCursor: 'TS-12',
          lastSeenCameraId: 'gate-floor-agent-cam-2',
          pairingReason: 'bidirectional_explicit_outbound_paired',
          snapshots: [
            { tag: 'entry', ts: 1_770_000_000_000, imageUrl: 'https://example.test/entry.jpg' },
            { tag: 'pass', ts: 1_770_000_030_000, imageUrl: 'https://example.test/pass.jpg' },
            { tag: 'exit', ts: 1_770_000_120_000, imageUrl: 'https://example.test/exit.jpg' },
          ],
          recording: {
            url: 'https://example.test/clip.mp4',
            mimeType: 'video/mp4',
            durationSeconds: 120,
          },
        }),
      }),
    };

    const service = new AnalyticsQueriesService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      lprVisitSessionModel as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.getLprVisitSession('tenant-a', 'session-1');

    expect(lprVisitSessionModel.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        $or: [{ id: 'session-1' }, { _id: 'session-1' }],
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        id: 'session-1',
        siteId: 'site-1',
        cameraId: 'gate-floor-agent-cam-1',
        status: 'exited',
        direction: 'outbound',
        aiRuleId: 'rule_lpr_gate_1',
        aiRuleGeometryId: 'cal_line_lpr_gate_1',
        aiRuleLineId: 'cal_line_lpr_gate_1',
        criteriaHash: 'sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
        criteriaRevisionId: 'crit-lpr-1',
        sourceEventId: 'evt-lpr-1',
        calibrationVersion: 12,
        topologyCursor: 'TS-12',
        firstDetectionAt: '2026-02-02T02:40:00.000Z',
        latestDetectionAt: '2026-02-02T02:42:00.000Z',
        detectionCount: 3,
        lastSeenCameraId: 'gate-floor-agent-cam-2',
        pairingReason: 'bidirectional_explicit_outbound_paired',
        entrySnapshot: expect.objectContaining({
          tag: 'entry',
          ts: '2026-02-02T02:40:00.000Z',
          imageUrl: 'https://example.test/entry.jpg',
        }),
        exitSnapshot: expect.objectContaining({
          tag: 'exit',
          ts: '2026-02-02T02:42:00.000Z',
          imageUrl: 'https://example.test/exit.jpg',
        }),
        recording: expect.objectContaining({
          source: 'ai-service',
          url: 'https://example.test/clip.mp4',
          playable: true,
          downloadable: true,
          mimeType: 'video/mp4',
          durationSeconds: 120,
        }),
        snapshots: [
          expect.objectContaining({ tag: 'entry', imageUrl: 'https://example.test/entry.jpg' }),
          expect.objectContaining({ tag: 'pass', imageUrl: 'https://example.test/pass.jpg' }),
          expect.objectContaining({ tag: 'exit', imageUrl: 'https://example.test/exit.jpg' }),
        ],
      }),
    );
  });

  it('reloads visitor-log updates with the tenant boundary intact', async () => {
    const initialSession = {
      _id: 'session-1',
      tenantId: 'tenant-a',
      plateText: 'DL10CV8821',
      normalizedPlateText: 'DL10CV8821',
      cameraId: 'gate-cam-01',
      agentId: 'gate-agent',
      entryAt: 1_770_000_000_000,
      status: 'open',
    };
    const updatedSession = {
      ...initialSession,
      visitorLog: [{ id: 'visitor-1', purpose: 'delivery', createdAt: 1_770_000_010_000 }],
    };
    const lprVisitSessionModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue(initialSession) })
        .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue(updatedSession) }),
      findById: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(updatedSession) }),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 1, modifiedCount: 1 }),
    };
    const service = new AnalyticsQueriesService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      lprVisitSessionModel as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.appendLprVisitorLog('tenant-a', 'session-1', { purpose: 'delivery' });

    expect(lprVisitSessionModel.updateOne).toHaveBeenCalledWith(
      { _id: 'session-1', tenantId: 'tenant-a' },
      expect.objectContaining({ $push: expect.any(Object) }),
    );
    expect(lprVisitSessionModel.findOne).toHaveBeenLastCalledWith({
      _id: 'session-1',
      tenantId: 'tenant-a',
    });
    expect(lprVisitSessionModel.findById).not.toHaveBeenCalled();
  });

  it('reloads authority-flag updates with the tenant boundary intact', async () => {
    const initialSession = {
      _id: 'session-2',
      tenantId: 'tenant-a',
      plateText: 'DL10CV8821',
      normalizedPlateText: 'DL10CV8821',
      cameraId: 'gate-cam-01',
      agentId: 'gate-agent',
      entryAt: 1_770_000_000_000,
      status: 'open',
    };
    const updatedSession = {
      ...initialSession,
      operatorActions: [
        {
          id: 'action-1',
          action: 'authority_flag',
          reason: 'deny-list',
          createdAt: 1_770_000_010_000,
        },
      ],
    };
    const lprVisitSessionModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue(initialSession) })
        .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue(updatedSession) }),
      findById: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(updatedSession) }),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 1, modifiedCount: 1 }),
    };
    const analyticsService = {
      notifyLprAuthorityFlag: jest.fn().mockResolvedValue(undefined),
    };
    const service = new AnalyticsQueriesService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      lprVisitSessionModel as never,
      {} as never,
      {} as never,
      analyticsService as never,
    );

    await service.flagLprVisitToAuthorities('tenant-a', 'session-2', { reason: 'deny-list' });

    expect(lprVisitSessionModel.updateOne).toHaveBeenCalledWith(
      { _id: 'session-2', tenantId: 'tenant-a' },
      expect.objectContaining({ $push: expect.any(Object) }),
    );
    expect(lprVisitSessionModel.findOne).toHaveBeenLastCalledWith({
      _id: 'session-2',
      tenantId: 'tenant-a',
    });
    expect(lprVisitSessionModel.findById).not.toHaveBeenCalled();
  });

  it('reloads visit-decision updates with the tenant boundary intact', async () => {
    const initialSession = {
      _id: 'session-3',
      tenantId: 'tenant-a',
      plateText: 'MH12AB7777',
      normalizedPlateText: 'MH12AB7777',
      cameraId: 'gate-cam-01',
      cameraName: 'Gate Camera 01',
      agentId: 'gate-agent',
      siteId: 'site-1',
      zoneId: 'gate-zone',
      zoneName: 'Gate Zone',
      entryAt: 1_770_000_000_000,
      status: 'open',
      policyStatus: 'restrict',
      confidence: 0.93,
      direction: 'inbound',
      watchlistStatus: 'blacklisted',
    };
    const updatedSession = {
      ...initialSession,
      operatorActions: [
        {
          id: 'action-1',
          action: 'visit_decision',
          decision: 'authorized_once',
          notes: 'Manager authorized this visit only',
          createdAt: 1_770_000_010_000,
        },
      ],
    };
    const lprVisitSessionModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue(initialSession) })
        .mockReturnValueOnce({ lean: jest.fn().mockResolvedValue(updatedSession) }),
      findById: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(updatedSession) }),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 1, modifiedCount: 1 }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn(),
      findOneAndUpdate: jest.fn(),
      updateOne: jest.fn(),
    };
    const analyticsService = {
      notifyLprVisitDecision: jest.fn().mockResolvedValue({ inserted: 1 }),
    };
    const service = new AnalyticsQueriesService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      {} as never,
      analyticsService as never,
    );

    const result = await service.recordLprVisitDecision('tenant-a', 'session-3', {
      decision: 'authorized_once',
      notes: 'Manager authorized this visit only',
      actorDisplayName: 'operator@example.test',
      actorId: 'operator-1',
    });

    expect(lprVisitSessionModel.updateOne).toHaveBeenCalledWith(
      { _id: 'session-3', tenantId: 'tenant-a' },
      {
        $push: {
          operatorActions: expect.objectContaining({
            action: 'visit_decision',
            decision: 'authorized_once',
            notes: 'Manager authorized this visit only',
            createdBy: 'operator@example.test',
            createdBySubject: 'operator-1',
          }),
        },
      },
    );
    expect(lprVisitSessionModel.findOne).toHaveBeenLastCalledWith({
      _id: 'session-3',
      tenantId: 'tenant-a',
    });
    expect(lprVisitSessionModel.findById).not.toHaveBeenCalled();
    expect(lprVehiclePolicyModel.findOne).not.toHaveBeenCalled();
    expect(lprVehiclePolicyModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(lprVehiclePolicyModel.updateOne).not.toHaveBeenCalled();
    expect(analyticsService.notifyLprVisitDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        decision: 'authorized_once',
        notes: 'Manager authorized this visit only',
        actorId: 'operator-1',
        actorDisplayName: 'operator@example.test',
        session: expect.objectContaining({
          plateText: 'MH12AB7777',
          cameraId: 'gate-cam-01',
          siteId: 'site-1',
        }),
      }),
    );
    expect(result).toMatchObject({
      policyStatus: 'restrict',
      visitDecisions: [
        expect.objectContaining({
          decision: 'authorized_once',
          notes: 'Manager authorized this visit only',
        }),
      ],
    });
  });
});

describe('AnalyticsQueriesService.purgeTenant', () => {
  /**
   * A fake collection that actually filters by tenantId, so "another tenant's rows survive" is a
   * real assertion over real remaining documents rather than a call-arguments check on a mock.
   */
  function fakeCollection(docs: Array<{ tenantId: string }>) {
    const deleteMany = jest.fn((filter: { tenantId: string }) => {
      const before = docs.length;
      const remaining = docs.filter((d) => d.tenantId !== filter.tenantId);
      docs.length = 0;
      docs.push(...remaining);
      return { exec: jest.fn().mockResolvedValue({ deletedCount: before - remaining.length }) };
    });
    return { deleteMany };
  }

  function buildService(
    perimeters: Array<{ tenantId: string }>,
    events: Array<{ tenantId: string }>,
    configurations: Array<{tenantId:string}> = [],
  ) {
    const perimeterModel = fakeCollection(perimeters);
    const eventModel = fakeCollection(events);
    const configurationModel = fakeCollection(configurations);
    const receiptRows = configurations.map(row => ({ ...row }));
    const receiptModel = fakeCollection(receiptRows);
    const replayRows = configurations.map(row => ({ ...row }));
    const replayCollection = fakeCollection(replayRows);
    Object.assign(perimeterModel, { db: { collection: jest.fn(() => ({
      deleteMany: (filter: { tenantId: string }) => replayCollection.deleteMany(filter).exec(),
    })) } });
    const durableRows=Object.fromEntries(MEASUREMENT_V2_DURABLE_MODELS.map(({name})=>[name,configurations.map(row=>({...row}))]));
    const durableModels=Object.fromEntries(MEASUREMENT_V2_DURABLE_MODELS.map(({name})=>[name,fakeCollection(durableRows[name])]));
    const session = { inTransaction: () => true, withTransaction: async (fn: () => Promise<unknown>) => fn(), endSession: async () => {} };
    const fence = { findOneAndUpdate: () => ({ lean: () => ({ exec: async () => ({}) }) }) };
    Object.assign(durableModels.MeasurementWorkFence, fence);
    const db = { models: { MeasurementWorkFence: durableModels.MeasurementWorkFence, MeasurementConfigHandoffReceiptEntity: receiptModel },
      model: (name: string) => durableModels[name],
      startSession: async () => session };
    Object.assign(configurationModel, { db });
    const queueRows = configurations.map(row => ({ ...row }));
    const queueCursors = configurations.map(row => ({ ...row }));
    const service = new AnalyticsQueriesService(
      perimeterModel as never,
      eventModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      new MeasurementConfigProjectionService(configurationModel as never),
      new MeasurementV2Service(db as never),
      undefined,
      new QueueIncidentProjectionService(fakeCollection(queueRows) as never, fakeCollection(queueCursors) as never),
    );
    return { service, perimeterModel, eventModel,durableRows,replayRows,receiptRows,queueRows,queueCursors };
  }

  // MUTATION PROOF: widen either deleteMany filter to `{}` (or drop `tenantId` from it) and this
  // goes RED — `acme-2`'s rows are asserted to survive, and a filter that matches every tenant
  // deletes them too.
  it('deletes only the target tenant; another tenant survives', async () => {
    const perimeters = [{ tenantId: 'acme-1' }, { tenantId: 'acme-2' }];
    const events = [{ tenantId: 'acme-1' }, { tenantId: 'acme-1' }, { tenantId: 'acme-2' }];
    const configurations=[{tenantId:'acme-1'},{tenantId:'acme-2'}];
    const { service, perimeterModel, eventModel,durableRows,replayRows,receiptRows,queueRows,queueCursors } = buildService(perimeters, events,configurations);

    const deleted = await service.purgeTenant('acme-1');

    expect(deleted).toEqual({ perimeters: 1, perimeterEvents: 2,measurementConfigProjections:1,measurementConfigHandoffReceipts:1,analyticsLegacyReplay:1,analyticsQueueIncidentDetections:1,analyticsQueueIncidentCursors:1,...Object.fromEntries(Object.values(MEASUREMENT_V2_PURGE_KEYS).map(key=>[key,1])) });
    expect(perimeterModel.deleteMany).toHaveBeenCalledWith({ tenantId: 'acme-1' });
    expect(eventModel.deleteMany).toHaveBeenCalledWith({ tenantId: 'acme-1' });
    // acme-2's rows are still there — scoping proof, not merely a call-argument check.
    expect(perimeters).toEqual([{ tenantId: 'acme-2' }]);
    expect(events).toEqual([{ tenantId: 'acme-2' }]);
    expect(configurations).toEqual([{tenantId:'acme-2'}]);
    expect(receiptRows).toEqual([{tenantId:'acme-2'}]);
    expect(replayRows).toEqual([{tenantId:'acme-2'}]);
    expect(queueRows).toEqual([{tenantId:'acme-2'}]);
    expect(queueCursors).toEqual([{tenantId:'acme-2'}]);
    for(const rows of Object.values(durableRows))expect(rows).toEqual([{tenantId:'acme-2'}]);
  });

  // DERIVED, not restated. A hard-coded list here is how `analyticsRollups` survived for months as
  // a declared collection with no model: the literal agreed with the handler, and both were wrong
  // about the world. Reading the declaration means this test cannot drift from it again.
  it('covers exactly the collections the contract declares this owner purges', async () => {
    const { service } = buildService([], []);
    const declared = TENANT_PURGE_OWNED_COLLECTIONS['analytics.tenant.purge'];
    expect(declared.length).toBeGreaterThan(0);
    const deleted = await service.purgeTenant('acme-1');
    expect(Object.keys(deleted).sort()).toEqual([...declared].sort());
  });

  it('is idempotent: a second call against an already-purged tenant answers zero counts', async () => {
    const { service } = buildService([{ tenantId: 'acme-1' }], [{ tenantId: 'acme-1' }], [{ tenantId: 'acme-1' }]);

    const first = await service.purgeTenant('acme-1');
    expect(first).toEqual({ perimeters: 1, perimeterEvents: 1,measurementConfigProjections:1,measurementConfigHandoffReceipts:1,analyticsLegacyReplay:1,analyticsQueueIncidentDetections:1,analyticsQueueIncidentCursors:1,...Object.fromEntries(Object.values(MEASUREMENT_V2_PURGE_KEYS).map(key=>[key,1])) });

    const second = await service.purgeTenant('acme-1');
    expect(second).toEqual({ perimeters: 0, perimeterEvents: 0,measurementConfigProjections:0,measurementConfigHandoffReceipts:0,analyticsLegacyReplay:0,analyticsQueueIncidentDetections:0,analyticsQueueIncidentCursors:0,...Object.fromEntries(Object.values(MEASUREMENT_V2_PURGE_KEYS).map(key=>[key,0])) });
  });
});

describe('AnalyticsQueriesService people-count meaning', () => {
  function buildService(perimeterRows: Array<Record<string, unknown>>) {
    // getDirectory reads perimeters twice (stall entries, then stall perimeters) and once
    // more for passages, so find() is driven by the filter rather than by call order.
    const perimeterModel = {
      find: jest.fn().mockImplementation((filter: Record<string, unknown>) => {
        const matched = perimeterRows.filter((row) =>
          Object.entries(filter).every(([key, value]) => {
            if (key === 'tenantId') return row.tenantId === value;
            if (typeof value === 'object' && value !== null) return true;
            return row[key] === value;
          }),
        );
        const lean = jest.fn().mockResolvedValue(matched);
        return { lean, select: jest.fn().mockReturnValue({ lean }) };
      }),
      aggregate: jest.fn().mockResolvedValue([]),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([{ id: 'floor-1', name: 'Ground Floor' }]),
        }),
      }),
    };
    const eventModel = { aggregate: jest.fn().mockResolvedValue([]) };
    return new AnalyticsQueriesService(
      perimeterModel as never,
      eventModel as never,
      {} as never,
      agentModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  const storeEntry = {
    id: 'entry-1',
    tenantId: 'tenant-a',
    type: 'footfall',
    is_stall_entry: true,
    cameraId: 'cam-1',
    zoneName: 'Shoe Store',
    label: 'Shoe Store',
    agentId: 'floor-1',
    totalIn: 120,
    lastUpdated: Date.now(),
  };

  function storeArea(extra: Record<string, unknown> = {}) {
    return {
      id: 'peri-1',
      tenantId: 'tenant-a',
      type: 'perimeter',
      is_stall: true,
      cameraId: 'cam-1',
      zoneName: 'Shoe Store',
      agentId: 'floor-1',
      latestCount: 8,
      lastUpdated: Date.now(),
      ...extra,
    };
  }

  it('returns a direct area reading while withholding legacy lifetime store entries', async () => {
    const service = buildService([storeEntry, storeArea()]);
    const result = await service.getDirectory('tenant-a');

    expect(result.stores).toHaveLength(1);
    expect(result.stores[0]).toMatchObject({
      storeEntries: null,
      directReading: 8,
    });
    expect(result.stores[0]).not.toHaveProperty('occupancy');
    expect(result.stores[0]).not.toHaveProperty('density');
    expect(result.stores[0]).not.toHaveProperty('visitorCount');
  });

  it('preserves a measured zero as an available direct reading', async () => {
    const service = buildService([storeEntry, storeArea({ latestCount: 0 })]);
    const result = await service.getDirectory('tenant-a');
    expect(result.stores[0].directReading).toBe(0);
  });

  it.each([
    ['missing value', { latestCount: undefined }],
    ['missing observation time', { lastUpdated: undefined }],
    ['invalid zero observation time', { lastUpdated: 0 }],
    ['stale observation', { lastUpdated: Date.now() - 10 * 60 * 1000 }],
  ])('returns unavailable for a %s instead of zero', async (_label, extra) => {
    const service = buildService([storeEntry, storeArea(extra)]);
    const result = await service.getDirectory('tenant-a');
    expect(result.stores[0].directReading).toBeNull();
  });
});

describe('AnalyticsQueriesService direct-reading availability', () => {
  function serviceWithModels({
    perimeterModel,
    eventModel = {},
    alertModel = {},
    cameraModel = {},
  }: {
    perimeterModel: object;
    eventModel?: object;
    alertModel?: object;
    cameraModel?: object;
  }) {
    return new AnalyticsQueriesService(
      perimeterModel as never,
      eventModel as never,
      alertModel as never,
      {} as never,
      cameraModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  it('reports current-reading coverage without adding overlapping area counts', async () => {
    const now = Date.now();
    const rows = [
      { latestCount: 7, is_stall: true, lastUpdated: now },
      { latestCount: 0, is_stall: false, lastUpdated: now },
      { latestCount: 11, is_stall: false, lastUpdated: now - 10 * 60 * 1000 },
      { is_stall: true, lastUpdated: now },
    ];
    const perimeterModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(rows) }),
      }),
    };
    const service = serviceWithModels({ perimeterModel });

    const result = await service.getGlobalKpis('tenant-a');

    expect(result).toEqual({
      directAreaReadings: {
        configured: 4,
        available: 2,
        unavailable: 2,
        stores: { configured: 2, available: 1, unavailable: 1 },
        commonAreas: { configured: 2, available: 1, unavailable: 1 },
      },
    });
    expect(result).not.toHaveProperty('densityStores');
    expect(result).not.toHaveProperty('trueOccupancy');
  });

  it('keeps direct area zeroes available and withholds mutable legacy crossing totals', async () => {
    const now = Date.now();
    const perimeterModel = {
      find: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          {
            id: 'line-zero',
            type: 'footfall',
            cameraId: 'cam-1',
            label: 'Boundary zero',
            totalIn: 0,
            totalOut: 0,
            lastUpdated: now,
          },
          {
            id: 'line-missing',
            type: 'footfall',
            cameraId: 'cam-1',
            label: 'Boundary missing',
            totalOut: 3,
            lastUpdated: now,
          },
          {
            id: 'area-zero',
            type: 'perimeter',
            cameraId: 'cam-1',
            label: 'Area zero',
            latestCount: 0,
            lastUpdated: now,
          },
          {
            id: 'area-missing',
            type: 'perimeter',
            cameraId: 'cam-1',
            label: 'Area missing',
            lastUpdated: now,
          },
          {
            id: 'area-stale',
            type: 'perimeter',
            cameraId: 'cam-1',
            label: 'Area stale',
            latestCount: 9,
            lastUpdated: now - 10 * 60 * 1000,
          },
        ]),
      }),
    };
    const alertModel = { aggregate: jest.fn().mockResolvedValue([]) };
    const service = serviceWithModels({ perimeterModel, alertModel });

    const result = await service.getCameraAnalytics('tenant-a', 'cam-1');

    expect(result.directionalFlow).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'line-zero',
          totalIn: null,
          totalOut: null,
          net: null,
          direction: 'unavailable',
        }),
        expect.objectContaining({
          id: 'line-missing',
          totalIn: null,
          totalOut: null,
          net: null,
          direction: 'unavailable',
        }),
      ]),
    );
    expect(result.livePerimeters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'area-zero', directReading: 0, status: 'available' }),
        expect.objectContaining({
          id: 'area-missing',
          directReading: null,
          status: 'unavailable',
        }),
        expect.objectContaining({
          id: 'area-stale',
          directReading: null,
          status: 'unavailable',
        }),
      ]),
    );
  });

  it('preserves measured vector units and source time without replacing stale availability', async () => {
    const now = Date.now();
    const perimeterModel = { find: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([
      { id: 'queue', type: 'perimeter', objectClass: 'person', aiRuleIntent: 'queue_zone', latestCount: 8, occupancy: 23, queueDepth: 8, subjectCount: 23, lastUpdated: now },
      { id: 'dwell', type: 'perimeter', objectClass: 'person', aiRuleIntent: 'dwell_zone', latestCount: 3, subjectCount: 3, dwellSeconds: 90, lastUpdated: now },
      { id: 'restricted-stale', type: 'perimeter', objectClass: 'person', aiRuleIntent: 'restricted_zone', latestCount: 4, occupancy: 4, subjectCount: 4, dwellSeconds: 15, lastUpdated: now - 600001 },
      { id: 'zero', type: 'perimeter', objectClass: 'person', latestCount: 0, occupancy: 0, subjectCount: 0, lastUpdated: now },
      { id: 'unknown', type: 'perimeter', latestCount: 2, occupancy: -1, queueDepth: Number.NaN, dwellSeconds: Number.POSITIVE_INFINITY, lastUpdated: now },
    ]) }) };
    const service = serviceWithModels({ perimeterModel, alertModel: { aggregate: jest.fn().mockResolvedValue([]) } });
    const result = await service.getCameraAnalytics('tenant-a', 'cam-1');
    expect(result.livePerimeters).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'queue', directReading: 8, occupancy: 23, queueDepth: 8, subjectCount: 23, dwellSeconds: null, unit: 'people', lastUpdated: now, status: 'available' }),
      expect.objectContaining({ id: 'dwell', directReading: 3, subjectCount: 3, dwellSeconds: 90, occupancy: null, unit: 'people' }),
      expect.objectContaining({ id: 'restricted-stale', directReading: null, occupancy: 4, subjectCount: 4, dwellSeconds: 15, lastUpdated: now - 600001, unit: 'people', isStale: true, status: 'unavailable' }),
      expect.objectContaining({ id: 'zero', directReading: 0, occupancy: 0, subjectCount: 0, unit: 'people', status: 'available' }),
      expect.objectContaining({ id: 'unknown', unit: null, occupancy: null, queueDepth: null, dwellSeconds: null }),
    ]));
    for (const item of result.livePerimeters) {
      expect(item).not.toHaveProperty('density');
      expect(item).not.toHaveProperty('capacityPercent');
    }
  });

  it('does not rank zones from mutable lifetime boundary counters', async () => {
    const now = Date.now();
    const perimeterModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue([
            { id: 'line-high', label: 'North', totalIn: 8, lastUpdated: now },
            { id: 'line-zero', label: 'South', totalIn: 0, lastUpdated: now },
            { id: 'line-missing', label: 'East', lastUpdated: now },
            {
              id: 'line-old',
              label: 'West',
              totalIn: 4,
              lastUpdated: now - 10 * 60 * 1000,
            },
            { id: 'line-unobserved', label: 'Centre', totalIn: 99, lastUpdated: 0 },
          ]),
        }),
      }),
    };
    const eventModel = { aggregate: jest.fn().mockResolvedValue([]) };
    const service = serviceWithModels({ perimeterModel, eventModel });

    const result = await service.getHotColdZones('tenant-a');

    expect(result).toMatchObject({
      hot: null,
      cold: null,
      crossingTotals: {
        status: 'unavailable',
        reason: 'saved_site_reporting_window_required',
        source: 'operator_facts_required',
      },
    });
    expect(JSON.stringify(result).toLowerCase()).not.toContain('density');
  });

  it('keeps conversion zeroes while leaving unpaired buckets unavailable', async () => {
    const eventModel = {
      aggregate: jest
        .fn()
        .mockResolvedValueOnce([
          { _id: 9, totalIn: 0 },
          { _id: 10, totalIn: 4 },
          { _id: 12, totalIn: 8 },
        ])
        .mockResolvedValueOnce([
          { _id: 9, totalIn: 0 },
          { _id: 11, totalIn: 3 },
          { _id: 12, totalIn: 2 },
        ]),
    };
    const service = serviceWithModels({ perimeterModel: {}, eventModel });

    await expect(service.getConversion('tenant-a', 'passage-1', 'store-1')).resolves.toEqual({
      quality: {
        status: 'legacy_sampled',
        reason: 'exact_saved_reporting_window_not_applied',
      },
      data: [
        { label: '9:00', passageFlow: 0, storeEntries: 0, conversionRate: null },
        { label: '10:00', passageFlow: 4, storeEntries: null, conversionRate: null },
        { label: '11:00', passageFlow: null, storeEntries: 3, conversionRate: null },
        { label: '12:00', passageFlow: 8, storeEntries: 2, conversionRate: 25 },
      ],
    });
  });

  it('does not turn an area-only trend bucket into zero boundary entries', async () => {
    const perimeterModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
      }),
    };
    const eventModel = {
      aggregate: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ _id: 10, avg_occupancy: 3, peak_occupancy: 5 }]),
    };
    const service = serviceWithModels({ perimeterModel, eventModel });

    await expect(service.getTrends('tenant-a')).resolves.toEqual({
      range: 'day',
      quality: {
        status: 'legacy_sampled',
        reason: 'exact_saved_reporting_window_not_applied',
      },
      data: [
        {
          _id: 10,
          entries: null,
          exits: null,
          avg_occupancy: 3,
          peak_occupancy: 5,
        },
      ],
    });
  });

  it('keeps missing history series null while retaining observed zeroes', async () => {
    const eventModel = {
      aggregate: jest
        .fn()
        .mockResolvedValueOnce([
          {
            _id: 9,
            entries: 0,
            exits: 0,
            entrySamples: 1,
            exitSamples: 1,
            directSamples: 0,
          },
          {
            _id: 10,
            entries: 0,
            exits: 0,
            entrySamples: 0,
            exitSamples: 0,
            directReading: 0,
            peakDirectReading: 0,
            directSamples: 1,
          },
        ])
        .mockResolvedValueOnce([
          { _id: 9, averageDirectReading: 0, directSamples: 1 },
          { _id: 10, averageDirectReading: null, directSamples: 0 },
        ]),
    };
    const perimeterModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([{ id: 'area-1' }]),
      }),
    };
    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const service = serviceWithModels({ perimeterModel, eventModel, cameraModel });

    await expect(service.getUnitHistory('tenant-a', 'cam-1', 'day', 'camera')).resolves.toEqual({
      trendData: [
        {
          label: '9:00',
          entries: 0,
          exits: 0,
          directReading: null,
          peakDirectReading: null,
        },
        {
          label: '10:00',
          entries: null,
          exits: null,
          directReading: 0,
          peakDirectReading: 0,
        },
      ],
      patternData: [
        { time: '9:00', averageDirectReading: 0 },
        { time: '10:00', averageDirectReading: null },
      ],
    });
  });

  it('keeps crossing-only occupancy unavailable and observed empty areas at zero', async () => {
    const eventModel = {
      aggregate: jest
        .fn()
        .mockResolvedValueOnce([
          { _id: 9, entries: 2, exits: 1 },
          { _id: 10, entries: 0, exits: 0 },
        ])
        .mockResolvedValueOnce([{ _id: 10, avg_occupancy: 0, peak_occupancy: 0 }]),
    };
    const service = serviceWithModels({ perimeterModel: {}, eventModel });
    const result = await service.getTrends('tenant-a', 'day', 'line-a');
    expect(result.data).toEqual([
      { _id: 9, entries: 2, exits: 1, avg_occupancy: null, peak_occupancy: null },
      { _id: 10, entries: 0, exits: 0, avg_occupancy: 0, peak_occupancy: 0 },
    ]);
  });

  it.each([
    { grant: ['camera-a', 'camera-b', 'yard'], keys: ['camera-a', 'camera-front', 'yard'] },
    { grant: ['yard'], keys: ['camera-front', 'yard'] },
    { grant: ['shared', 'SHARED'], keys: [] },
    { grant: ['camera-collision'], keys: [] },
    { grant: ['camera-b'], keys: [] },
    { grant: ['YARD'], keys: [] },
  ])('scopes site trends to unambiguous keys for grants $grant', async ({ grant, keys }) => {
    const cameras = [
      { id: 'camera-a', cameraId: 'shared', siteId: 'site-a' },
      { id: 'camera-b', cameraId: 'SHARED', siteId: 'site-b' },
      { id: 'camera-front', cameraId: 'yard', siteId: 'site-a' },
      { id: 'camera-collision', cameraId: 'back', siteId: 'site-a' },
      { id: 'camera-other', cameraId: 'camera-collision', siteId: 'site-b' },
    ];
    const cameraModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(cameras),
      }),
    };
    const perimeterModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([]),
      }),
    };
    const eventModel = { aggregate: jest.fn().mockResolvedValue([]) };
    const service = serviceWithModels({ perimeterModel, eventModel, cameraModel });

    await service.getTrends('tenant-a', 'day', undefined, undefined, grant, 'site-a');

    expect(cameraModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
    expect(perimeterModel.find).toHaveBeenCalledWith(expect.objectContaining({ cameraId: { $in: keys } }));
    expect(eventModel.aggregate).toHaveBeenCalledTimes(2);
    for (const [pipeline] of eventModel.aggregate.mock.calls) {
      expect(pipeline[0].$match).toMatchObject({ tenantId: 'tenant-a', cameraId: { $in: keys } });
    }
  });

  it('keeps camera history access scoped when no perimeter rows exist', async () => {
    const eventModel = { aggregate: jest.fn().mockResolvedValue([]) };
    const perimeterModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([]),
      }),
    };
    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const service = serviceWithModels({ perimeterModel, eventModel, cameraModel });
    await service.getUnitHistory('tenant-a', 'restricted-camera', 'day', 'camera', [
      'allowed-camera',
    ]);
    for (const [pipeline] of eventModel.aggregate.mock.calls) {
      expect(pipeline[0].$match).toMatchObject({ tenantId: 'tenant-a', cameraId: { $in: [] } });
    }
  });

  it('keeps separate calendar dates at the ends of a rolling week', async () => {
    const eventModel = {
      aggregate: jest
        .fn()
        .mockResolvedValueOnce([
          { _id: '2026-09-23', entries: 2, exits: 0 },
          { _id: '2026-09-30', entries: 5, exits: 1 },
        ])
        .mockResolvedValueOnce([]),
    };
    const service = serviceWithModels({ perimeterModel: {}, eventModel });
    const result = await service.getTrends('tenant-a', 'week', 'line-a');
    expect(result.data.map((row) => [row._id, row.entries])).toEqual([
      ['2026-09-23', 2],
      ['2026-09-30', 5],
    ]);
    for (const [pipeline] of eventModel.aggregate.mock.calls) {
      expect(pipeline[1].$group._id).toEqual({
        $dateToString: { format: '%Y-%m-%d', date: '$tsDate' },
      });
    }
  });
});
