/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars */

import { AnalyticsService } from './analytics.service';
import { of, throwError } from 'rxjs';
import { ClientProxyFactory } from '@nestjs/microservices';
import { SCHEDULE_CRON_OPTIONS } from '@nestjs/schedule/dist/schedule.constants';

describe('AnalyticsService tenant safety', () => {
  beforeEach(() => {
    jest.spyOn(ClientProxyFactory, 'create').mockReturnValue({
      close: jest.fn(),
      send: jest.fn().mockReturnValue(of({})),
      emit: jest.fn(),
      connect: jest.fn(),
    } as any);
  });

  function mockLeanResult<T>(value: T) {
    return {
      lean: jest.fn().mockResolvedValue(value),
    };
  }

  function mockNewestDirectPerimeterStore(initialRows: Array<Record<string, any>> = []) {
    const rows = initialRows;
    const bulkWrite = jest.fn(async (operations: Array<Record<string, any>>) => {
      for (const operation of operations) {
        const command = operation.updateOne;
        const pipeline = command?.update;
        const directObservation = pipeline?.[0]?.$replaceWith?.$cond?.[1]?.$mergeObjects?.[1];
        if (!command || !directObservation) throw new Error('expected guarded direct update');

        let row = rows.find(
          (candidate) =>
            candidate.tenantId === command.filter.tenantId && candidate.id === command.filter.id,
        );
        if (!row) {
          row = {};
          rows.push(row);
        }
        if (
          typeof row.lastUpdated !== 'number' ||
          directObservation.lastUpdated > row.lastUpdated
        ) {
          const { createdAt: _createdAt, updatedAt: _updatedAt, ...stored } = directObservation;
          Object.assign(row, stored);
        }
      }
      return {};
    });
    const find = jest.fn((filter: Record<string, any>) => {
      const selected = Array.isArray(filter.$or)
        ? rows.filter((row) =>
            filter.$or.some(
              (scope: Record<string, any>) =>
                scope.tenantId === row.tenantId && scope.id === row.id,
            ),
          )
        : rows.filter((row) => Object.entries(filter).every(([key, value]) => row[key] === value));
      return mockLeanResult(selected);
    });
    return { rows, bulkWrite, find };
  }

  function mockNativeLprClient() {
    return {
      send: jest.fn().mockReturnValue(of({ accepted: true, materialized: { materialized: true } })),
    };
  }

  it('defaults the alerts RPC client to the in-cluster alerts service', () => {
    const previousHost = process.env.ALERTS_SERVICE_HOST;
    const previousLegacyHost = process.env.ALERTS_HOST;
    const previousPort = process.env.ALERTS_SERVICE_PORT;
    const previousLegacyPort = process.env.ALERTS_PORT;
    delete process.env.ALERTS_SERVICE_HOST;
    delete process.env.ALERTS_HOST;
    delete process.env.ALERTS_SERVICE_PORT;
    delete process.env.ALERTS_PORT;
    const createSpy = jest.spyOn(ClientProxyFactory, 'create');
    try {
      new AnalyticsService(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        { broadcast: jest.fn() } as never,
      );

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          options: expect.objectContaining({
            host: 'alerts-service',
            port: 7001,
          }),
        }),
      );
    } finally {
      createSpy.mockRestore();
      if (previousHost === undefined) delete process.env.ALERTS_SERVICE_HOST;
      else process.env.ALERTS_SERVICE_HOST = previousHost;
      if (previousLegacyHost === undefined) delete process.env.ALERTS_HOST;
      else process.env.ALERTS_HOST = previousLegacyHost;
      if (previousPort === undefined) delete process.env.ALERTS_SERVICE_PORT;
      else process.env.ALERTS_SERVICE_PORT = previousPort;
      if (previousLegacyPort === undefined) delete process.env.ALERTS_PORT;
      else process.env.ALERTS_PORT = previousLegacyPort;
    }
  });

  it('counts every unreadable stream message, not just malformed JSON', async () => {
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { broadcast: jest.fn() } as never,
    );

    // A bare `null` and an array both parse, so only a shape check catches them; a message with
    // none of the four payload fields never reaches JSON.parse at all.
    for (const fields of [
      ['meta', 'not json'],
      ['meta', 'null'],
      ['meta', '[]'],
      ['other', 'x'],
    ]) {
      await (service as any).accumulate(fields, 'footfall', {
        sourceStreamName: 'analytics:footfall',
        sourceMessageId: '1-1',
      });
    }

    expect((service as any).droppedStreamMessages.get('analytics:footfall')).toBe(4);
  });

  it.each([87, 0])(
    'manual camera recovery preserves a direct reading of %i, cumulative facts, queued observations and stored time',
    async (count) => {
      const observedAt = Date.parse('2026-09-05T10:00:00Z');
      const rows = [
        {
          id: 'camera-a_p1',
          cameraId: 'camera-a',
          tenantId: 'tenant-a',
          type: 'perimeter',
          latestCount: count,
          lastUpdated: observedAt,
        },
        {
          id: 'camera-a_f1',
          cameraId: 'camera-a',
          tenantId: 'tenant-a',
          type: 'footfall',
          latestCount: 4,
          latestIn: 3,
          latestOut: 1,
          totalIn: 600,
          totalOut: 350,
          lastUpdated: observedAt - 1000,
        },
      ];
      const perimeterModel = { find: jest.fn(() => mockLeanResult(rows)), updateMany: jest.fn() };
      const broadcast = jest.fn();
      const service = new AnalyticsService(
        perimeterModel as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        { broadcast } as never,
      );
      const internal = service as any;
      const target = 'tenant-a:camera-a_p1',
        otherCamera = 'tenant-a:camera-b_p1',
        otherTenant = 'tenant-b:camera-a_p1';
      for (const key of [target, otherCamera, otherTenant]) {
        internal.lastKnownCounts.set(key, count);
        internal.lastHistoryTs.set(key, observedAt);
      }
      const pending = {
        tenantId: 'tenant-a',
        cameraId: 'camera-a',
        count: count + 1,
        ts: observedAt + 1000,
      };
      internal.pendingUpdates.set(target, pending);
      internal.footfallDeltaAccum.set('tenant-a:camera-a_f1', { deltaIn: 3, deltaOut: 1 });
      await service.resetCamera('camera-a', 'tenant-a');
      expect(perimeterModel.updateMany).not.toHaveBeenCalled();
      expect(perimeterModel.find).toHaveBeenCalledWith({
        cameraId: 'camera-a',
        tenantId: 'tenant-a',
      });
      expect(internal.lastKnownCounts.has(target)).toBe(false);
      expect(internal.lastHistoryTs.has(target)).toBe(false);
      for (const key of [otherCamera, otherTenant]) {
        expect(internal.lastKnownCounts.get(key)).toBe(count);
        expect(internal.lastHistoryTs.get(key)).toBe(observedAt);
      }
      expect(internal.pendingUpdates.get(target)).toBe(pending);
      expect(internal.footfallDeltaAccum.get('tenant-a:camera-a_f1')).toEqual({
        deltaIn: 3,
        deltaOut: 1,
      });
      expect(broadcast).toHaveBeenCalledWith(
        {
          kind: 'analytics_update',
          items: [
            expect.objectContaining({ id: rows[0].id, count, ts: observedAt }),
            expect.objectContaining({
              id: rows[1].id,
              count: 4,
              latestIn: 3,
              latestOut: 1,
              totalIn: 600,
              totalOut: 350,
              ts: observedAt - 1000,
            }),
          ],
        },
        'tenant-a',
      );
    },
  );

  it('defaults the native LPR RPC client to plaintext unless LPR TLS is explicitly enabled', () => {
    const previousInternalTls = process.env.INTERNAL_SERVICE_TLS_ENABLED;
    const previousLprTls = process.env.LPR_SERVICE_TLS_ENABLED;
    const previousLegacyLprTls = process.env.LPR_TLS_ENABLED;
    const previousAlertsTls = process.env.ALERTS_SERVICE_TLS_ENABLED;
    const previousTopologyTls = process.env.TOPOLOGY_SERVICE_TLS_ENABLED;
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'true';
    process.env.ALERTS_SERVICE_TLS_ENABLED = 'false';
    process.env.TOPOLOGY_SERVICE_TLS_ENABLED = 'false';
    process.env.NODE_ENV = 'production';
    delete process.env.LPR_SERVICE_TLS_ENABLED;
    delete process.env.LPR_TLS_ENABLED;
    const createSpy = jest.spyOn(ClientProxyFactory, 'create');
    try {
      expect(
        () =>
          new AnalyticsService(
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            { broadcast: jest.fn() } as never,
          ),
      ).not.toThrow();

      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          options: expect.objectContaining({
            host: 'lpr-service',
            port: 7001,
            tlsOptions: undefined,
          }),
        }),
      );
    } finally {
      createSpy.mockRestore();
      if (previousInternalTls === undefined) delete process.env.INTERNAL_SERVICE_TLS_ENABLED;
      else process.env.INTERNAL_SERVICE_TLS_ENABLED = previousInternalTls;
      if (previousLprTls === undefined) delete process.env.LPR_SERVICE_TLS_ENABLED;
      else process.env.LPR_SERVICE_TLS_ENABLED = previousLprTls;
      if (previousLegacyLprTls === undefined) delete process.env.LPR_TLS_ENABLED;
      else process.env.LPR_TLS_ENABLED = previousLegacyLprTls;
      if (previousAlertsTls === undefined) delete process.env.ALERTS_SERVICE_TLS_ENABLED;
      else process.env.ALERTS_SERVICE_TLS_ENABLED = previousAlertsTls;
      if (previousTopologyTls === undefined) delete process.env.TOPOLOGY_SERVICE_TLS_ENABLED;
      else process.env.TOPOLOGY_SERVICE_TLS_ENABLED = previousTopologyTls;
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
  });

  it('keeps latestCount update in tenant-scoped footfall upsert', async () => {
    type AnalyticsTestHarness = {
      pendingUpdates: Map<string, unknown>;
      flush: () => Promise<void>;
    };

    const perimeterModel = {
      bulkWrite: jest.fn(),
      findOneAndUpdate: jest.fn().mockResolvedValue({ totalIn: 7, totalOut: 2 }),
      updateOne: jest.fn(),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 0, upsertedCount: 1 }),
    };
    const alertModel = {
      findOne: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 0, upsertedCount: 1 }),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 0, upsertedCount: 1 }),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      findOneAndUpdate: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      {} as never,
      {} as never,
      {} as never,
      lnprEventModel as never,
      {} as never,
      { findOne: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }) } as never,
      realtimeWs as never,
    );
    const harness = service as unknown as AnalyticsTestHarness;

    harness.pendingUpdates.set('cam-1_f1', {
      kind: 'footfall',
      id: 'cam-1_f1',
      slug: 'gate',
      label: 'Gate',
      deltaIn: 3,
      deltaOut: 1,
      type: 'footfall',
      cameraId: 'cam-1',
      agentId: 'agent-1',
      tenantId: 'tenant-a',
      ts: Date.now(),
      is_mall_entry: true,
      is_floor_entry: false,
      is_stall_entry: false,
      is_stall: false,
      is_passage: false,
      category: 'entry',
    });

    await harness.flush();

    expect(perimeterModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', id: 'cam-1_f1' },
      expect.objectContaining({
        $set: expect.objectContaining({
          latestCount: 4,
          tenantId: 'tenant-a',
        }),
        $inc: {
          totalIn: 3,
          totalOut: 1,
        },
      }),
      expect.objectContaining({ upsert: true, new: true }),
    );
    expect(perimeterModel.updateOne).not.toHaveBeenCalled();
  });

  it('forwards calibrated perimeter and footfall updates to operations ledger evaluation', async () => {
    type AnalyticsTestHarness = {
      pendingUpdates: Map<string, unknown>;
      flush: () => Promise<void>;
    };

    const ts = Date.parse('2026-05-08T17:13:00.000Z');
    const perimeterStore = mockNewestDirectPerimeterStore();
    const perimeterModel = {
      bulkWrite: perimeterStore.bulkWrite,
      find: perimeterStore.find,
      findOneAndUpdate: jest.fn().mockResolvedValue({ totalIn: 4, totalOut: 1 }),
      updateOne: jest.fn(),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 0, upsertedCount: 1 }),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const operationsLedger = {
      evaluateAnalyticsEvents: jest.fn().mockResolvedValue({ inserted: 2 }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      {} as never,
      {} as never,
      {} as never,
      lnprEventModel as never,
      {} as never,
      {} as never,
      realtimeWs as never,
      operationsLedger as never,
    );
    const harness = service as unknown as AnalyticsTestHarness;

    harness.pendingUpdates.set('agent-1-cam-1_p1', {
      kind: 'perimeter',
      id: 'agent-1-cam-1_p1',
      slug: 'tank_area',
      label: 'Tank Area',
      count: 2,
      type: 'perimeter',
      cameraId: 'agent-1-cam-1',
      agentId: 'agent-1',
      siteId: 'fuel-1',
      tenantId: 'tenant-a',
      ts,
      is_mall_entry: false,
      is_floor_entry: false,
      is_stall: false,
      is_stall_entry: false,
      is_passage: false,
      category: 'common',
      correlation: {
        registryId: 'agent-1-cam-1',
        calibrationVersion: 7,
        topologyCursor: 'cursor-poly-7',
        polygonId: 'tank_area_zone',
        sourceEventId: 'ai-poly-1',
      },
    });
    harness.pendingUpdates.set('agent-1-cam-1_f1', {
      kind: 'footfall',
      id: 'agent-1-cam-1_f1',
      slug: 'cash_office_entry',
      label: 'Cash Office Entry',
      deltaIn: 3,
      deltaOut: 1,
      type: 'footfall',
      cameraId: 'agent-1-cam-1',
      agentId: 'agent-1',
      siteId: 'fuel-1',
      tenantId: 'tenant-a',
      ts,
      is_mall_entry: false,
      is_floor_entry: false,
      is_stall_entry: false,
      is_stall: false,
      is_passage: false,
      category: 'common',
      correlation: {
        registryId: 'agent-1-cam-1',
        calibrationVersion: 7,
        topologyCursor: 'cursor-line-7',
        lineId: 'cash_office_entry_line',
        eventId: 'ai-line-1',
      },
    });

    await harness.flush();

    expect(operationsLedger.evaluateAnalyticsEvents).toHaveBeenCalledWith([
      expect.objectContaining({
        tenantId: 'tenant-a',
        siteId: 'fuel-1',
        cameraId: 'agent-1-cam-1',
        registryId: 'agent-1-cam-1',
        calibrationVersion: 7,
        topologyCursor: 'cursor-poly-7',
        polygonId: 'tank_area_zone',
        eventId: 'ai-poly-1',
        count: 2,
        ts,
      }),
      expect.objectContaining({
        tenantId: 'tenant-a',
        siteId: 'fuel-1',
        cameraId: 'agent-1-cam-1',
        registryId: 'agent-1-cam-1',
        calibrationVersion: 7,
        topologyCursor: 'cursor-line-7',
        lineId: 'cash_office_entry_line',
        eventId: 'ai-line-1',
        countIn: 3,
        countOut: 1,
        ts,
      }),
    ]);
  });

  it('persists footfall calibration correlation from Redis item fields', async () => {
    const perimeterModel = {
      bulkWrite: jest.fn(),
      findOneAndUpdate: jest.fn().mockResolvedValue({ totalIn: 1, totalOut: 0 }),
      updateOne: jest.fn(),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 0, upsertedCount: 1 }),
    };
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            name: 'Gate Cam 01',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'agent-1' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'zone-1' }])),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 0, upsertedCount: 1 }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      {} as never,
      {} as never,
      realtimeWs as never,
    );

    await (service as any).refreshRegistry();
    await (service as any).accumulate(
      [
        'meta',
        JSON.stringify({
          tenant_id: 'tenant-a',
          kind: 'footfall_data',
          agent_id: 'agent-1',
          camera_id: 'cam-1',
          zone_id: 'zone-1',
          registryId: 'agent-1-cam-1',
          calibrationVersion: 4,
          topologyCursor: 'top-level-cursor',
          lineCalibrationId: 'top-level-line',
          data: [
            {
              line_entrance_id: 1,
              name: 'main_entrance',
              in: 1,
              out: 0,
              lineId: 'main_entrance',
              lineCalibrationId: 'cal_line_main_entrance',
              calibrationVersion: 7,
              topologyCursor: '123',
              ignoreRegionIds: ['ignore-left'],
              sourceEventId: 'ai-event-1',
            },
          ],
        }),
      ],
      'footfall',
    );

    await (service as any).flush();

    expect(perimeterModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', id: 'agent-1-cam-1_f1' },
      expect.objectContaining({
        $set: expect.objectContaining({
          registryId: 'agent-1-cam-1',
          calibrationVersion: 7,
          topologyCursor: '123',
          lineId: 'main_entrance',
          lineCalibrationId: 'cal_line_main_entrance',
          ignoreRegionIds: ['ignore-left'],
          sourceEventId: 'ai-event-1',
        }),
      }),
      expect.objectContaining({ upsert: true, new: true }),
    );
    expect(eventModel.insertMany).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          perimeterId: 'agent-1-cam-1_f1',
          calibrationVersion: 7,
          topologyCursor: '123',
          lineId: 'main_entrance',
          lineCalibrationId: 'cal_line_main_entrance',
          ignoreRegionIds: ['ignore-left'],
          sourceEventId: 'ai-event-1',
        }),
      ],
      expect.objectContaining({ ordered: false }),
    );
    expect(realtimeWs.broadcast).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'analytics_update',
        items: [
          expect.objectContaining({
            calibrationVersion: 7,
            tenantId: 'tenant-a',
            topologyCursor: '123',
            lineCalibrationId: 'cal_line_main_entrance',
          }),
        ],
      }),
      'tenant-a',
    );
  });

  it('persists perimeter calibration correlation and lets item fields override top-level fields', async () => {
    const perimeterStore = mockNewestDirectPerimeterStore();
    const perimeterModel = {
      bulkWrite: perimeterStore.bulkWrite,
      find: perimeterStore.find,
      findOneAndUpdate: jest.fn(),
      updateOne: jest.fn(),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 0, upsertedCount: 1 }),
    };
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            name: 'Gate Cam 01',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'agent-1' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'zone-1' }])),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      findOneAndUpdate: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );

    await (service as any).refreshRegistry();
    await (service as any).accumulate(
      [
        'meta',
        JSON.stringify({
          tenant_id: 'tenant-a',
          kind: 'perimeter_data',
          agent_id: 'agent-1',
          camera_id: 'cam-1',
          zone_id: 'zone-1',
          registryId: 'agent-1-cam-1',
          polygonCalibrationId: 'top-level-poly',
          calibrationVersion: 5,
          topologyCursor: 'top-level-cursor',
          data: [
            {
              perimeter_id: 1,
              name: 'lobby_density',
              occupancy: 12,
              polygonId: 'lobby_density',
              polygonCalibrationId: 'cal_poly_lobby_density',
              matchedPolygonCalibrationIds: ['cal_poly_lobby_density'],
              primaryPolygonCalibrationId: 'cal_poly_lobby_density',
              calibrationVersion: 7,
              topologyCursor: '123',
              eventId: 'ai-event-2',
            },
          ],
        }),
      ],
      'perimeter',
    );

    await (service as any).flush();

    expect(perimeterModel.bulkWrite).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          updateOne: expect.objectContaining({
            filter: { tenantId: 'tenant-a', id: 'agent-1-cam-1_p1' },
            update: [
              {
                $replaceWith: {
                  $cond: [
                    expect.any(Object),
                    {
                      $mergeObjects: [
                        '$$ROOT',
                        expect.objectContaining({
                          registryId: 'agent-1-cam-1',
                          calibrationVersion: 7,
                          topologyCursor: '123',
                          polygonId: 'lobby_density',
                          polygonCalibrationId: 'cal_poly_lobby_density',
                          matchedPolygonCalibrationIds: ['cal_poly_lobby_density'],
                          primaryPolygonCalibrationId: 'cal_poly_lobby_density',
                          eventId: 'ai-event-2',
                        }),
                      ],
                    },
                    '$$ROOT',
                  ],
                },
              },
            ],
          }),
        }),
      ],
      expect.objectContaining({ ordered: false }),
    );
    expect(eventModel.insertMany).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          perimeterId: 'agent-1-cam-1_p1',
          calibrationVersion: 7,
          topologyCursor: '123',
          polygonId: 'lobby_density',
          polygonCalibrationId: 'cal_poly_lobby_density',
          matchedPolygonCalibrationIds: ['cal_poly_lobby_density'],
          primaryPolygonCalibrationId: 'cal_poly_lobby_density',
          eventId: 'ai-event-2',
        }),
      ],
      expect.objectContaining({ ordered: false }),
    );
  });

  it('returns success when perimeter history cleanup fails after the perimeter row is deleted', async () => {
    const perimeterModel = {
      deleteOne: jest.fn().mockResolvedValue({ deletedCount: 1 }),
    };
    const eventModel = {
      deleteMany: jest.fn().mockRejectedValue(new Error('history cleanup failed')),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      {} as never,
      {} as never,
      {} as never,
      lnprEventModel as never,
      {} as never,
      {} as never,
      realtimeWs as never,
    );

    await expect(service.deletePerimeter('perimeter-1', 'tenant-a')).resolves.toBe(true);
    expect(perimeterModel.deleteOne).toHaveBeenCalledWith({
      id: 'perimeter-1',
      tenantId: 'tenant-a',
    });
    expect(eventModel.deleteMany).toHaveBeenCalledWith({
      perimeterId: 'perimeter-1',
      tenantId: 'tenant-a',
    });
  });

  it('accepts canonical camera_id with explicit tenant selection for ambiguous camera keys', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            name: 'Gate Cam 01',
          },
          {
            tenantId: 'tenant-b',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            name: 'Gate Cam 01',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          { tenantId: 'tenant-a', id: 'agent-1' },
          { tenantId: 'tenant-b', id: 'agent-1' },
        ]),
      ),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          { tenantId: 'tenant-a', id: 'zone-1' },
          { tenantId: 'tenant-b', id: 'zone-1' },
        ]),
      ),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      {} as never,
      {} as never,
      realtimeWs as never,
    );

    await (service as any).refreshRegistry();
    await (service as any).accumulate(
      [
        'meta',
        JSON.stringify({
          tenant_id: 'tenant-b',
          kind: 'perimeter_data',
          agent_id: 'agent-1',
          camera_id: 'cam-1',
          zone_id: 'zone-1',
          ts: 1_000,
          data: [{ perimeter_id: 1, name: 'gate', occupancy: 6 }],
        }),
      ],
      'perimeter',
    );

    const updates = Array.from(((service as any).pendingUpdates as Map<string, any>).values());
    expect(updates).toHaveLength(1);
    expect(updates[0]).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-b',
        cameraId: 'agent-1-cam-1',
      }),
    );
  });

  it('rejects Redis analytics events without explicit tenant even when the camera key is unique', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            name: 'Gate Cam 01',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'agent-1' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'zone-1' }])),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      {} as never,
      {} as never,
      { broadcast: jest.fn() } as never,
    );

    await (service as any).refreshRegistry();
    await (service as any).accumulate(
      [
        'meta',
        JSON.stringify({
          kind: 'perimeter_data',
          agent_id: 'agent-1',
          camera_id: 'cam-1',
          zone_id: 'zone-1',
          ts: 1_000,
          data: [{ perimeter_id: 1, name: 'gate', occupancy: 6 }],
        }),
      ],
      'perimeter',
    );

    expect((service as any).pendingUpdates.size).toBe(0);
  });

  it('hydrates Redis analytics stream identities from topology service when analytics uses a separate database', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const topologyClient = {
      send: jest.fn().mockImplementation((pattern: { cmd?: string }) => {
        if (pattern.cmd === 'agents.list') {
          return of({ data: [{ tenantId: 'tenant-a', id: 'agent-1' }] });
        }
        if (pattern.cmd === 'cameras.registry') {
          return of({
            items: [
              {
                tenantId: 'tenant-a',
                id: 'agent-1-cam-1',
                cameraId: 'cam-1',
                siteId: 'site-1',
                name: 'Entry Cam',
              },
            ],
          });
        }
        if (pattern.cmd === 'zones.list') {
          return of([{ tenantId: 'tenant-a', id: 'zone-1' }]);
        }
        return of({ data: [] });
      }),
    };
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      { insertMany: jest.fn() } as never,
      {} as never,
      {} as never,
      { broadcast: jest.fn() } as never,
    );
    (service as any).topologyClient = topologyClient;

    const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    try {
      await (service as any).refreshRegistry();
      await (service as any).accumulate(
        [
          'meta',
          JSON.stringify({
            kind: 'perimeter_data',
            tenant_id: 'tenant-a',
            agent_id: 'agent-1',
            camera_id: 'cam-1',
            zone_id: 'zone-1',
            ts: 1_770_000_000_000,
            data: [{ perimeter_id: 1, name: 'gate', occupancy: 6 }],
          }),
        ],
        'perimeter',
      );

      expect(topologyClient.send).toHaveBeenCalledWith(
        { cmd: 'cameras.registry' },
        expect.objectContaining({ tenantId: 'tenant-a' }),
      );
      const updates = Array.from(((service as any).pendingUpdates as Map<string, any>).values());
      expect(updates).toHaveLength(1);
      expect(updates[0]).toEqual(
        expect.objectContaining({
          tenantId: 'tenant-a',
          cameraId: 'agent-1-cam-1',
          agentId: 'agent-1',
          siteId: 'site-1',
          zoneId: 'zone-1',
        }),
      );
    } finally {
      if (originalInternalToken === undefined) {
        delete process.env.INTERNAL_SERVICE_TOKEN;
      } else {
        process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
      }
    }
  });

  it('hydrates Redis LNPR stream identities from topology service when analytics uses a separate database', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const topologyClient = {
      send: jest.fn().mockImplementation((pattern: { cmd?: string }) => {
        if (pattern.cmd === 'agents.list') {
          return of({ data: [{ tenantId: 'tenant-a', id: 'agent-1' }] });
        }
        if (pattern.cmd === 'cameras.registry') {
          return of({
            items: [
              {
                tenantId: 'tenant-a',
                id: 'agent-1-cam-1',
                cameraId: 'cam-1',
                siteId: 'site-1',
                name: 'Entry Cam',
                lprFlowRole: 'entry',
              },
            ],
          });
        }
        if (pattern.cmd === 'zones.list') {
          return of({ data: [{ tenantId: 'tenant-a', id: 'zone-1' }] });
        }
        return of({ data: [] });
      }),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      findOneAndUpdate: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    (service as any).topologyClient = topologyClient;
    (service as any).lprClient = {
      send: jest.fn().mockReturnValue(of({ accepted: true })),
    };

    const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    try {
      await (service as any).refreshRegistry();
      await (service as any).accumulate(
        [
          'meta',
          JSON.stringify({
            kind: 'lnpr_data',
            tenant_id: 'tenant-a',
            cam_id: 'cam-1',
            agent_id: 'agent-1',
            zone_id: 'zone-1',
            zone_name: 'Gate',
            ts: 1_770_000_000_000,
            data: [
              {
                plate_text: 'DL10CV8821',
                confidence: 0.984,
                direction: 'inbound',
                bbox: [0.35, 0.4, 0.15, 0.12],
              },
            ],
          }),
        ],
        'lnpr',
      );

      await (service as any).flush();

      expect(topologyClient.send).toHaveBeenCalledWith(
        { cmd: 'cameras.registry' },
        expect.objectContaining({ tenantId: 'tenant-a' }),
      );
      expect(lnprEventModel.insertMany).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            tenantId: 'tenant-a',
            siteId: 'site-1',
            cameraId: 'agent-1-cam-1',
            cameraName: 'Entry Cam',
            agentId: 'agent-1',
            zoneId: 'zone-1',
          }),
        ],
        expect.objectContaining({ ordered: false }),
      );
      expect(realtimeWs.broadcast).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'lnpr_update',
          tenantId: 'tenant-a',
          cameraId: 'agent-1-cam-1',
        }),
        'tenant-a',
      );
    } finally {
      if (originalInternalToken === undefined) {
        delete process.env.INTERNAL_SERVICE_TOKEN;
      } else {
        process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
      }
    }
  });

  it('mirrors accepted Redis LNPR compatibility events into the native LPR read model', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const topologyClient = {
      send: jest.fn().mockImplementation((pattern: { cmd?: string }) => {
        if (pattern.cmd === 'agents.list') {
          return of({ data: [{ tenantId: 'tenant-a', id: 'agent-1' }] });
        }
        if (pattern.cmd === 'cameras.registry') {
          return of({
            items: [
              {
                tenantId: 'tenant-a',
                id: 'agent-1-cam-1',
                cameraId: 'cam-1',
                siteId: 'site-1',
                name: 'Entry Cam',
                lprFlowRole: 'entry',
              },
            ],
          });
        }
        if (pattern.cmd === 'zones.list') {
          return of({ data: [{ tenantId: 'tenant-a', id: 'zone-1', name: 'Gate' }] });
        }
        return of({ data: [] });
      }),
    };
    const lprClient = {
      send: jest.fn().mockReturnValue(of({ accepted: true })),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      findOneAndUpdate: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      { broadcast: jest.fn() } as never,
    );
    (service as any).topologyClient = topologyClient;
    (service as any).lprClient = lprClient;

    const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    try {
      await (service as any).refreshRegistry();
      await (service as any).accumulate(
        [
          'meta',
          JSON.stringify({
            kind: 'lnpr_data',
            tenant_id: 'tenant-a',
            cam_id: 'cam-1',
            agent_id: 'agent-1',
            zone_id: 'zone-1',
            zone_name: 'Gate',
            ts: 1_770_000_000_000,
            data: [
              {
                plate_text: 'DL10CV8823',
                confidence: 0.984,
                direction: 'inbound',
                bbox: [0.35, 0.4, 0.15, 0.12],
              },
            ],
          }),
        ],
        'lnpr',
        { sourceStreamName: 'analytics:lnpr', sourceMessageId: '9-0' },
      );

      await (service as any).flush();

      expect(lprClient.send).toHaveBeenCalledWith(
        { cmd: 'lpr.recognitions.ingest' },
        expect.objectContaining({
          tenantId: 'tenant-a',
          cameraId: 'agent-1-cam-1',
          registryId: 'agent-1-cam-1',
          agentId: 'agent-1',
          siteId: 'site-1',
          zoneId: 'zone-1',
          zoneName: 'Gate',
          plateText: 'DL10CV8823',
          sourceEventId: 'analytics:lnpr:9-0:lnpr:0:DL10CV8823',
          internalToken: 'test-internal-token',
        }),
      );
    } finally {
      if (originalInternalToken === undefined) {
        delete process.env.INTERNAL_SERVICE_TOKEN;
      } else {
        process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
      }
    }
  });

  it('drops Redis LNPR topology registry items without per-row tenantId', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const topologyClient = {
      send: jest.fn().mockImplementation((pattern: { cmd?: string }) => {
        if (pattern.cmd === 'agents.list') {
          return of({ data: [] });
        }
        if (pattern.cmd === 'cameras.registry') {
          return of({
            tenantId: 'tenant-a',
            items: [
              {
                id: 'agent-1-cam-1',
                cameraId: 'cam-1',
                agentId: 'agent-1',
                site: 'site-1',
                zoneId: 'zone-1',
                name: 'Entry Cam',
              },
            ],
          });
        }
        if (pattern.cmd === 'zones.list') {
          return of({ data: [] });
        }
        return of({ data: [] });
      }),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      findOneAndUpdate: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      { findOne: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }) } as never,
      realtimeWs as never,
    );
    (service as any).topologyClient = topologyClient;
    (service as any).lprClient = {
      send: jest.fn().mockReturnValue(of({ accepted: true })),
    };

    const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    try {
      await (service as any).refreshRegistry();
      await (service as any).accumulate(
        [
          'meta',
          JSON.stringify({
            kind: 'lnpr_data',
            tenant_id: 'tenant-a',
            cam_id: 'cam-1',
            agent_id: 'agent-1',
            zone_id: 'zone-1',
            ts: 1_770_000_000_000,
            data: [
              {
                plate_text: 'DL10CV8821',
                confidence: 0.984,
                direction: 'inbound',
                bbox: [0.35, 0.4, 0.15, 0.12],
              },
            ],
          }),
        ],
        'lnpr',
        { sourceStreamName: 'analytics:lnpr', sourceMessageId: '1-0' },
      );

      await (service as any).flush();

      expect(lnprEventModel.insertMany).not.toHaveBeenCalled();
      expect(realtimeWs.broadcast).not.toHaveBeenCalled();
    } finally {
      if (originalInternalToken === undefined) {
        delete process.env.INTERNAL_SERVICE_TOKEN;
      } else {
        process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
      }
    }
  });

  it('rehydrates Redis stream identities after an empty local registry refresh clears topology cache', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const topologyClient = {
      send: jest.fn().mockImplementation((pattern: { cmd?: string }) => {
        if (pattern.cmd === 'agents.list') {
          return of({ data: [{ tenantId: 'tenant-a', id: 'agent-1' }] });
        }
        if (pattern.cmd === 'cameras.registry') {
          return of({
            tenantId: 'tenant-a',
            items: [
              {
                id: 'agent-1-cam-1',
                tenantId: 'tenant-a',
                cameraId: 'cam-1',
                agentId: 'agent-1',
                site: 'site-1',
                zoneId: 'zone-1',
                name: 'Entry Cam',
              },
            ],
          });
        }
        if (pattern.cmd === 'zones.list') {
          return of([]);
        }
        return of({ data: [] });
      }),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      findOneAndUpdate: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
    };
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      { findOne: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }) } as never,
      { broadcast: jest.fn() } as never,
    );
    (service as any).topologyClient = topologyClient;
    (service as any).lprClient = {
      send: jest.fn().mockReturnValue(of({ accepted: true })),
    };

    const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    try {
      await (service as any).refreshRegistry();
      await (service as any).accumulate(
        [
          'meta',
          JSON.stringify({
            kind: 'lnpr_data',
            tenant_id: 'tenant-a',
            cam_id: 'cam-1',
            agent_id: 'agent-1',
            zone_id: 'zone-1',
            ts: 1_770_000_000_000,
            data: [
              {
                plate_text: 'DL10CV8821',
                confidence: 0.984,
                direction: 'inbound',
                bbox: [0.35, 0.4, 0.15, 0.12],
              },
            ],
          }),
        ],
        'lnpr',
        { sourceStreamName: 'analytics:lnpr', sourceMessageId: '1-0' },
      );
      await (service as any).flush();

      expect(lnprEventModel.insertMany).toHaveBeenCalledTimes(1);

      lnprEventModel.insertMany.mockClear();
      await (service as any).refreshRegistry();
      await (service as any).accumulate(
        [
          'meta',
          JSON.stringify({
            kind: 'lnpr_data',
            tenant_id: 'tenant-a',
            cam_id: 'cam-1',
            agent_id: 'agent-1',
            zone_id: 'zone-1',
            ts: 1_770_000_001_000,
            data: [
              {
                plate_text: 'DL10CV8822',
                confidence: 0.981,
                direction: 'inbound',
                bbox: [0.35, 0.4, 0.15, 0.12],
              },
            ],
          }),
        ],
        'lnpr',
        { sourceStreamName: 'analytics:lnpr', sourceMessageId: '2-0' },
      );
      await (service as any).flush();

      expect(topologyClient.send).toHaveBeenCalledWith(
        { cmd: 'cameras.registry' },
        expect.objectContaining({ tenantId: 'tenant-a' }),
      );
      expect(
        topologyClient.send.mock.calls.filter(([pattern]) => pattern.cmd === 'cameras.registry'),
      ).toHaveLength(2);
      expect(lnprEventModel.insertMany).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            tenantId: 'tenant-a',
            cameraId: 'agent-1-cam-1',
            agentId: 'agent-1',
            plateText: 'DL10CV8822',
          }),
        ],
        expect.objectContaining({ ordered: false }),
      );
    } finally {
      if (originalInternalToken === undefined) {
        delete process.env.INTERNAL_SERVICE_TOKEN;
      } else {
        process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
      }
    }
  });

  it('derives durable source ids from Redis stream message ids when analytics payloads omit them', async () => {
    const perimeterStore = mockNewestDirectPerimeterStore();
    const perimeterModel = {
      bulkWrite: perimeterStore.bulkWrite,
      find: perimeterStore.find,
      findOneAndUpdate: jest.fn().mockResolvedValue({ totalIn: 2, totalOut: 1 }),
      updateOne: jest.fn(),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            agentId: 'agent-1',
            siteId: 'site-1',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'agent-1' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      findOneAndUpdate: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    (service as any).lprClient = {
      send: jest.fn().mockReturnValue(of({ accepted: true })),
    };

    await (service as any).refreshRegistry();
    await (service as any).accumulate(
      [
        'meta',
        JSON.stringify({
          kind: 'perimeter_data',
          tenant_id: 'tenant-a',
          agent_id: 'agent-1',
          camera_id: 'cam-1',
          ts: 1_770_000_000_000,
          data: [{ perimeter_id: 1, name: 'gate', occupancy: 6 }],
        }),
      ],
      'perimeter',
      { sourceStreamName: 'analytics:perimeter', sourceMessageId: '10-0' },
    );
    await (service as any).accumulate(
      [
        'meta',
        JSON.stringify({
          kind: 'lnpr_data',
          tenant_id: 'tenant-a',
          cam_id: 'cam-1',
          agent_id: 'agent-1',
          ts: 1_770_000_000_001,
          data: [
            {
              plate_text: 'DL10CV8821',
              confidence: 0.984,
              direction: 'inbound',
              bbox: [0.35, 0.4, 0.15, 0.12],
            },
          ],
        }),
      ],
      'lnpr',
      { sourceStreamName: 'analytics:lnpr', sourceMessageId: '11-0' },
    );

    await (service as any).flush();

    expect(eventModel.insertMany).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          tenantId: 'tenant-a',
          perimeterId: 'agent-1-cam-1_p1',
          sourceEventId: 'analytics:perimeter:10-0:perimeter:1',
        }),
      ],
      expect.objectContaining({ ordered: false }),
    );
    expect(lnprEventModel.insertMany).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          tenantId: 'tenant-a',
          sourceEventId: 'analytics:lnpr:11-0:lnpr:0:DL10CV8821',
        }),
      ],
      expect.objectContaining({ ordered: false }),
    );
  });

  it('keeps analytics flush state and realtime fanout scoped when tenants reuse metric IDs', async () => {
    const perimeterStore = mockNewestDirectPerimeterStore();
    const perimeterModel = {
      bulkWrite: perimeterStore.bulkWrite,
      find: perimeterStore.find,
      findOneAndUpdate: jest.fn(),
      updateOne: jest.fn(),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 0, upsertedCount: 1 }),
    };
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            name: 'Tenant A Gate',
          },
          {
            tenantId: 'tenant-b',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            name: 'Tenant B Gate',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          { tenantId: 'tenant-a', id: 'agent-1' },
          { tenantId: 'tenant-b', id: 'agent-1' },
        ]),
      ),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          { tenantId: 'tenant-a', id: 'zone-1' },
          { tenantId: 'tenant-b', id: 'zone-1' },
        ]),
      ),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      {} as never,
      {} as never,
      realtimeWs as never,
    );

    await (service as any).refreshRegistry();
    for (const [tenantId, occupancy] of [
      ['tenant-a', 3],
      ['tenant-b', 9],
    ] as const) {
      await (service as any).accumulate(
        [
          'meta',
          JSON.stringify({
            tenant_id: tenantId,
            kind: 'perimeter_data',
            agent_id: 'agent-1',
            camera_id: 'cam-1',
            zone_id: 'zone-1',
            ts: tenantId === 'tenant-a' ? 1_000 : 2_000,
            data: [{ perimeter_id: 1, name: 'gate', occupancy }],
          }),
        ],
        'perimeter',
      );
    }

    await (service as any).flush();

    expect(perimeterModel.bulkWrite).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          updateOne: expect.objectContaining({
            filter: { tenantId: 'tenant-a', id: 'agent-1-cam-1_p1' },
          }),
        }),
        expect.objectContaining({
          updateOne: expect.objectContaining({
            filter: { tenantId: 'tenant-b', id: 'agent-1-cam-1_p1' },
          }),
        }),
      ],
      expect.objectContaining({ ordered: false }),
    );
    expect(realtimeWs.broadcast).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'analytics_update',
        items: [expect.objectContaining({ id: 'agent-1-cam-1_p1', count: 3 })],
      }),
      'tenant-a',
    );
    expect(realtimeWs.broadcast).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'analytics_update',
        items: [expect.objectContaining({ id: 'agent-1-cam-1_p1', count: 9 })],
      }),
      'tenant-b',
    );
  });

  it('does not zero Main Door state or broadcast a false value when scheduled jobs run', async () => {
    const mainDoor = {
      tenantId: 'tenant-a',
      id: 'main-door',
      type: 'footfall',
      latestCount: 4,
      latestIn: 3,
      latestOut: 1,
      totalIn: 1245,
      totalOut: 1015,
      lastUpdated: Date.parse('2026-09-06T01:29:00.000Z'),
    };
    const before = { ...mainDoor };
    const perimeterModel = {
      updateMany: jest.fn(async (_filter, update) => {
        Object.assign(mainDoor, update.$set);
        return { modifiedCount: 1 };
      }),
      find: jest.fn().mockReturnValue(mockLeanResult([mainDoor])),
    };
    const realtimeWs = { broadcast: jest.fn() };
    const service = new AnalyticsService(
      perimeterModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      realtimeWs as never,
    );

    const scheduledJobs = Object.getOwnPropertyNames(AnalyticsService.prototype)
      .map((name) => (AnalyticsService.prototype as any)[name])
      .filter(
        (candidate) =>
          typeof candidate === 'function' &&
          Reflect.getMetadata(SCHEDULE_CRON_OPTIONS, candidate) !== undefined,
      );
    for (const job of scheduledJobs) await job.call(service);

    expect((service as unknown as Record<string, unknown>).resetAll).toBeUndefined();
    expect(mainDoor).toEqual(before);
    expect(perimeterModel.updateMany).not.toHaveBeenCalled();
    expect(realtimeWs.broadcast).not.toHaveBeenCalled();
  });

  it.each([87, 0] as const)(
    'keeps the newest unchanged direct reading of %i across reverse arrival and a later replay',
    async (count) => {
      const rollover = Date.parse('2026-09-06T07:00:00Z');
      const priorObservation = rollover - 1000;
      const nextObservation = rollover + 1000;
      const row = {
        tenantId: 'tenant-a',
        id: 'agent-1-cam-1_p1',
        type: 'perimeter',
        latestCount: count,
        lastUpdated: priorObservation,
      };
      const perimeterStore = mockNewestDirectPerimeterStore([row]);
      const perimeterModel = {
        findOneAndUpdate: jest.fn(),
        updateMany: jest.fn(async (filter, update) => {
          if (filter.type === row.type) Object.assign(row, update.$set);
          return { modifiedCount: 0 };
        }),
        find: perimeterStore.find,
        bulkWrite: perimeterStore.bulkWrite,
      };
      const cameraModel = {
        find: jest
          .fn()
          .mockReturnValue(
            mockLeanResult([
              { tenantId: 'tenant-a', id: 'agent-1-cam-1', cameraId: 'cam-1', name: 'Food Court' },
            ]),
          ),
      };
      const agentModel = {
        find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'agent-1' }])),
      };
      const zoneModel = { find: jest.fn().mockReturnValue(mockLeanResult([])) };
      const eventModel = { insertMany: jest.fn().mockResolvedValue([]) };
      const realtimeWs = { broadcast: jest.fn() };
      const service = new AnalyticsService(
        perimeterModel as never,
        eventModel as never,
        cameraModel as never,
        agentModel as never,
        zoneModel as never,
        {} as never,
        {} as never,
        {} as never,
        realtimeWs as never,
      );
      const stateKey = `tenant-a:${row.id}`;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(rollover);
      try {
        await (service as any).refreshRegistry();
        (service as any).lastKnownCounts.set(stateKey, count);
        (service as any).lastHistoryTs.set(stateKey, priorObservation);
        expect(row.latestCount).toBe(count);
        expect(row.lastUpdated).toBe(priorObservation);
        expect(realtimeWs.broadcast).not.toHaveBeenCalled();
        expect((service as any).lastHistoryTs.get(stateKey)).toBe(priorObservation);

        for (let batch = 0; batch < 3; batch++) {
          const observedAt = nextObservation + batch * 500;
          clock.mockReturnValue(observedAt);
          // A delayed message arriving second must not replace the newer observation already
          // waiting in the same flush window.
          for (const ts of [observedAt, observedAt - 1]) {
            await (service as any).accumulate(
              [
                'meta',
                JSON.stringify({
                  tenant_id: 'tenant-a',
                  kind: 'perimeter_data',
                  agent_id: 'agent-1',
                  camera_id: 'cam-1',
                  ts,
                  data: [{ perimeter_id: 1, name: 'food_court', occupancy: count }],
                }),
              ],
              'perimeter',
            );
          }
          expect(perimeterModel.bulkWrite).toHaveBeenCalledTimes(batch);
          await (service as any).flush();

          expect(perimeterModel.bulkWrite).toHaveBeenCalledTimes(batch + 1);
          const operations = perimeterModel.bulkWrite.mock.calls[batch][0];
          expect(operations).toHaveLength(1);
          const directObservation =
            operations[0].updateOne.update[0].$replaceWith.$cond[1].$mergeObjects[1];
          expect(operations[0].updateOne.timestamps).toBe(false);
          expect(directObservation.lastUpdated).toBe(observedAt);
          expect(directObservation.totalIn).toBeUndefined();
          expect(directObservation.totalOut).toBeUndefined();
          expect(row.latestCount).toBe(count);
          expect(row.lastUpdated).toBe(observedAt);
          expect(realtimeWs.broadcast).toHaveBeenCalledTimes(batch + 1);
          expect(realtimeWs.broadcast).toHaveBeenNthCalledWith(
            batch + 1,
            {
              kind: 'analytics_update',
              items: [
                expect.objectContaining({
                  id: row.id,
                  type: 'perimeter',
                  count,
                  ts: observedAt,
                  tenantId: 'tenant-a',
                }),
              ],
            },
            'tenant-a',
          );
        }
        expect(perimeterModel.findOneAndUpdate).not.toHaveBeenCalled();
        expect(perimeterModel.updateMany).not.toHaveBeenCalled();

        const newestObservation = nextObservation + 2 * 500;
        const delayedObservation = newestObservation - 250;
        // Simulate losing every process memo on restart. The database timestamp is the guard.
        (service as any).lastKnownCounts.clear();
        await (service as any).accumulate(
          [
            'meta',
            JSON.stringify({
              tenant_id: 'tenant-a',
              kind: 'perimeter_data',
              agent_id: 'agent-1',
              camera_id: 'cam-1',
              ts: delayedObservation,
              data: [{ perimeter_id: 1, name: 'food_court', occupancy: count }],
            }),
          ],
          'perimeter',
        );
        await (service as any).flush();
        expect(perimeterModel.bulkWrite).toHaveBeenCalledTimes(4);
        expect(row.latestCount).toBe(count);
        expect(row.lastUpdated).toBe(newestObservation);
        expect(realtimeWs.broadcast).toHaveBeenCalledTimes(3);
        expect(realtimeWs.broadcast).not.toHaveBeenCalledWith(
          expect.objectContaining({
            items: [expect.objectContaining({ ts: delayedObservation })],
          }),
          'tenant-a',
        );
        // Rollover must not defeat the existing history throttle while refreshing the live reading.
        expect(eventModel.insertMany).not.toHaveBeenCalled();
        expect((service as any).lastHistoryTs.get(stateKey)).toBe(priorObservation);
        expect((service as any).pendingUpdates.size).toBe(0);
      } finally {
        clock.mockRestore();
      }
    },
  );

  it('keeps accepting legacy cam_id for existing analytics producers', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'demo',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            name: 'Gate Cam 01',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'demo', id: 'agent-1' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'demo', id: 'zone-1' }])),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      {} as never,
      {} as never,
      realtimeWs as never,
    );

    await (service as any).refreshRegistry();
    await (service as any).accumulate(
      [
        'meta',
        JSON.stringify({
          kind: 'perimeter_data',
          tenant_id: 'demo',
          agent_id: 'agent-1',
          cam_id: 'cam-1',
          zone_id: 'zone-1',
          ts: 2_000,
          data: [{ perimeter_id: 1, name: 'gate', occupancy: 4 }],
        }),
      ],
      'perimeter',
    );

    const updates = Array.from(((service as any).pendingUpdates as Map<string, any>).values());
    expect(updates).toHaveLength(1);
    expect(updates[0]).toEqual(
      expect.objectContaining({
        tenantId: 'demo',
        cameraId: 'agent-1-cam-1',
      }),
    );
  });

  it('persists valid lnpr detections and broadcasts a tenant-scoped lnpr_update payload', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'gate-floor-agent-cam-1',
            cameraId: 'cam-1',
            name: 'Gate Cam 01',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest
        .fn()
        .mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'gate-floor-agent' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'gate-zone' }])),
    };
    const perimeterModel = {
      bulkWrite: jest.fn(),
      findOneAndUpdate: jest.fn(),
      updateOne: jest.fn(),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      findOneAndUpdate: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    const debugSpy = jest
      .spyOn((service as any).logger, 'debug')
      .mockImplementation(() => undefined);

    await (service as any).refreshRegistry();
    await (service as any).accumulate(
      [
        'meta',
        JSON.stringify({
          kind: 'lnpr_data',
          tenant_id: 'tenant-a',
          cam_id: 'cam-1',
          agent_id: 'gate-floor-agent',
          zone_id: 'gate-zone',
          zone_name: 'Gate',
          ts: 1_770_000_000_000,
          data: [
            {
              plate_text: 'DL10CV8821',
              confidence: 0.984,
              direction: 'inbound',
              bbox: [0.35, 0.4, 0.15, 0.12],
              watchlist_status: 'blacklisted',
              watchlist_label: 'Denied vehicle',
              vehicle_class: 'sedan',
            },
            {
              plate_text: 'DL10CV8822',
              confidence: 1.4,
              direction: 'outbound',
              bbox: [0.1, 0.1, 0.2, 0.2],
              watchlist_status: 'whitelisted',
            },
          ],
        }),
      ],
      'lnpr',
    );

    await (service as any).flush();

    expect(lnprEventModel.insertMany).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          tenantId: 'tenant-a',
          cameraId: 'gate-floor-agent-cam-1',
          cameraName: 'Gate Cam 01',
          agentId: 'gate-floor-agent',
          zoneId: 'gate-zone',
          zoneName: 'Gate',
          plateText: 'DL10CV8821',
          watchlistStatus: 'blacklisted',
        }),
      ]),
      expect.objectContaining({ ordered: false }),
    );
    expect(lnprEventModel.insertMany.mock.calls[0][0]).toHaveLength(1);
    expect(realtimeWs.broadcast).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'lnpr_update',
        tenantId: 'tenant-a',
        cameraId: 'gate-floor-agent-cam-1',
        cameraName: 'Gate Cam 01',
        agentId: 'gate-floor-agent',
        zoneId: 'gate-zone',
        zoneName: 'Gate',
        detections: [
          expect.objectContaining({
            plateText: 'DL10CV8821',
            watchlistStatus: 'blacklisted',
          }),
        ],
      }),
      'tenant-a',
    );
  });

  it('rejects LNPR stream detections without explicit tenant context', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'gate-floor-agent-cam-1',
            cameraId: 'cam-1',
            name: 'Gate Cam 01',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest
        .fn()
        .mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'gate-floor-agent' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const service = new AnalyticsService(
      { bulkWrite: jest.fn(), findOneAndUpdate: jest.fn(), updateOne: jest.fn() } as never,
      eventModel as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      {} as never,
      {} as never,
      { broadcast: jest.fn() } as never,
    );

    await (service as any).refreshRegistry();
    await (service as any).accumulate(
      [
        'meta',
        JSON.stringify({
          kind: 'lnpr_data',
          cam_id: 'cam-1',
          agent_id: 'gate-floor-agent',
          ts: 1_770_000_000_000,
          data: [{ plate_text: 'DL10CV8821', confidence: 0.984 }],
        }),
      ],
      'lnpr',
    );
    await (service as any).flush();

    expect(lnprEventModel.insertMany).not.toHaveBeenCalled();
  });

  it('keeps LNPR stream detections even when bbox and zone evidence are absent', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'gate-floor-agent-cam-1',
            cameraId: 'cam-1',
            siteId: 'site-1',
            name: 'Gate Cam 01',
            lprFlowRole: 'bidirectional',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest
        .fn()
        .mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'gate-floor-agent' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const perimeterModel = {
      bulkWrite: jest.fn(),
      findOneAndUpdate: jest.fn(),
      updateOne: jest.fn(),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    const debugSpy = jest
      .spyOn((service as any).logger, 'debug')
      .mockImplementation(() => undefined);

    await (service as any).refreshRegistry();
    await (service as any).accumulate(
      [
        'meta',
        JSON.stringify({
          kind: 'lnpr_data',
          tenant_id: 'tenant-a',
          cam_id: 'cam-1',
          agent_id: 'gate-floor-agent',
          ts: 1_770_000_000_000,
          data: [
            {
              plate_text: 'DL10CV8821',
              confidence: 0.984,
              direction: 'inbound',
              snapshot_url: 'https://example.test/entry.jpg',
              recording_url: 'https://example.test/clip.mp4',
              recording_duration_seconds: 18,
              watchlist_status: 'blacklisted',
              watchlist_label: 'Denied vehicle',
              vehicle_class: 'sedan',
            },
          ],
        }),
      ],
      'lnpr',
    );

    await (service as any).flush();

    expect(lnprEventModel.insertMany).toHaveBeenCalledTimes(1);
    expect(lnprEventModel.insertMany.mock.calls[0][0][0].bbox).toBeUndefined();
    expect(lnprEventModel.insertMany).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          tenantId: 'tenant-a',
          siteId: 'site-1',
          cameraId: 'gate-floor-agent-cam-1',
          cameraName: 'Gate Cam 01',
          agentId: 'gate-floor-agent',
          plateText: 'DL10CV8821',
          snapshotUrl: 'https://example.test/entry.jpg',
          recordingUrl: 'https://example.test/clip.mp4',
          recordingDurationSeconds: 18,
          watchlistStatus: 'blacklisted',
          watchlistLabel: 'Denied vehicle',
          vehicleClass: 'sedan',
        }),
      ],
      expect.objectContaining({ ordered: false }),
    );
    expect(
      debugSpy.mock.calls.some(([message]) => String(message).includes('"missing_bbox"')),
    ).toBe(true);

    expect(lprVisitSessionModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        siteId: 'site-1',
        cameraId: 'gate-floor-agent-cam-1',
        direction: 'inbound',
        status: 'inside',
        entrySnapshot: expect.objectContaining({
          tag: 'entry',
          imageUrl: 'https://example.test/entry.jpg',
        }),
        recording: expect.objectContaining({
          source: 'ai-service',
          url: 'https://example.test/clip.mp4',
          durationSeconds: 18,
        }),
      }),
    );
    expect(realtimeWs.broadcast).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'lnpr_update',
        tenantId: 'tenant-a',
        cameraId: 'gate-floor-agent-cam-1',
        detections: [
          expect.objectContaining({
            plateText: 'DL10CV8821',
            snapshotUrl: 'https://example.test/entry.jpg',
            recordingUrl: 'https://example.test/clip.mp4',
          }),
        ],
      }),
      'tenant-a',
    );
  });

  it('keeps LNPR stream detections when bbox evidence is malformed and logs the degradation', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'gate-floor-agent-cam-1',
            cameraId: 'cam-1',
            siteId: 'site-1',
            name: 'Gate Cam 01',
            lprFlowRole: 'bidirectional',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest
        .fn()
        .mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'gate-floor-agent' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'gate-zone' }])),
    };
    const perimeterModel = {
      bulkWrite: jest.fn(),
      findOneAndUpdate: jest.fn(),
      updateOne: jest.fn(),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    const debugSpy = jest
      .spyOn((service as any).logger, 'debug')
      .mockImplementation(() => undefined);

    await (service as any).refreshRegistry();
    await (service as any).accumulate(
      [
        'meta',
        JSON.stringify({
          kind: 'lnpr_data',
          tenant_id: 'tenant-a',
          cam_id: 'cam-1',
          agent_id: 'gate-floor-agent',
          ts: 1_770_000_000_000,
          data: [
            {
              plate_text: 'DL10CV8821',
              confidence: 0.984,
              direction: 'inbound',
              bbox: [0.35, 0.4, 0.18],
              snapshot_url: 'https://example.test/entry.jpg',
              recording_url: 'https://example.test/clip.mp4',
              recording_duration_seconds: 18,
              watchlist_status: 'blacklisted',
              watchlist_label: 'Denied vehicle',
              vehicle_class: 'sedan',
            },
          ],
        }),
      ],
      'lnpr',
    );

    await (service as any).flush();

    expect(lnprEventModel.insertMany).toHaveBeenCalledTimes(1);
    expect(lnprEventModel.insertMany.mock.calls[0][0][0].bbox).toBeUndefined();
    expect(
      debugSpy.mock.calls.some(([message]) => String(message).includes('"invalid_bbox"')),
    ).toBe(true);
    expect(realtimeWs.broadcast).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'lnpr_update',
        tenantId: 'tenant-a',
        cameraId: 'gate-floor-agent-cam-1',
        detections: [
          expect.objectContaining({
            plateText: 'DL10CV8821',
            recordingUrl: 'https://example.test/clip.mp4',
          }),
        ],
      }),
      'tenant-a',
    );
  });

  it('keeps an open bidirectional session inside when a follow-up recognition arrives without exit evidence', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'gate-floor-agent-cam-1',
            cameraId: 'cam-1',
            siteId: 'site-1',
            name: 'Gate Cam 01',
            lprFlowRole: 'bidirectional',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest
        .fn()
        .mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'gate-floor-agent' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'gate-zone' }])),
    };
    const perimeterModel = {
      bulkWrite: jest.fn(),
      findOneAndUpdate: jest.fn(),
      updateOne: jest.fn(),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const openSession = {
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
      entryAt: 1_769_999_940_000,
      firstDetectionAt: 1_769_999_940_000,
      latestDetectionAt: 1_769_999_940_000,
      detectionCount: 1,
      lastSeenCameraId: 'gate-floor-agent-cam-1',
      entrySnapshot: {
        tag: 'entry',
        ts: 1_769_999_940_000,
        imageUrl: 'https://example.test/original-entry.jpg',
      },
      status: 'inside',
      policyStatus: 'unconfigured',
      confidence: 0.9,
      direction: 'inbound',
      watchlistStatus: 'unknown',
      snapshots: [
        {
          tag: 'entry',
          ts: 1_769_999_940_000,
          imageUrl: 'https://example.test/original-entry.jpg',
        },
      ],
    };
    const lprVisitSessionModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce({
          sort: jest.fn().mockReturnValue({
            lean: jest.fn().mockResolvedValue(openSession),
          }),
        })
        .mockReturnValueOnce({
          sort: jest.fn().mockReturnValue({
            lean: jest.fn().mockResolvedValue(openSession),
          }),
        }),
      create: jest.fn().mockResolvedValue({ _id: 'session-2' }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    (service as any).lprClient = mockNativeLprClient();
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

    await withTestInternalToken(async () => {
      await (service as any).refreshRegistry();
      await service.ingestLprRecognition('tenant-a', {
        timestamp: 1_770_000_000_000,
        camera: { id: 'cam-1' },
        agent: { id: 'gate-floor-agent' },
        plate: { text: 'DL10CV8821', confidence: 0.92 },
        snapshot: { publicUrl: 'https://example.test/follow-up.jpg' },
        recording: {
          publicUrl: 'https://example.test/follow-up.mp4',
          durationSeconds: 12,
          mimeType: 'video/mp4',
        },
      });
    });

    expect(lnprEventModel.insertMany).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          tenantId: 'tenant-a',
          siteId: 'site-1',
          cameraId: 'gate-floor-agent-cam-1',
          direction: 'inbound',
          snapshotUrl: 'https://example.test/follow-up.jpg',
          recordingUrl: 'https://example.test/follow-up.mp4',
        }),
      ],
      expect.objectContaining({ ordered: false }),
    );
    expect(lprVisitSessionModel.updateOne).toHaveBeenCalledWith(
      { _id: 'session-1', tenantId: 'tenant-a' },
      expect.objectContaining({
        $set: expect.objectContaining({
          status: 'inside',
          direction: 'inbound',
          firstDetectionAt: 1_769_999_940_000,
          latestDetectionAt: 1_770_000_000_000,
          detectionCount: 2,
          lastSeenCameraId: 'gate-floor-agent-cam-1',
          pairingReason: 'bidirectional_same_camera_refresh',
          snapshots: expect.arrayContaining([
            expect.objectContaining({
              tag: 'entry',
              imageUrl: 'https://example.test/original-entry.jpg',
            }),
            expect.objectContaining({
              tag: 'pass',
              imageUrl: 'https://example.test/follow-up.jpg',
            }),
          ]),
          recording: expect.objectContaining({
            url: 'https://example.test/follow-up.mp4',
            durationSeconds: 12,
            mimeType: 'video/mp4',
          }),
        }),
      }),
    );
    expect(lprVisitSessionModel.create).not.toHaveBeenCalled();
    expect(realtimeWs.broadcast).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'lnpr_update',
        tenantId: 'tenant-a',
        cameraId: 'gate-floor-agent-cam-1',
        detections: [
          expect.objectContaining({
            direction: 'inbound',
          }),
        ],
      }),
      'tenant-a',
    );
  });

  it('skips historical LNPR backfill when visit sessions already exist', async () => {
    const lnprEventModel = {
      countDocuments: jest.fn().mockResolvedValue(7),
      find: jest.fn(),
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      countDocuments: jest.fn().mockResolvedValue(1),
      findOne: jest.fn(),
      updateOne: jest.fn(),
      create: jest.fn(),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    const createDerivedVehicleAlert = jest
      .spyOn(service as any, 'createDerivedVehicleAlert')
      .mockResolvedValue(undefined);

    await (service as any).ensureLprVisitSessionBackfill();

    expect(lnprEventModel.find).not.toHaveBeenCalled();
    expect(lprVisitSessionModel.create).not.toHaveBeenCalled();
    expect(createDerivedVehicleAlert).not.toHaveBeenCalled();
  });

  it('skips rebuild replay when scoped visit sessions already exist and clearExisting is not set', async () => {
    const events = [
      {
        _id: 'evt-1',
        tenantId: 'tenant-a',
        cameraId: 'gate-floor-agent-cam-1',
        agentId: 'gate-floor-agent',
        ts: 1_770_000_000_000,
        plateText: 'DL10CV8821',
        confidence: 0.98,
        direction: 'inbound',
        snapshotUrl: 'https://example.test/entry.jpg',
      },
      {
        _id: 'evt-2',
        tenantId: 'tenant-a',
        cameraId: 'gate-floor-agent-cam-1',
        agentId: 'gate-floor-agent',
        ts: 1_770_000_060_000,
        plateText: 'DL10CV8821',
        confidence: 0.98,
        direction: 'outbound',
        snapshotUrl: 'https://example.test/exit.jpg',
      },
    ];
    const lnprEventModel = {
      countDocuments: jest.fn().mockResolvedValue(2),
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockReturnValue({
            cursor: jest.fn().mockImplementation(async function* cursor() {
              yield events[0];
              yield events[1];
            }),
          }),
        }),
      }),
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      countDocuments: jest.fn().mockResolvedValue(1),
      deleteMany: jest.fn().mockResolvedValue({ deletedCount: 0 }),
    };
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      {
        findOne: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      } as never,
      {
        broadcast: jest.fn(),
      } as never,
    );
    const sessionizeSpy = jest
      .spyOn(service as any, 'sessionizeLnprEvents')
      .mockResolvedValue(undefined);

    const result = await (service as any).rebuildLprVisitSessions({
      tenantId: 'tenant-a',
      cameraId: 'gate-floor-agent-cam-1',
      batchSize: 1,
    });

    expect(lprVisitSessionModel.deleteMany).not.toHaveBeenCalled();
    expect(sessionizeSpy).not.toHaveBeenCalled();
    expect(result).toEqual(
      expect.objectContaining({
        existingSessionCount: 1,
        eventCount: 2,
        processed: 0,
        deletedSessionCount: 0,
        skipped: true,
        requiresClearExisting: true,
      }),
    );
  });

  it('replays LNPR events for a scoped rebuild after clearing the targeted window', async () => {
    const events = [
      {
        _id: 'evt-1',
        tenantId: 'tenant-a',
        cameraId: 'gate-floor-agent-cam-1',
        agentId: 'gate-floor-agent',
        ts: 1_770_000_000_000,
        plateText: 'DL10CV8821',
        confidence: 0.98,
        direction: 'inbound',
      },
      {
        _id: 'evt-2',
        tenantId: 'tenant-a',
        cameraId: 'gate-floor-agent-cam-1',
        agentId: 'gate-floor-agent',
        ts: 1_770_000_060_000,
        plateText: 'DL10CV8821',
        confidence: 0.98,
        direction: 'outbound',
      },
    ];
    const lnprEventModel = {
      countDocuments: jest.fn().mockResolvedValue(2),
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockReturnValue({
            cursor: jest.fn().mockImplementation(async function* cursor() {
              yield events[0];
              yield events[1];
            }),
          }),
        }),
      }),
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      countDocuments: jest.fn().mockResolvedValue(1),
      deleteMany: jest.fn().mockResolvedValue({ deletedCount: 1 }),
    };
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      {
        findOne: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      } as never,
      {
        broadcast: jest.fn(),
      } as never,
    );
    const sessionizeSpy = jest
      .spyOn(service as any, 'sessionizeLnprEvents')
      .mockResolvedValue(undefined);

    const result = await (service as any).rebuildLprVisitSessions({
      tenantId: 'tenant-a',
      cameraId: 'gate-floor-agent-cam-1',
      fromTs: 1_770_000_000_000,
      toTs: 1_770_000_060_000,
      clearExisting: true,
      batchSize: 1,
    });

    expect(lprVisitSessionModel.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraId: 'gate-floor-agent-cam-1',
        $and: expect.any(Array),
      }),
    );
    expect(lnprEventModel.countDocuments).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraId: 'gate-floor-agent-cam-1',
        ts: {
          $gte: 1_770_000_000_000,
          $lte: 1_770_000_060_000,
        },
      }),
    );
    expect(sessionizeSpy).toHaveBeenCalledTimes(2);
    expect(result).toEqual(
      expect.objectContaining({
        existingSessionCount: 1,
        eventCount: 2,
        processed: 2,
        deletedSessionCount: 1,
        skipped: false,
        requiresClearExisting: false,
      }),
    );
  });

  it('rejects clearExisting rebuilds that do not narrow the destructive scope', async () => {
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        countDocuments: jest.fn(),
        find: jest.fn(),
        insertMany: jest.fn(),
      } as never,
      {
        countDocuments: jest.fn(),
        deleteMany: jest.fn(),
      } as never,
      {
        findOne: jest.fn(),
      } as never,
      {
        broadcast: jest.fn(),
      } as never,
    );

    await expect(
      (service as any).rebuildLprVisitSessions({
        tenantId: 'tenant-a',
        clearExisting: true,
      }),
    ).rejects.toThrow('clearExisting rebuild requires siteId, cameraId, or a time window scope');
  });

  it('rejects clearExisting rebuilds without tenant even when another scope is supplied', async () => {
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        countDocuments: jest.fn(),
        find: jest.fn(),
        insertMany: jest.fn(),
      } as never,
      {
        countDocuments: jest.fn(),
        deleteMany: jest.fn(),
      } as never,
      {
        findOne: jest.fn(),
      } as never,
      {
        broadcast: jest.fn(),
      } as never,
    );

    await expect(
      (service as any).rebuildLprVisitSessions({
        cameraId: 'shared-camera-id',
        clearExisting: true,
      }),
    ).rejects.toThrow('clearExisting rebuild requires tenantId');
  });

  it('skips lnpr stream entries for unknown cameras or agents', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'gate-floor-agent-cam-1',
            cameraId: 'cam-1',
            name: 'Gate Cam 01',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest
        .fn()
        .mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'gate-floor-agent' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'gate-zone' }])),
    };
    const perimeterModel = {
      bulkWrite: jest.fn(),
      findOneAndUpdate: jest.fn(),
      updateOne: jest.fn(),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      {} as never,
      {} as never,
      realtimeWs as never,
    );
    const warnSpy = jest.spyOn((service as any).logger, 'warn').mockImplementation(() => undefined);

    await (service as any).refreshRegistry();
    await (service as any).accumulate(
      [
        'meta',
        JSON.stringify({
          kind: 'lnpr_data',
          tenant_id: 'tenant-a',
          cam_id: 'cam-99',
          agent_id: 'gate-floor-agent',
          zone_id: 'gate-zone',
          ts: 1_770_000_000_000,
          data: [
            {
              plate_text: 'DL10CV9999',
              confidence: 0.91,
              direction: 'inbound',
              bbox: [0.35, 0.4, 0.15, 0.12],
              watchlist_status: 'blacklisted',
            },
          ],
        }),
      ],
      'lnpr',
    );
    await (service as any).accumulate(
      [
        'meta',
        JSON.stringify({
          kind: 'lnpr_data',
          tenant_id: 'tenant-a',
          cam_id: 'cam-1',
          agent_id: 'unknown-agent',
          zone_id: 'gate-zone',
          ts: 1_770_000_000_000,
          data: [
            {
              plate_text: 'DL10CV8888',
              confidence: 0.91,
              direction: 'inbound',
              bbox: [0.35, 0.4, 0.15, 0.12],
              watchlist_status: 'blacklisted',
            },
          ],
        }),
      ],
      'lnpr',
    );

    await (service as any).flush();

    expect(lnprEventModel.insertMany).not.toHaveBeenCalled();
    expect(
      warnSpy.mock.calls.some(([message]) =>
        String(message).includes('"reason":"unresolved_tenant"'),
      ),
    ).toBe(true);
    expect(
      warnSpy.mock.calls.some(([message]) => String(message).includes('"reason":"unknown_agent"')),
    ).toBe(true);
    expect(realtimeWs.broadcast).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'lnpr_update' }),
      expect.any(String),
    );
  });

  it('backfills visit sessions from historical lnpr events without emitting derived alerts', async () => {
    const eventA = {
      _id: 'evt-1',
      tenantId: 'tenant-a',
      cameraId: 'gate-floor-agent-cam-1',
      cameraName: 'Gate Cam 01',
      agentId: 'gate-floor-agent',
      zoneId: 'gate-zone',
      zoneName: 'Gate',
      ts: 1_770_000_000_000,
      plateText: 'DL10CV8821',
      confidence: 0.98,
      direction: 'inbound',
      bbox: [0.35, 0.4, 0.15, 0.12],
      watchlistStatus: 'unknown',
      snapshotUrl: 'https://example.test/entry.jpg',
    };
    const eventB = {
      ...eventA,
      _id: 'evt-2',
      ts: 1_770_000_060_000,
      direction: 'outbound',
      snapshotUrl: 'https://example.test/exit.jpg',
      recordingUrl: 'https://example.test/clip.mp4',
    };

    const lnprEventModel = {
      countDocuments: jest.fn().mockResolvedValue(2),
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockReturnValue({
            cursor: jest.fn().mockImplementation(async function* cursor() {
              yield eventA;
              yield eventB;
            }),
          }),
        }),
      }),
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      countDocuments: jest.fn().mockResolvedValue(0),
      findOne: jest
        .fn()
        .mockReturnValueOnce({
          sort: jest.fn().mockReturnValue({
            lean: jest.fn().mockResolvedValue(null),
          }),
        })
        .mockReturnValueOnce({
          sort: jest.fn().mockReturnValue({
            lean: jest.fn().mockResolvedValue({
              _id: 'session-1',
              entryAt: eventA.ts,
              status: 'inside',
              snapshots: [{ tag: 'entry', ts: eventA.ts, imageUrl: eventA.snapshotUrl }],
            }),
          }),
        }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    const createDerivedVehicleAlert = jest
      .spyOn(service as any, 'createDerivedVehicleAlert')
      .mockResolvedValue(undefined);

    await (service as any).ensureLprVisitSessionBackfill();

    expect(lprVisitSessionModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        plateText: 'DL10CV8821',
        entrySnapshot: expect.objectContaining({ imageUrl: 'https://example.test/entry.jpg' }),
      }),
    );
    expect(lprVisitSessionModel.updateOne).toHaveBeenCalledWith(
      { _id: 'session-1', tenantId: 'tenant-a' },
      expect.objectContaining({
        $set: expect.objectContaining({
          exitSnapshot: expect.objectContaining({ imageUrl: 'https://example.test/exit.jpg' }),
          recording: expect.objectContaining({ url: 'https://example.test/clip.mp4' }),
        }),
      }),
    );
    expect(createDerivedVehicleAlert).not.toHaveBeenCalled();
  });

  it('refreshes stale topology registry before rejecting HTTP LPR recognition identities', async () => {
    const cameraModel = {
      find: jest
        .fn()
        .mockReturnValueOnce(mockLeanResult([]))
        .mockReturnValue(
          mockLeanResult([
            {
              tenantId: 'tenant-a',
              id: 'agent-1-cam-1',
              cameraId: 'cam-1',
              siteId: 'site-1',
              name: 'Entry Cam',
              lprFlowRole: 'entry',
            },
          ]),
        ),
    };
    const agentModel = {
      find: jest
        .fn()
        .mockReturnValueOnce(mockLeanResult([]))
        .mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'agent-1' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    (service as any).lprClient = mockNativeLprClient();

    await withTestInternalToken(async () => {
      await (service as any).refreshRegistry();
      await service.ingestLprRecognition('tenant-a', {
        timestamp: 1_770_000_000_000,
        camera: { id: 'cam-1' },
        agent: { id: 'agent-1' },
        plate: { text: 'DL10CV8821', confidence: 0.92 },
        snapshot: { publicUrl: 'https://example.test/entry.jpg' },
      });
    });

    expect(cameraModel.find).toHaveBeenCalledTimes(2);
    expect(agentModel.find).toHaveBeenCalledTimes(2);
    expect(lnprEventModel.insertMany).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          tenantId: 'tenant-a',
          siteId: 'site-1',
          cameraId: 'agent-1-cam-1',
          agentId: 'agent-1',
          direction: 'inbound',
        }),
      ],
      expect.objectContaining({ ordered: false }),
    );
  });

  it('hydrates HTTP LPR recognition identities from topology service when analytics uses a separate database', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const topologyClient = {
      send: jest.fn().mockImplementation((pattern: { cmd?: string }) => {
        if (pattern.cmd === 'agents.list') {
          return of({ data: [{ tenantId: 'tenant-a', id: 'agent-1' }] });
        }
        if (pattern.cmd === 'cameras.registry') {
          return of({
            items: [
              {
                tenantId: 'tenant-a',
                id: 'agent-1-cam-1',
                cameraId: 'cam-1',
                siteId: 'site-1',
                name: 'Entry Cam',
                lprFlowRole: 'entry',
              },
            ],
          });
        }
        if (pattern.cmd === 'zones.list') {
          return of({ data: [{ tenantId: 'tenant-a', id: 'zone-1' }] });
        }
        return of({ data: [] });
      }),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    (service as any).topologyClient = topologyClient;
    (service as any).lprClient = mockNativeLprClient();

    const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    try {
      await (service as any).refreshRegistry();
      await service.ingestLprRecognition('tenant-a', {
        timestamp: 1_770_000_000_000,
        camera: { id: 'cam-1' },
        agent: { id: 'agent-1' },
        zone: { id: 'zone-1' },
        plate: { text: 'DL10CV8821', confidence: 0.92 },
        snapshot: { publicUrl: 'https://example.test/entry.jpg' },
      });

      expect(topologyClient.send).toHaveBeenCalledWith(
        { cmd: 'agents.list' },
        expect.objectContaining({ tenantId: 'tenant-a' }),
      );
      expect(topologyClient.send).toHaveBeenCalledWith(
        { cmd: 'cameras.registry' },
        expect.objectContaining({ tenantId: 'tenant-a' }),
      );
      expect(lnprEventModel.insertMany).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            tenantId: 'tenant-a',
            siteId: 'site-1',
            cameraId: 'agent-1-cam-1',
            agentId: 'agent-1',
            zoneId: 'zone-1',
            direction: 'inbound',
          }),
        ],
        expect.objectContaining({ ordered: false }),
      );
    } finally {
      if (originalInternalToken === undefined) {
        delete process.env.INTERNAL_SERVICE_TOKEN;
      } else {
        process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
      }
    }
  });

  it('assigns a stable sourceEventId for HTTP LPR recognitions that omit vendor event ids', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            agentId: 'agent-1',
            siteId: 'site-1',
            lprFlowRole: 'entry',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'agent-1' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'zone-1' }])),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    (service as any).lprClient = mockNativeLprClient();

    await withTestInternalToken(async () => {
      await (service as any).refreshRegistry();
      await service.ingestLprRecognition('tenant-a', {
        timestamp: 1_770_000_000_000,
        camera: { id: 'cam-1' },
        agent: { id: 'agent-1' },
        zone: { id: 'zone-1' },
        plate: { text: 'DL10CV8821', confidence: 0.92 },
      });
    });

    expect(lnprEventModel.insertMany).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          tenantId: 'tenant-a',
          cameraId: 'agent-1-cam-1',
          sourceEventId: expect.stringMatching(/^http-lpr:[a-f0-9]{64}$/),
        }),
      ],
      expect.objectContaining({ ordered: false }),
    );
  });

  it('treats duplicate HTTP LPR recognition source events as replayed events', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            agentId: 'agent-1',
            siteId: 'site-1',
            lprFlowRole: 'entry',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'agent-1' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'zone-1' }])),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockRejectedValue({ code: 11000 }),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const lprClient = mockNativeLprClient();

    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    (service as any).lprClient = lprClient;

    const result = await withTestInternalToken(async () => {
      await (service as any).refreshRegistry();
      return service.ingestLprRecognition('tenant-a', {
        timestamp: 1_770_000_000_000,
        camera: { id: 'cam-1' },
        agent: { id: 'agent-1' },
        zone: { id: 'zone-1' },
        sourceEventId: 'vendor-lpr-evt-1',
        plate: { text: 'DL10CV8821', confidence: 0.92 },
      });
    });

    expect(result).toEqual(
      expect.objectContaining({
        acknowledged: true,
        replayed: true,
        cameraId: 'agent-1-cam-1',
      }),
    );
    expect(lprVisitSessionModel.create).not.toHaveBeenCalled();
    expect(realtimeWs.broadcast).not.toHaveBeenCalled();
    expect(lprClient.send).toHaveBeenCalledWith(
      { cmd: 'lpr.recognitions.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceEventId: 'vendor-lpr-evt-1',
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('keeps canonical HTTP LPR ingestion authoritative when the native read-model mirror fails', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            agentId: 'agent-1',
            siteId: 'site-1',
            lprFlowRole: 'entry',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'agent-1' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'zone-1' }])),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([{ _id: 'lnpr-event-1' }]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const lprClient = {
      send: jest.fn().mockReturnValue(throwError(() => new Error('native mirror unavailable'))),
    };

    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    (service as any).lprClient = lprClient;

    const result = await withTestInternalToken(async () => {
      await (service as any).refreshRegistry();
      return service.ingestLprRecognition('tenant-a', {
        timestamp: 1_770_000_000_000,
        camera: { id: 'cam-1' },
        agent: { id: 'agent-1' },
        zone: { id: 'zone-1' },
        sourceEventId: 'vendor-lpr-evt-2',
        plate: { text: 'DL10CV8822', confidence: 0.93 },
      });
    });

    expect(result).toEqual(
      expect.objectContaining({
        acknowledged: true,
        replayed: false,
        cameraId: 'agent-1-cam-1',
        siteId: 'site-1',
        direction: 'inbound',
      }),
    );
    expect(lnprEventModel.insertMany).toHaveBeenCalledTimes(1);
    expect(lprVisitSessionModel.create).toHaveBeenCalledTimes(1);
    expect(realtimeWs.broadcast).toHaveBeenCalled();
    expect(lprClient.send).toHaveBeenCalledWith(
      { cmd: 'lpr.recognitions.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceEventId: 'vendor-lpr-evt-2',
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('keeps canonical HTTP LPR ingestion authoritative when mirror credentials are absent', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            agentId: 'agent-1',
            siteId: 'site-1',
            lprFlowRole: 'entry',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'agent-1' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'zone-1' }])),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([{ _id: 'lnpr-event-1' }]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const lprClient = {
      send: jest.fn().mockImplementation(() => {
        throw new Error('native mirror should be skipped without credentials');
      }),
    };

    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    (service as any).lprClient = lprClient;

    const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
    delete process.env.INTERNAL_SERVICE_TOKEN;
    try {
      await (service as any).refreshRegistry();
      const result = await service.ingestLprRecognition('tenant-a', {
        timestamp: 1_770_000_000_000,
        camera: { id: 'cam-1' },
        agent: { id: 'agent-1' },
        zone: { id: 'zone-1' },
        sourceEventId: 'vendor-lpr-evt-3',
        plate: { text: 'DL10CV8824', confidence: 0.91 },
      });

      expect(result).toEqual(
        expect.objectContaining({
          acknowledged: true,
          replayed: false,
          cameraId: 'agent-1-cam-1',
          siteId: 'site-1',
          direction: 'inbound',
        }),
      );
      expect(lnprEventModel.insertMany).toHaveBeenCalledTimes(1);
      expect(lprVisitSessionModel.create).toHaveBeenCalledTimes(1);
      expect(realtimeWs.broadcast).toHaveBeenCalled();
      expect(lprClient.send).not.toHaveBeenCalled();
    } finally {
      if (previousToken === undefined) {
        delete process.env.INTERNAL_SERVICE_TOKEN;
      } else {
        process.env.INTERNAL_SERVICE_TOKEN = previousToken;
      }
    }
  });

  it('drops HTTP topology records without tenantId instead of assigning them to the request tenant', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const topologyClient = {
      send: jest.fn().mockImplementation((pattern: { cmd?: string }) => {
        if (pattern.cmd === 'agents.list') {
          return of({ data: [{ id: 'agent-1' }] });
        }
        if (pattern.cmd === 'cameras.registry') {
          return of({
            items: [
              {
                id: 'agent-1-cam-1',
                cameraId: 'cam-1',
                siteId: 'site-1',
                name: 'Entry Cam',
                lprFlowRole: 'entry',
              },
            ],
          });
        }
        if (pattern.cmd === 'zones.list') {
          return of({ data: [{ id: 'zone-1' }] });
        }
        return of({ data: [] });
      }),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(null),
        }),
      }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };

    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    (service as any).topologyClient = topologyClient;

    const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    try {
      await (service as any).refreshRegistry();
      await expect(
        service.ingestLprRecognition('tenant-a', {
          timestamp: 1_770_000_000_000,
          camera: { id: 'cam-1' },
          agent: { id: 'agent-1' },
          zone: { id: 'zone-1' },
          plate: { text: 'DL10CV8821', confidence: 0.92 },
          snapshot: { publicUrl: 'https://example.test/entry.jpg' },
        }),
      ).rejects.toThrow('unknown agent identity');

      expect(lnprEventModel.insertMany).not.toHaveBeenCalled();
    } finally {
      if (originalInternalToken === undefined) {
        delete process.env.INTERNAL_SERVICE_TOKEN;
      } else {
        process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
      }
    }
  });

  it('ingests canonical LPR recognitions and derives direction from camera flow role', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            cameraId: 'cam-1',
            siteId: 'site-1',
            name: 'Entry Cam',
            lprFlowRole: 'entry',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'agent-1' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce({
          sort: jest.fn().mockReturnValue({
            lean: jest.fn().mockResolvedValue(null),
          }),
        })
        .mockReturnValueOnce({
          sort: jest.fn().mockReturnValue({
            lean: jest.fn().mockResolvedValue(null),
          }),
        }),
      create: jest.fn().mockResolvedValue({ _id: 'session-1' }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const lprClient = {
      send: jest.fn().mockReturnValue(of({ accepted: true })),
    };

    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    (service as any).lprClient = lprClient;

    await withTestInternalToken(async () => {
      await (service as any).refreshRegistry();
      await service.ingestLprRecognition('tenant-a', {
        timestamp: 1_770_000_000_000,
        camera: { id: 'cam-1' },
        agent: { id: 'agent-1' },
        plate: { text: 'DL10CV8821', confidence: 0.92 },
        snapshot: { publicUrl: 'https://example.test/entry.jpg' },
      });
    });

    expect(lnprEventModel.insertMany).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          tenantId: 'tenant-a',
          siteId: 'site-1',
          cameraId: 'agent-1-cam-1',
          direction: 'inbound',
          snapshotUrl: 'https://example.test/entry.jpg',
        }),
      ],
      expect.objectContaining({ ordered: false }),
    );
    expect(lprClient.send).toHaveBeenCalledWith(
      { cmd: 'lpr.recognitions.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraId: 'agent-1-cam-1',
        registryId: 'agent-1-cam-1',
        agentId: 'agent-1',
        siteId: 'site-1',
        plateText: 'DL10CV8821',
        sourceEventId: expect.stringMatching(/^http-lpr:[a-f0-9]{64}$/),
        internalToken: 'test-internal-token',
      }),
    );
    expect(lnprEventModel.insertMany.mock.calls[0][0][0].bbox).toBeUndefined();
    expect(lprVisitSessionModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        siteId: 'site-1',
        cameraId: 'agent-1-cam-1',
        status: 'inside',
        direction: 'inbound',
        entrySnapshot: expect.objectContaining({ imageUrl: 'https://example.test/entry.jpg' }),
      }),
    );
    expect(realtimeWs.broadcast).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'lnpr_update',
        tenantId: 'tenant-a',
        cameraId: 'agent-1-cam-1',
        detections: [expect.objectContaining({ direction: 'inbound' })],
      }),
      'tenant-a',
    );
  });

  it('keeps exit-camera recognitions outbound even without an open visit', async () => {
    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanResult([
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-2',
            cameraId: 'cam-2',
            siteId: 'site-1',
            name: 'Exit Cam',
            lprFlowRole: 'exit',
          },
        ]),
      ),
    };
    const agentModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([{ tenantId: 'tenant-a', id: 'agent-1' }])),
    };
    const zoneModel = {
      find: jest.fn().mockReturnValue(mockLeanResult([])),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
    };
    const lprVisitSessionModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce({
          sort: jest.fn().mockReturnValue({
            lean: jest.fn().mockResolvedValue(null),
          }),
        })
        .mockReturnValueOnce({
          sort: jest.fn().mockReturnValue({
            lean: jest.fn().mockResolvedValue(null),
          }),
        }),
      create: jest.fn().mockResolvedValue({ _id: 'session-exit-1' }),
      updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const lprClient = mockNativeLprClient();

    const service = new AnalyticsService(
      {} as never,
      {} as never,
      cameraModel as never,
      agentModel as never,
      zoneModel as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
    );
    (service as any).lprClient = lprClient;

    await withTestInternalToken(async () => {
      await (service as any).refreshRegistry();
      await service.ingestLprRecognition('tenant-a', {
        timestamp: 1_770_000_240_000,
        camera: { id: 'cam-2' },
        agent: { id: 'agent-1' },
        plate: { text: 'DL10CV8821', confidence: 0.91 },
        snapshot: { publicUrl: 'https://example.test/exit.jpg' },
      });
    });

    expect(lnprEventModel.insertMany).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          tenantId: 'tenant-a',
          siteId: 'site-1',
          cameraId: 'agent-1-cam-2',
          direction: 'outbound',
        }),
      ],
      expect.objectContaining({ ordered: false }),
    );
    expect(lprVisitSessionModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        siteId: 'site-1',
        cameraId: 'agent-1-cam-2',
        status: 'exited',
        direction: 'outbound',
        firstDetectionAt: 1_770_000_240_000,
        latestDetectionAt: 1_770_000_240_000,
        detectionCount: 1,
        pairingReason: 'camera_flow_exit_orphan',
        exitSnapshot: expect.objectContaining({ imageUrl: 'https://example.test/exit.jpg' }),
      }),
    );
    expect(lprVisitSessionModel.updateOne).not.toHaveBeenCalled();
  });

  it('publishes LPR visit decisions to the durable Operations Ledger transport', async () => {
    const previousEnabled = process.env.LPR_OPERATIONS_LEDGER_ENABLED;
    process.env.LPR_OPERATIONS_LEDGER_ENABLED = 'true';
    const operationsLedger = {
      publishLprVisitDecision: jest.fn().mockResolvedValue({ processed: 1 }),
    };
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { broadcast: jest.fn() } as never,
      operationsLedger as never,
    );

    try {
      await service.notifyLprVisitDecision({
        tenantId: 'tenant-a',
        decision: 'denied_entry',
        notes: 'Guard denied entry at gate',
        actorId: 'operator-1',
        actorDisplayName: 'operator@example.test',
        session: {
          _id: 'session-1',
          siteId: 'site-1',
          cameraId: 'gate-cam-01',
          cameraName: 'Gate Camera 01',
          zoneId: 'gate-zone',
          zoneName: 'Gate Zone',
          plateText: 'MH12AB7777',
          entryAt: 1_770_000_000_000,
          confidence: 0.93,
          entrySnapshot: {
            tag: 'entry',
            ts: 1_770_000_000_000,
            imageUrl: 'https://example.test/entry.jpg',
          },
        },
        actionId: 'decision-1',
        createdAt: 1_770_000_010_000,
      });

      expect(operationsLedger.publishLprVisitDecision).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: 'tenant-a',
          decision: 'denied_entry',
          decisionLabel: 'Denied entry',
          actionId: 'decision-1',
          visitId: 'session-1',
          plateText: 'MH12AB7777',
          cameraId: 'gate-cam-01',
          cameraName: 'Gate Camera 01',
          siteId: 'site-1',
          zoneId: 'gate-zone',
          reason: 'Guard denied entry at gate',
          actorId: 'operator-1',
          actorDisplayName: 'operator@example.test',
          evidenceRefs: expect.objectContaining({
            snapshotObjectId: 'https://example.test/entry.jpg',
          }),
        }),
      );
    } finally {
      if (previousEnabled === undefined) delete process.env.LPR_OPERATIONS_LEDGER_ENABLED;
      else process.env.LPR_OPERATIONS_LEDGER_ENABLED = previousEnabled;
    }
  });

  it('keeps saved LPR decisions independent of the default-off Operations Ledger side effect', async () => {
    const previousEnabled = process.env.LPR_OPERATIONS_LEDGER_ENABLED;
    delete process.env.LPR_OPERATIONS_LEDGER_ENABLED;
    const operationsLedger = {
      publishLprVisitDecision: jest.fn(),
    };
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { broadcast: jest.fn() } as never,
      operationsLedger as never,
    );

    try {
      await expect(
        service.notifyLprVisitDecision({
          tenantId: 'tenant-a',
          decision: 'denied_entry',
          session: { _id: 'session-1', cameraId: 'gate-cam-01', plateText: 'MH12AB7777' },
          actionId: 'decision-1',
        }),
      ).resolves.toEqual({ skipped: 'operations_ledger_disabled' });
      expect(operationsLedger.publishLprVisitDecision).not.toHaveBeenCalled();
    } finally {
      if (previousEnabled === undefined) delete process.env.LPR_OPERATIONS_LEDGER_ENABLED;
      else process.env.LPR_OPERATIONS_LEDGER_ENABLED = previousEnabled;
    }
  });

  it('routes authority flags through alerts.notify with taxonomy notifications', async () => {
    const realtimeWs = {
      broadcast: jest.fn(),
    };
    const service = new AnalyticsService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      realtimeWs as never,
    );
    const send = jest
      .fn()
      .mockReturnValueOnce(
        of([
          {
            key: 'lpr_authority_flagged',
            category: 'suspicious',
            defaultSeverity: 'critical',
            notifications: { email: ['ops@example.com'] },
          },
        ]),
      )
      .mockReturnValueOnce(of({ acknowledged: true }));
    (service as any).alertsClient = { send };
    const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';

    try {
      await service.notifyLprAuthorityFlag({
        tenantId: 'tenant-a',
        session: {
          _id: 'session-1',
          cameraId: 'cam-1',
          cameraName: 'Gate Cam',
          plateText: 'DL10CV8821',
          entryAt: 1_770_000_000_000,
          entrySnapshot: {
            tag: 'entry',
            ts: 1_770_000_000_000,
            imageUrl: 'https://example.test/entry.jpg',
          },
        },
        reason: 'Escalate',
        notes: 'Manual escalation',
        actorId: 'user-1',
        actorDisplayName: 'Ops User',
      });

      expect(send).toHaveBeenNthCalledWith(
        1,
        { cmd: 'alert-types.list' },
        expect.objectContaining({ tenantId: 'tenant-a' }),
      );
      expect(send).toHaveBeenNthCalledWith(
        2,
        { cmd: 'alerts.notify' },
        expect.objectContaining({
          tenantId: 'tenant-a',
          type: 'lpr_authority_flagged',
          deviceId: 'cam-1',
          severity: 'critical',
          notifications: { email: ['ops@example.com'] },
          payload: expect.objectContaining({
            lpr: expect.objectContaining({
              sessionId: 'session-1',
              plateText: 'DL10CV8821',
              reason: 'Escalate',
            }),
          }),
        }),
      );
    } finally {
      if (previousToken === undefined) {
        delete process.env.INTERNAL_SERVICE_TOKEN;
      } else {
        process.env.INTERNAL_SERVICE_TOKEN = previousToken;
      }
    }
  });

  it('honors LPR policy alert type, Hub-owned severity, and alert tags', async () => {
    await withTestInternalToken(async () => {
      const service = new AnalyticsService(
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        { broadcast: jest.fn() } as never,
      );
      const send = jest.fn().mockReturnValue(of({ data: { id: 'alert-1' } }));
      (service as any).alertsClient = { send };

      await (service as any).createDerivedVehicleAlert({
        sessionId: 'session-1',
        tenantId: 'tenant-a',
        cameraId: 'cam-entry',
        cameraName: 'Parking Entry',
        agentId: 'floor-1',
        zoneId: 'zone-parking',
        ts: 1_770_000_000_000,
        plateText: 'KA05MX1234',
        confidence: 0.97,
        direction: 'entry',
        watchlistStatus: 'restricted',
        watchlistLabel: 'Security policy review required',
        vehicleClass: 'car',
        policyMode: 'restrict',
        severity: 'critical',
        alertTypeKey: 'custom_lpr_restricted',
      });

      expect(send).toHaveBeenCalledWith(
        { cmd: 'alerts.create' },
        expect.objectContaining({
          tenantId: 'tenant-a',
          body: expect.objectContaining({
            id: 'lpr:session-1:custom_lpr_restricted',
            type: 'custom_lpr_restricted',
            severity: 'critical',
            payload: expect.objectContaining({
              alertTags: ['Restricted vehicle'],
              lpr: expect.objectContaining({
                plateText: 'KA05MX1234',
                policyMode: 'restrict',
              }),
            }),
          }),
        }),
      );
    });
  });

  async function withTestInternalToken<T>(run: () => Promise<T>): Promise<T> {
    const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    try {
      return await run();
    } finally {
      if (previousToken === undefined) {
        delete process.env.INTERNAL_SERVICE_TOKEN;
      } else {
        process.env.INTERNAL_SERVICE_TOKEN = previousToken;
      }
    }
  }

  function makeAiRuleMeasurementHarness(input?: {
    camera?: Record<string, unknown> | null;
    topologyCamera?: Record<string, unknown> | null;
    activeSession?: Record<string, unknown> | null;
  }) {
    const defaultCamera = {
      id: 'agent-1-cam-01',
      tenantId: 'tenant-a',
      agentId: 'agent-1',
      cameraId: 'cam-01',
      siteId: 'site-1',
      name: 'Entrance Camera',
      zoneId: 'zone-1',
      zoneLabel: 'Main Gate',
      lprFlowRole: 'entry',
    };
    const camera = Object.prototype.hasOwnProperty.call(input ?? {}, 'camera')
      ? input?.camera
      : defaultCamera;
    const topologyCamera = Object.prototype.hasOwnProperty.call(input ?? {}, 'topologyCamera')
      ? input?.topologyCamera
      : defaultCamera;
    const perimeterModel = {
      findOneAndUpdate: jest
        .fn()
        .mockImplementation(
          async (_filter, pipeline) => pipeline[0].$replaceWith.$cond[1].$mergeObjects[1].$literal,
        ),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 0, upsertedCount: 1 }),
    };
    (eventModel as any).findOne = jest.fn().mockImplementation(() => ({
      lean: async () => eventModel.updateOne.mock.calls[0]?.[1]?.$setOnInsert,
    }));
    const alertModel = {
      findOne: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 0, upsertedCount: 1 }),
    };
    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(camera),
      }),
    };
    const lnprEventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 0, upsertedCount: 1 }),
    };
    const lprVisitSessionModel = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue(input?.activeSession ?? null),
        }),
      }),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      create: jest.fn().mockResolvedValue({ _id: { toString: () => 'session-1' } }),
    };
    const lprVehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(null),
      }),
    };
    const alertsSend = jest.fn().mockReturnValue(of({ data: { id: 'alert-1' } }));
    const realtimeWs = { broadcast: jest.fn() };
    const operationsLedger = { evaluateAnalyticsEvents: jest.fn().mockResolvedValue(undefined) };
    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      cameraModel as never,
      {} as never,
      {} as never,
      lnprEventModel as never,
      lprVisitSessionModel as never,
      lprVehiclePolicyModel as never,
      realtimeWs as never,
      operationsLedger as never,
      alertModel as never,
    );
    (service as any).alertsClient = { send: alertsSend };
    const lprSend = jest
      .fn()
      .mockReturnValue(of({ accepted: true, materialized: { materialized: true } }));
    (service as any).lprClient = { send: lprSend };
    const topologySend = jest.fn().mockReturnValue(
      of({
        items: topologyCamera ? [topologyCamera] : [],
      }),
    );
    (service as any).topologyClient = { send: topologySend };
    return {
      service,
      perimeterModel,
      eventModel,
      alertModel,
      cameraModel,
      lnprEventModel,
      lprVisitSessionModel,
      alertsSend,
      realtimeWs,
      operationsLedger,
      topologySend,
      lprSend,
    };
  }

  it('ingests one observation for independent queue and crowd rules with stable replay identities', async () => {
    await withTestInternalToken(async () => {
      const { service, alertsSend, eventModel } = makeAiRuleMeasurementHarness();
      const event = {
        tenantId: 'tenant-a',
        siteId: 'site-1',
        agentId: 'agent-1',
        registryId: 'agent-1-cam-01',
        cameraId: 'cam-01',
        calibrationVersion: 12,
        topologyCursor: 'TS-12',
        geometryId: 'cal_poly_queue_1',
        criteriaRevisionId: 'crit-queue-1',
        criteriaHash: `sha256:${'b'.repeat(64)}`,
        eventId: 'event-shared',
        observationId: 'observation-shared',
        occurredAt: '2026-09-29T00:00:00Z',
        sourceStreamName: 'ai:queue',
        sourceMessageId: 'message-shared',
        kind: 'queue_data',
        intent: 'queue_zone',
        queueDepth: 12,
        occupancy: 20,
        subjectCount: 20,
      };
      // The alert owner deduplicates by tenant and explicit alert ID.
      const stored = new Map<string, Record<string, any>>();
      alertsSend.mockImplementation((_command, message) => {
        const key = `${message.tenantId}:${message.body.id}`;
        if (!stored.has(key)) stored.set(key, message.body);
        return of({ id: stored.get(key)!.id });
      });
      const ingestQueue = () =>
        service.ingestAiRuleMeasurement(
          'tenant-a',
          { ...event, ruleId: 'queue-rule' },
          { queueDepthThreshold: 10 },
        );
      const ingestCrowd = () =>
        service.ingestAiRuleMeasurement(
          'tenant-a',
          { ...event, ruleId: 'crowd-rule' },
          { crowdThreshold: 15 },
        );

      await ingestQueue();
      eventModel.updateOne.mockResolvedValue({ matchedCount: 1, upsertedCount: 0 });
      await ingestCrowd();
      await ingestQueue();
      await ingestCrowd();

      expect(alertsSend).toHaveBeenCalledTimes(4);
      expect([...stored.values()].map((body) => body.id)).toEqual([
        'ai-rule:observation-shared:queue-rule:ai_rule_queue_threshold',
        'ai-rule:observation-shared:crowd-rule:crowd_threshold_exceeded',
      ]);
      expect([...stored.values()].map((body) => body.payload.aiRule.ruleId)).toEqual([
        'queue-rule',
        'crowd-rule',
      ]);
    });
  });

  it('resolves AI-rule measurements against topology registry when analytics camera cache is stale', async () => {
    await withTestInternalToken(async () => {
      const topologyCamera = {
        id: 'agent-1-cam-01',
        tenantId: 'tenant-a',
        agentId: 'agent-1',
        cameraId: 'cam-01',
        site: 'site-1',
        name: 'Entrance Camera',
        zoneId: 'zone-1',
        zoneLabel: 'Main Gate',
        lprFlowRole: 'entry',
      };
      const { service, eventModel, topologySend } = makeAiRuleMeasurementHarness({
        camera: null,
        topologyCamera,
      });

      await service.ingestAiRuleMeasurement(
        'tenant-a',
        {
          tenantId: 'tenant-a',
          siteId: 'site-1',
          agentId: 'agent-1',
          registryId: 'agent-1-cam-01',
          cameraId: 'cam-01',
          calibrationVersion: 12,
          topologyCursor: 'TS-12',
          geometryId: 'cal_poly_queue_1',
          ruleId: 'rule_queue_1',
          criteriaRevisionId: 'crit-queue-1',
          criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          eventId: 'evt-topology-camera-fallback',
          occurredAt: '2026-05-26T10:00:00.000+05:30',
          sourceStreamName: 'ai:queue',
          sourceMessageId: 'msg-topology-camera-fallback',
          kind: 'queue_data',
          intent: 'queue_zone',
          queueDepth: 12,
          occupancy: 18,
          subjectCount: 12,
        },
        {
          intent: 'queue_zone',
          ruleName: 'Lobby queue breach',
          severity: 'high',
          queueDepthThreshold: 10,
          criteriaSummary: 'queueDepth >= 10',
          contributesToAnalytics: true,
          contributesToOccupancy: true,
        } as any,
      );

      expect(topologySend).toHaveBeenCalledWith(
        { cmd: 'cameras.registry' },
        expect.objectContaining({
          tenantId: 'tenant-a',
          internalToken: 'test-internal-token',
        }),
      );
      expect(eventModel.updateOne).toHaveBeenCalledWith(
        {
          tenantId: 'tenant-a',
          perimeterId: 'ai:agent-1-cam-01:cal_poly_queue_1:12:person:queue_zone',
          sourceEventId: 'evt-topology-camera-fallback',
        },
        expect.any(Object),
        { upsert: true },
      );
    });
  });

  it('resolves AI-rule measurements from topology data.items when registry and camera IDs are aliases', async () => {
    await withTestInternalToken(async () => {
      const topologyCamera = {
        id: 'e2e-ai-rule-cam-1',
        tenantId: 'tenant-a',
        agentId: 'e2e-ai-rule-agent-1',
        cameraId: 'e2e-ai-rule-cam-1',
        siteId: 'e2e-ai-rule-site-1',
        name: 'E2E AI Rule Camera',
        zoneId: 'e2e-ai-rule-zone-1',
        zoneLabel: 'E2E Zone',
      };
      const { service, eventModel, topologySend } = makeAiRuleMeasurementHarness({
        camera: null,
        topologyCamera: null,
      });
      topologySend.mockReturnValue(
        of({
          data: {
            items: [topologyCamera],
          },
        }),
      );

      await service.ingestAiRuleMeasurement(
        'tenant-a',
        {
          tenantId: 'tenant-a',
          siteId: 'e2e-ai-rule-site-1',
          agentId: 'e2e-ai-rule-agent-1',
          registryId: 'e2e-ai-rule-cam-1',
          cameraId: 'e2e-ai-rule-cam-1',
          calibrationVersion: 12,
          topologyCursor: 'TS-12',
          geometryId: 'poly_queue_canary',
          ruleId: 'rule_queue_canary',
          criteriaRevisionId: 'crit-queue-1',
          criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          eventId: 'evt-topology-data-items-alias',
          occurredAt: '2026-05-26T10:00:00.000+05:30',
          sourceStreamName: 'ai:queue',
          sourceMessageId: 'msg-topology-data-items-alias',
          kind: 'queue_data',
          intent: 'queue_zone',
          queueDepth: 12,
          occupancy: 18,
          subjectCount: 12,
        },
        {
          intent: 'queue_zone',
          severity: 'high',
          queueDepthThreshold: 10,
          contributesToAnalytics: true,
          contributesToOccupancy: true,
        } as any,
      );

      expect(topologySend).toHaveBeenCalledWith(
        { cmd: 'cameras.registry' },
        expect.objectContaining({ tenantId: 'tenant-a' }),
      );
      expect(eventModel.updateOne).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceEventId: 'evt-topology-data-items-alias',
          tenantId: 'tenant-a',
        }),
        expect.any(Object),
        expect.objectContaining({ upsert: true }),
      );
    });
  });

  it('rejects AI-rule topology camera fallback when returned camera has no tenantId', async () => {
    await withTestInternalToken(async () => {
      const topologyCamera = {
        id: 'agent-1-cam-01',
        agentId: 'agent-1',
        cameraId: 'cam-01',
        site: 'site-1',
        name: 'Entrance Camera',
        zoneId: 'zone-1',
        zoneLabel: 'Main Gate',
        lprFlowRole: 'entry',
      };
      const { service, eventModel } = makeAiRuleMeasurementHarness({
        camera: null,
        topologyCamera,
      });

      await expect(
        service.ingestAiRuleMeasurement(
          'tenant-a',
          {
            tenantId: 'tenant-a',
            siteId: 'site-1',
            agentId: 'agent-1',
            registryId: 'agent-1-cam-01',
            cameraId: 'cam-01',
            calibrationVersion: 12,
            topologyCursor: 'TS-12',
            geometryId: 'cal_poly_queue_1',
            ruleId: 'rule_queue_1',
            criteriaRevisionId: 'crit-queue-1',
            criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
            eventId: 'evt-topology-camera-fallback-missing-tenant',
            occurredAt: '2026-05-26T10:00:00.000+05:30',
            sourceStreamName: 'ai:queue',
            sourceMessageId: 'msg-topology-camera-fallback-missing-tenant',
            kind: 'queue_data',
            intent: 'queue_zone',
            queueDepth: 12,
            occupancy: 18,
            subjectCount: 12,
          },
          {
            intent: 'queue_zone',
            severity: 'high',
            queueDepthThreshold: 10,
            contributesToAnalytics: true,
            contributesToOccupancy: true,
          } as any,
        ),
      ).rejects.toThrow('AI rule measurement camera is not registered');
      expect(eventModel.updateOne).not.toHaveBeenCalled();
    });
  });

  it('ingests topology-validated queue measurements into analytics, alerts, and Operations Ledger', async () => {
    const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const perimeterModel = {
      findOneAndUpdate: jest
        .fn()
        .mockImplementation(
          async (_filter, pipeline) => pipeline[0].$replaceWith.$cond[1].$mergeObjects[1].$literal,
        ),
    };
    const eventModel = {
      insertMany: jest.fn().mockResolvedValue([]),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 0, upsertedCount: 1 }),
    };
    const alertModel = {
      findOne: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 0, upsertedCount: 1 }),
    };
    const cameraModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          id: 'agent-1-cam-01',
          tenantId: 'tenant-a',
          agentId: 'agent-1',
          cameraId: 'cam-01',
          siteId: 'site-1',
          name: 'Entrance Camera',
          zoneId: 'zone-1',
          zoneLabel: 'Main Gate',
        }),
      }),
    };
    const alertsSend = jest
      .fn()
      .mockReturnValue(of({ id: 'alert-1', incidentId: 'incident-from-alerts-owner' }));
    const realtimeWs = { broadcast: jest.fn() };
    const operationsLedger = { evaluateAnalyticsEvents: jest.fn().mockResolvedValue(undefined) };
    const service = new AnalyticsService(
      perimeterModel as never,
      eventModel as never,
      cameraModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      realtimeWs as never,
      operationsLedger as never,
      alertModel as never,
    );
    (service as any).alertsClient = { send: alertsSend };

    try {
      await service.ingestAiRuleMeasurement(
        'tenant-a',
        {
          tenantId: 'tenant-a',
          siteId: 'site-1',
          agentId: 'agent-1',
          registryId: 'agent-1-cam-01',
          cameraId: 'cam-01',
          calibrationVersion: 12,
          topologyCursor: 'TS-12',
          geometryId: 'cal_poly_queue_1',
          ruleId: 'rule_queue_1',
          criteriaRevisionId: 'crit-queue-1',
          criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          eventId: 'evt-queue-1',
          occurredAt: '2026-05-26T10:00:00.000+05:30',
          sourceStreamName: 'ai:queue',
          sourceMessageId: 'msg-1',
          kind: 'queue_data',
          intent: 'queue_zone',
          queueDepth: 12,
          occupancy: 18,
          subjectCount: 12,
        },
        {
          intent: 'queue_zone',
          ruleName: 'Lobby queue breach',
          severity: 'high',
          queueDepthThreshold: 10,
          criteriaSummary: 'queueDepth >= 10',
          contributesToAnalytics: true,
          contributesToOccupancy: true,
        } as any,
      );

      expect(
        perimeterModel.findOneAndUpdate.mock.calls[0][1][0].$replaceWith.$cond[1].$mergeObjects[1]
          .$literal,
      ).toMatchObject({
        latestCount: 18,
        aiRuleIntent: 'queue_zone',
        aiRuleId: 'rule_queue_1',
        aiRuleName: 'Lobby queue breach',
        aiRuleGeometryId: 'cal_poly_queue_1',
        polygonId: 'cal_poly_queue_1',
        criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        criteriaSummary: 'queueDepth >= 10',
        queueDepth: 12,
        occupancy: 18,
        subjectCount: 12,
        eventId: 'evt-queue-1',
      });
      expect(eventModel.updateOne).toHaveBeenCalledWith(
        {
          tenantId: 'tenant-a',
          perimeterId: 'ai:agent-1-cam-01:cal_poly_queue_1:12:person:queue_zone',
          sourceEventId: 'evt-queue-1',
        },
        expect.objectContaining({
          $setOnInsert: expect.objectContaining({
            tenantId: 'tenant-a',
            perimeterId: 'ai:agent-1-cam-01:cal_poly_queue_1:12:person:queue_zone',
            count: 18,
            aiRuleIntent: 'queue_zone',
            aiRuleId: 'rule_queue_1',
            aiRuleName: 'Lobby queue breach',
            aiRuleGeometryId: 'cal_poly_queue_1',
            polygonId: 'cal_poly_queue_1',
            criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
            criteriaSummary: 'queueDepth >= 10',
            queueDepth: 12,
            occupancy: 18,
            subjectCount: 12,
            sourceEventId: 'evt-queue-1',
          }),
        }),
        { upsert: true },
      );
      expect(operationsLedger.evaluateAnalyticsEvents).toHaveBeenCalledWith([
        expect.objectContaining({
          tenantId: 'tenant-a',
          polygonId: 'cal_poly_queue_1',
          count: 18,
          eventId: 'evt-queue-1',
        }),
      ]);
      expect(alertsSend).toHaveBeenCalledWith(
        { cmd: 'alerts.create' },
        expect.objectContaining({
          tenantId: 'tenant-a',
          body: expect.objectContaining({
            id: 'ai-rule:evt-queue-1:rule_queue_1:ai_rule_queue_threshold',
            type: 'ai_rule_queue_threshold',
            category: 'operational',
            severity: 'high',
            payload: {
              aiRule: expect.objectContaining({
                eventId: 'evt-queue-1',
                intent: 'queue_zone',
                ruleId: 'rule_queue_1',
                ruleName: 'Lobby queue breach',
                geometryId: 'cal_poly_queue_1',
                calibrationVersion: 12,
                criteriaHash:
                  'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
                criteriaSummary: 'queueDepth >= 10',
                metrics: {
                  queueDepth: 12,
                  occupancy: 18,
                  subjectCount: 12,
                },
                thresholds: {
                  queueDepthThreshold: 10,
                },
              }),
            },
          }),
        }),
      );
      expect(alertModel.updateOne).toHaveBeenCalledWith(
        { tenantId: 'tenant-a', id: 'ai-rule:evt-queue-1:rule_queue_1:ai_rule_queue_threshold' },
        {
          $setOnInsert: expect.objectContaining({
            tenantId: 'tenant-a',
            id: 'ai-rule:evt-queue-1:rule_queue_1:ai_rule_queue_threshold',
            cameraId: 'agent-1-cam-01',
            cameraName: 'Entrance Camera',
            type: 'ai_rule_queue_threshold',
            category: 'operational',
            severity: 'high',
            incidentId: 'incident-from-alerts-owner',
            status: 'new',
            payload: {
              aiRule: expect.objectContaining({
                eventId: 'evt-queue-1',
                intent: 'queue_zone',
                ruleId: 'rule_queue_1',
                geometryId: 'cal_poly_queue_1',
              }),
            },
          }),
        },
        { upsert: true },
      );
      expect(realtimeWs.broadcast).toHaveBeenCalledWith(
        {
          kind: 'analytics_update',
          items: [
            expect.objectContaining({
              id: 'ai:agent-1-cam-01:cal_poly_queue_1:12:person:queue_zone',
              count: 18,
              tenantId: 'tenant-a',
            }),
          ],
        },
        'tenant-a',
      );
    } finally {
      if (previousToken === undefined) {
        delete process.env.INTERNAL_SERVICE_TOKEN;
      } else {
        process.env.INTERNAL_SERVICE_TOKEN = previousToken;
      }
    }
  });

  it('turns dwell measurements into dwell threshold alerts and analytics history', async () => {
    await withTestInternalToken(async () => {
      const { service, eventModel, alertsSend } = makeAiRuleMeasurementHarness();

      await service.ingestAiRuleMeasurement(
        'tenant-a',
        {
          tenantId: 'tenant-a',
          siteId: 'site-1',
          agentId: 'agent-1',
          registryId: 'agent-1-cam-01',
          cameraId: 'cam-01',
          calibrationVersion: 12,
          topologyCursor: 'TS-12',
          geometryId: 'cal_poly_dwell_1',
          ruleId: 'rule_dwell_1',
          criteriaRevisionId: 'crit-dwell-1',
          criteriaHash: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
          eventId: 'evt-dwell-1',
          occurredAt: '2026-05-26T10:00:00.000+05:30',
          sourceStreamName: 'ai:dwell',
          sourceMessageId: 'msg-dwell-1',
          kind: 'dwell_data',
          intent: 'dwell_zone',
          dwellSeconds: 75,
          subjectCount: 3,
        },
        {
          intent: 'dwell_zone',
          severity: 'medium',
          dwellThresholdSeconds: 60,
          contributesToAnalytics: true,
        } as any,
      );

      expect(eventModel.updateOne).toHaveBeenCalledWith(
        {
          tenantId: 'tenant-a',
          perimeterId: 'ai:agent-1-cam-01:cal_poly_dwell_1:12:person:dwell_zone',
          sourceEventId: 'evt-dwell-1',
        },
        expect.objectContaining({
          $setOnInsert: expect.objectContaining({
            perimeterId: 'ai:agent-1-cam-01:cal_poly_dwell_1:12:person:dwell_zone',
            count: 3,
            polygonId: 'cal_poly_dwell_1',
            sourceEventId: 'evt-dwell-1',
          }),
        }),
        { upsert: true },
      );
      expect(alertsSend).toHaveBeenCalledWith(
        { cmd: 'alerts.create' },
        expect.objectContaining({
          body: expect.objectContaining({
            id: 'ai-rule:evt-dwell-1:rule_dwell_1:ai_rule_dwell_threshold',
            type: 'ai_rule_dwell_threshold',
            payload: {
              aiRule: expect.objectContaining({
                eventId: 'evt-dwell-1',
                intent: 'dwell_zone',
                ruleId: 'rule_dwell_1',
                metrics: {
                  dwellSeconds: 75,
                  subjectCount: 3,
                },
                thresholds: {
                  dwellThresholdSeconds: 60,
                },
              }),
            },
          }),
        }),
      );
    });
  });

  it('turns count-zone measurements into analytics without creating an incident alert', async () => {
    await withTestInternalToken(async () => {
      const { service, eventModel, alertsSend, operationsLedger } = makeAiRuleMeasurementHarness();

      const result = await service.ingestAiRuleMeasurement(
        'tenant-a',
        {
          tenantId: 'tenant-a',
          siteId: 'site-1',
          agentId: 'agent-1',
          registryId: 'agent-1-cam-01',
          cameraId: 'cam-01',
          calibrationVersion: 12,
          topologyCursor: 'TS-12',
          geometryId: 'cal_poly_count_1',
          ruleId: 'rule_count_1',
          criteriaRevisionId: 'crit-count-1',
          criteriaHash: 'sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
          eventId: 'evt-count-1',
          occurredAt: '2026-05-26T10:00:00.000+05:30',
          sourceStreamName: 'ai:count',
          sourceMessageId: 'msg-count-1',
          kind: 'count_data',
          intent: 'count_zone',
          occupancy: 7,
          subjectCount: 7,
        },
        {
          intent: 'count_zone',
          severity: 'low',
          contributesToAnalytics: true,
        } as any,
      );

      expect(result).toEqual({
        data: {
          persisted: true,
          eventId: 'evt-count-1',
          downstream: ['analytics'],
        },
      });
      expect(eventModel.updateOne).toHaveBeenCalledWith(
        {
          tenantId: 'tenant-a',
          perimeterId: 'ai:agent-1-cam-01:cal_poly_count_1:12:person:count_zone',
          sourceEventId: 'evt-count-1',
        },
        expect.objectContaining({
          $setOnInsert: expect.objectContaining({
            perimeterId: 'ai:agent-1-cam-01:cal_poly_count_1:12:person:count_zone',
            count: 7,
            aiRuleIntent: 'count_zone',
            aiRuleId: 'rule_count_1',
            aiRuleGeometryId: 'cal_poly_count_1',
            occupancy: 7,
            subjectCount: 7,
          }),
        }),
        { upsert: true },
      );
      expect(operationsLedger.evaluateAnalyticsEvents).toHaveBeenCalledWith([
        expect.objectContaining({
          tenantId: 'tenant-a',
          polygonId: 'cal_poly_count_1',
          count: 7,
          eventId: 'evt-count-1',
        }),
      ]);
      expect(alertsSend).not.toHaveBeenCalled();
    });
  });

  it('honors restricted-zone dwell time before creating a restricted presence alert', async () => {
    await withTestInternalToken(async () => {
      const { service, alertsSend } = makeAiRuleMeasurementHarness();
      const baseMeasurement = {
        tenantId: 'tenant-a',
        siteId: 'site-1',
        agentId: 'agent-1',
        registryId: 'agent-1-cam-01',
        cameraId: 'cam-01',
        calibrationVersion: 12,
        topologyCursor: 'TS-12',
        geometryId: 'cal_poly_restricted_1',
        ruleId: 'rule_restricted_1',
        criteriaRevisionId: 'crit-restricted-1',
        criteriaHash: 'sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
        occurredAt: '2026-05-26T10:00:00.000+05:30',
        sourceStreamName: 'ai:restricted',
        kind: 'restricted_presence_data',
        intent: 'restricted_zone',
        occupancy: 2,
        subjectCount: 2,
      };
      const criteria = {
        intent: 'restricted_zone',
        severity: 'critical',
        presenceThreshold: 1,
        dwellThresholdSeconds: 30,
        contributesToAnalytics: true,
      } as any;

      await service.ingestAiRuleMeasurement(
        'tenant-a',
        {
          ...baseMeasurement,
          eventId: 'evt-restricted-early',
          sourceMessageId: 'msg-restricted-1',
          dwellSeconds: 15,
        },
        criteria,
      );
      expect(alertsSend).not.toHaveBeenCalled();

      await service.ingestAiRuleMeasurement(
        'tenant-a',
        {
          ...baseMeasurement,
          eventId: 'evt-restricted-late',
          sourceMessageId: 'msg-restricted-2',
          dwellSeconds: 45,
        },
        criteria,
      );
      expect(alertsSend).toHaveBeenCalledWith(
        { cmd: 'alerts.create' },
        expect.objectContaining({
          body: expect.objectContaining({
            id: 'ai-rule:evt-restricted-late:rule_restricted_1:ai_rule_restricted_presence',
            type: 'ai_rule_restricted_presence',
            severity: 'critical',
            payload: {
              aiRule: expect.objectContaining({
                eventId: 'evt-restricted-late',
                intent: 'restricted_zone',
                ruleId: 'rule_restricted_1',
                metrics: {
                  occupancy: 2,
                  subjectCount: 2,
                  dwellSeconds: 45,
                },
                thresholds: {
                  presenceThreshold: 1,
                  dwellThresholdSeconds: 30,
                },
              }),
            },
          }),
        }),
      );
    });
  });

  it('rejects restricted-zone dwell rules when AI omits measurable dwell timing', async () => {
    await withTestInternalToken(async () => {
      const { service, perimeterModel, eventModel, alertsSend, operationsLedger } =
        makeAiRuleMeasurementHarness();

      await expect(
        service.ingestAiRuleMeasurement(
          'tenant-a',
          {
            tenantId: 'tenant-a',
            siteId: 'site-1',
            agentId: 'agent-1',
            registryId: 'agent-1-cam-01',
            cameraId: 'cam-01',
            calibrationVersion: 12,
            topologyCursor: 'TS-12',
            geometryId: 'cal_poly_restricted_1',
            ruleId: 'rule_restricted_1',
            criteriaRevisionId: 'crit-restricted-1',
            criteriaHash: 'sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
            eventId: 'evt-restricted-no-dwell',
            occurredAt: '2026-05-26T10:00:00.000+05:30',
            sourceStreamName: 'ai:restricted',
            sourceMessageId: 'msg-restricted-no-dwell',
            kind: 'restricted_presence_data',
            intent: 'restricted_zone',
            occupancy: 2,
            subjectCount: 2,
          },
          {
            intent: 'restricted_zone',
            severity: 'critical',
            presenceThreshold: 1,
            dwellThresholdSeconds: 30,
            contributesToAnalytics: true,
          } as any,
        ),
      ).rejects.toThrow('dwell not measurable');

      expect(perimeterModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(eventModel.updateOne).not.toHaveBeenCalled();
      expect(alertsSend).not.toHaveBeenCalled();
      expect(operationsLedger.evaluateAnalyticsEvents).not.toHaveBeenCalled();
    });
  });

  it('routes LPR gate measurements into LNPR events, visit sessions, and live updates', async () => {
    const { service, lnprEventModel, lprVisitSessionModel, realtimeWs } =
      makeAiRuleMeasurementHarness();

    await service.ingestAiRuleMeasurement('tenant-a', {
      tenantId: 'tenant-a',
      siteId: 'site-1',
      agentId: 'agent-1',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      calibrationVersion: 12,
      topologyCursor: 'TS-12',
      geometryId: 'cal_line_lpr_gate_1',
      ruleId: 'rule_lpr_gate_1',
      criteriaRevisionId: 'crit-lpr-1',
      criteriaHash: 'sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      eventId: 'evt-lpr-1',
      occurredAt: '2026-05-26T10:00:00.000+05:30',
      sourceStreamName: 'ai:lpr',
      sourceMessageId: 'msg-lpr-1',
      kind: 'lpr_gate_data',
      intent: 'lpr_gate',
      plateText: 'DL10CV8821',
      confidence: 0.97,
      direction: 'inbound',
      bbox: {
        topLeft: { x: 0.1, y: 0.2 },
        bottomRight: { x: 0.4, y: 0.5 },
      },
    });

    expect(lnprEventModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', sourceEventId: 'evt-lpr-1' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-a',
          siteId: 'site-1',
          cameraId: 'agent-1-cam-01',
          registryId: 'agent-1-cam-01',
          plateText: 'DL10CV8821',
          lineId: 'cal_line_lpr_gate_1',
          sourceEventId: 'evt-lpr-1',
          bbox: [0.1, 0.2, 0.30000000000000004, 0.3],
        }),
      }),
      { upsert: true },
    );
    expect(lprVisitSessionModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        siteId: 'site-1',
        cameraId: 'agent-1-cam-01',
        plateText: 'DL10CV8821',
        status: 'inside',
        direction: 'inbound',
        pairingReason: 'camera_flow_entry_create',
        aiRuleId: 'rule_lpr_gate_1',
        aiRuleGeometryId: 'cal_line_lpr_gate_1',
        aiRuleLineId: 'cal_line_lpr_gate_1',
        criteriaHash: 'sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
        criteriaRevisionId: 'crit-lpr-1',
        sourceEventId: 'evt-lpr-1',
        calibrationVersion: 12,
        topologyCursor: 'TS-12',
      }),
    );
    expect(realtimeWs.broadcast).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'lnpr_update',
        tenantId: 'tenant-a',
        cameraId: 'agent-1-cam-01',
        detections: [
          expect.objectContaining({
            plateText: 'DL10CV8821',
            confidence: 0.97,
          }),
        ],
      }),
      'tenant-a',
    );
  });

  it('materializes AI-rule LPR gate events in native LPR authority without an analytics visit write', async () => {
    await withTestInternalToken(async () => {
      const previousAuthority = process.env.LPR_SERVICE_AUTHORITY_ENABLED;
      process.env.LPR_SERVICE_AUTHORITY_ENABLED = 'true';
      const { service, lprSend, lprVisitSessionModel } = makeAiRuleMeasurementHarness();
      try {
        const result = await service.ingestAiRuleMeasurement('tenant-a', {
          tenantId: 'tenant-a',
          siteId: 'site-1',
          agentId: 'agent-1',
          registryId: 'agent-1-cam-01',
          cameraId: 'cam-01',
          calibrationVersion: 12,
          topologyCursor: 'TS-12',
          geometryId: 'cal_line_lpr_gate_1',
          ruleId: 'rule_lpr_gate_1',
          criteriaRevisionId: 'crit-lpr-1',
          criteriaHash: 'sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
          eventId: 'evt-lpr-native-1',
          occurredAt: '2026-05-26T10:00:00.000+05:30',
          sourceStreamName: 'ai:lpr',
          sourceMessageId: 'msg-lpr-native-1',
          kind: 'lpr_gate_data',
          intent: 'lpr_gate',
          plateText: 'DL10CV8821',
          confidence: 0.97,
          direction: 'inbound',
        });

        expect(lprSend).toHaveBeenCalledWith(
          { cmd: 'lpr.recognitions.ingest' },
          expect.objectContaining({
            tenantId: 'tenant-a',
            sourceEventId: 'evt-lpr-native-1',
            cameraId: 'agent-1-cam-01',
            registryId: 'agent-1-cam-01',
            agentId: 'agent-1',
            ruleId: 'rule_lpr_gate_1',
            geometryId: 'cal_line_lpr_gate_1',
            calibrationVersion: 12,
            topologyCursor: 'TS-12',
            internalToken: 'test-internal-token',
          }),
        );
        expect(lprVisitSessionModel.create).not.toHaveBeenCalled();
        expect(result).toEqual({
          data: {
            persisted: true,
            eventId: 'evt-lpr-native-1',
            downstream: ['native-lpr'],
          },
        });
      } finally {
        if (previousAuthority === undefined) delete process.env.LPR_SERVICE_AUTHORITY_ENABLED;
        else process.env.LPR_SERVICE_AUTHORITY_ENABLED = previousAuthority;
      }
    });
  });

  it('fails closed when native LPR authority does not materialize an AI-rule recognition', async () => {
    await withTestInternalToken(async () => {
      const previousAuthority = process.env.LPR_SERVICE_AUTHORITY_ENABLED;
      process.env.LPR_SERVICE_AUTHORITY_ENABLED = 'true';
      const { service, lprSend, lnprEventModel, lprVisitSessionModel } =
        makeAiRuleMeasurementHarness();
      lprSend.mockReturnValueOnce(
        of({ accepted: true, materialized: { materialized: false, reason: 'invalid' } }),
      );
      try {
        await expect(
          service.ingestAiRuleMeasurement('tenant-a', {
            tenantId: 'tenant-a',
            siteId: 'site-1',
            agentId: 'agent-1',
            registryId: 'agent-1-cam-01',
            cameraId: 'cam-01',
            calibrationVersion: 12,
            topologyCursor: 'TS-12',
            geometryId: 'cal_line_lpr_gate_1',
            ruleId: 'rule_lpr_gate_1',
            criteriaRevisionId: 'crit-lpr-1',
            criteriaHash: 'sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
            eventId: 'evt-lpr-native-rejected',
            occurredAt: '2026-05-26T10:00:00.000+05:30',
            sourceStreamName: 'ai:lpr',
            sourceMessageId: 'msg-lpr-native-rejected',
            kind: 'lpr_gate_data',
            intent: 'lpr_gate',
            plateText: 'DL10CV8821',
            confidence: 0.97,
            direction: 'inbound',
          }),
        ).rejects.toThrow('did not durably materialize');
        expect(lnprEventModel.updateOne).not.toHaveBeenCalled();
        expect(lprVisitSessionModel.create).not.toHaveBeenCalled();
      } finally {
        if (previousAuthority === undefined) delete process.env.LPR_SERVICE_AUTHORITY_ENABLED;
        else process.env.LPR_SERVICE_AUTHORITY_ENABLED = previousAuthority;
      }
    });
  });

  it('does not fan out replayed AI polygon measurement events twice', async () => {
    await withTestInternalToken(async () => {
      const { service, eventModel, alertsSend, realtimeWs, operationsLedger } =
        makeAiRuleMeasurementHarness();
      eventModel.updateOne.mockResolvedValueOnce({ matchedCount: 1, upsertedCount: 0 });

      const result = await service.ingestAiRuleMeasurement(
        'tenant-a',
        {
          tenantId: 'tenant-a',
          siteId: 'site-1',
          agentId: 'agent-1',
          registryId: 'agent-1-cam-01',
          cameraId: 'cam-01',
          calibrationVersion: 12,
          topologyCursor: 'TS-12',
          geometryId: 'cal_poly_queue_1',
          ruleId: 'rule_queue_1',
          criteriaRevisionId: 'crit-queue-1',
          criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          eventId: 'evt-queue-1',
          occurredAt: '2026-05-26T10:00:00.000+05:30',
          sourceStreamName: 'ai:queue',
          sourceMessageId: 'msg-1',
          kind: 'queue_data',
          intent: 'queue_zone',
          queueDepth: 12,
          occupancy: 18,
          subjectCount: 12,
        },
        {
          intent: 'queue_zone',
          severity: 'high',
          queueDepthThreshold: 10,
          contributesToAnalytics: true,
          contributesToOccupancy: true,
        } as any,
      );

      expect(result).toEqual({
        data: {
          persisted: false,
          eventId: 'evt-queue-1',
          downstream: ['analytics'],
        },
      });
      expect(alertsSend).toHaveBeenCalledWith(
        { cmd: 'alerts.create' },
        expect.objectContaining({
          body: expect.objectContaining({
            id: 'ai-rule:evt-queue-1:rule_queue_1:ai_rule_queue_threshold',
          }),
        }),
      );
      expect(realtimeWs.broadcast).not.toHaveBeenCalled();
      expect(operationsLedger.evaluateAnalyticsEvents).not.toHaveBeenCalled();
    });
  });

  it('alerts from an independent crowd-only geometry without duplicating Analytics or occupancy observations', async () => {
    await withTestInternalToken(async () => {
      const { service, eventModel, alertsSend, realtimeWs, operationsLedger } =
        makeAiRuleMeasurementHarness();
      alertsSend.mockReturnValue(
        of({ id: 'alert-crowd-2', type: 'crowd_alert', severity: 'high' }),
      );

      const result = await service.ingestAiRuleMeasurement(
        'tenant-a',
        {
          tenantId: 'tenant-a',
          siteId: 'site-1',
          agentId: 'agent-1',
          registryId: 'agent-1-cam-01',
          cameraId: 'cam-01',
          calibrationVersion: 12,
          topologyCursor: 'TS-12',
          geometryId: 'cal_poly_queue_2',
          ruleId: 'rule_queue_2',
          criteriaRevisionId: 'crit-crowd-2',
          criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          observationId: 'reading-shared-1',
          eventId: 'evt-crowd-2',
          occurredAt: '2026-05-26T10:00:00.000+05:30',
          sourceStreamName: 'ai:queue',
          sourceMessageId: 'msg-crowd-2',
          kind: 'queue_data',
          intent: 'queue_zone',
          queueDepth: 12,
          occupancy: 18,
          subjectCount: 12,
        },
        {
          intent: 'queue_zone',
          severity: 'high',
          crowdThreshold: 15,
          alertTypeKey: 'crowd_alert',
          contributesToAnalytics: false,
          contributesToOccupancy: false,
        } as any,
      );

      expect(result.data).toMatchObject({ eventId: 'evt-crowd-2' });
      expect(eventModel.updateOne).not.toHaveBeenCalled();
      expect(alertsSend).toHaveBeenCalledWith(
        { cmd: 'alerts.create' },
        expect.objectContaining({
          body: expect.objectContaining({
            id: 'ai-rule:reading-shared-1:rule_queue_2:crowd_threshold_exceeded',
            alertTypeKey: 'crowd_alert',
          }),
        }),
      );
      expect(realtimeWs.broadcast).not.toHaveBeenCalled();
      expect(operationsLedger.evaluateAnalyticsEvents).not.toHaveBeenCalled();
    });
  });

  it('treats duplicate-key AI polygon upserts as replayed events', async () => {
    await withTestInternalToken(async () => {
      const { service, eventModel, alertsSend, realtimeWs, operationsLedger } =
        makeAiRuleMeasurementHarness();
      eventModel.updateOne.mockRejectedValueOnce({ code: 11000 });

      const result = await service.ingestAiRuleMeasurement(
        'tenant-a',
        {
          tenantId: 'tenant-a',
          siteId: 'site-1',
          agentId: 'agent-1',
          registryId: 'agent-1-cam-01',
          cameraId: 'cam-01',
          calibrationVersion: 12,
          topologyCursor: 'TS-12',
          geometryId: 'cal_poly_queue_1',
          ruleId: 'rule_queue_1',
          criteriaRevisionId: 'crit-queue-1',
          criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          eventId: 'evt-queue-1',
          occurredAt: '2026-05-26T10:00:00.000+05:30',
          sourceStreamName: 'ai:queue',
          sourceMessageId: 'msg-1',
          kind: 'queue_data',
          intent: 'queue_zone',
          queueDepth: 12,
          occupancy: 18,
          subjectCount: 12,
        },
        {
          intent: 'queue_zone',
          severity: 'high',
          queueDepthThreshold: 10,
          contributesToAnalytics: true,
          contributesToOccupancy: true,
        } as any,
      );

      expect(result).toEqual({
        data: {
          persisted: false,
          eventId: 'evt-queue-1',
          downstream: ['analytics'],
        },
      });
      expect(alertsSend).toHaveBeenCalledWith(
        { cmd: 'alerts.create' },
        expect.objectContaining({
          body: expect.objectContaining({
            id: 'ai-rule:evt-queue-1:rule_queue_1:ai_rule_queue_threshold',
          }),
        }),
      );
      expect(realtimeWs.broadcast).not.toHaveBeenCalled();
      expect(operationsLedger.evaluateAnalyticsEvents).not.toHaveBeenCalled();
    });
  });

  it('does not create duplicate LNPR visit sessions for replayed LPR gate events', async () => {
    const { service, lnprEventModel, lprVisitSessionModel, realtimeWs } =
      makeAiRuleMeasurementHarness();
    lnprEventModel.updateOne.mockResolvedValueOnce({ matchedCount: 1, upsertedCount: 0 });

    const result = await service.ingestAiRuleMeasurement('tenant-a', {
      tenantId: 'tenant-a',
      siteId: 'site-1',
      agentId: 'agent-1',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      calibrationVersion: 12,
      topologyCursor: 'TS-12',
      geometryId: 'cal_line_lpr_gate_1',
      ruleId: 'rule_lpr_gate_1',
      criteriaRevisionId: 'crit-lpr-1',
      criteriaHash: 'sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
      eventId: 'evt-lpr-1',
      occurredAt: '2026-05-26T10:00:00.000+05:30',
      sourceStreamName: 'ai:lpr',
      sourceMessageId: 'msg-lpr-1',
      kind: 'lpr_gate_data',
      intent: 'lpr_gate',
      plateText: 'DL10CV8821',
      confidence: 0.97,
      direction: 'inbound',
    });

    expect(result).toEqual({
      data: {
        persisted: false,
        eventId: 'evt-lpr-1',
        downstream: ['lnpr'],
      },
    });
    expect(lprVisitSessionModel.create).not.toHaveBeenCalled();
    expect(realtimeWs.broadcast).not.toHaveBeenCalled();
  });
});

describe('AI threshold outcomes', () => {
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });
  afterEach(() => {
    if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  });
  it('emits queue and crowd independently, preserves taxonomy and repairs retries with stable rule IDs', async () => {
    const service = Object.create(AnalyticsService.prototype) as any;
    const accepted = new Set<string>();
    let failQueue = true;
    service.alertsClient = {
      send: jest.fn((_command, message) => {
        if (failQueue && message.body.payload.aiRule.thresholdType === 'ai_rule_queue_threshold') {
          return throwError(() => new Error('queue delivery unavailable'));
        }
        accepted.add(message.body.id);
        return of({
          id: message.body.id,
          type: 'lobby_attention',
          category: 'suspicious',
          severity: 'high',
        });
      }),
    };
    service.alertModel = {
      findOne: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(null) }),
      updateOne: jest.fn().mockResolvedValue({}),
    };
    const event = {
      tenantId: 'tenant-a',
      registryId: 'camera-a',
      cameraId: 'camera-a',
      eventId: 'event-a',
      observationId: 'reading-a',
      ruleId: 'rule-a',
      intent: 'queue_zone',
      occurredAt: '2026-09-29T00:00:00Z',
      queueDepth: 12,
      occupancy: 20,
      subjectCount: 20,
    };
    const criteria = {
      queueDepthThreshold: 10,
      crowdThreshold: 15,
      alertTypeKey: 'lobby_attention',
    };
    await expect(service.createAiRuleThresholdAlert(event, {}, criteria)).rejects.toThrow(
      'queue delivery unavailable',
    );
    expect(accepted).toEqual(new Set(['ai-rule:reading-a:rule-a:crowd_threshold_exceeded']));
    failQueue = false;
    await service.createAiRuleThresholdAlert(event, {}, criteria);
    await service.createAiRuleThresholdAlert(event, {}, criteria);
    expect(accepted.size).toBe(2);
    await service.createAiRuleThresholdAlert({ ...event, ruleId: 'rule-b' }, {}, criteria);
    expect(accepted.size).toBe(4);
    expect(service.alertsClient.send).toHaveBeenCalledWith(
      { cmd: 'alerts.create' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: expect.objectContaining({ type: 'lobby_attention', alertTypeKey: 'lobby_attention' }),
      }),
    );
    const calls = service.alertsClient.send.mock.calls.length;
    await service.createAiRuleThresholdAlert(
      { ...event, queueDepth: 1, occupancy: 2 },
      {},
      criteria,
    );
    await service.createAiRuleThresholdAlert(event, {}, { ...criteria, enabled: false });
    expect(service.alertsClient.send).toHaveBeenCalledTimes(calls);
  });
  it('preserves a legacy queue alert while creating its missing crowd outcome', async () => {
    const service = Object.create(AnalyticsService.prototype) as any;
    const send = jest
      .fn()
      .mockReturnValue(
        of({ id: 'created', type: 'lobby_attention', category: 'suspicious', severity: 'high' }),
      );
    service.alertsClient = { send };
    service.alertModel = {
      findOne: jest.fn((query) => ({
        lean: jest
          .fn()
          .mockResolvedValue(
            query.id === 'ai-rule:event-a' &&
              query.type === 'ai_rule_queue_threshold' &&
              query['payload.aiRule.ruleId'] === 'rule-a'
              ? { id: 'ai-rule:event-a' }
              : null,
          ),
      })),
      updateOne: jest.fn().mockResolvedValue({}),
    };
    await service.createAiRuleThresholdAlert(
      {
        tenantId: 'tenant-a',
        eventId: 'event-a',
        ruleId: 'rule-a',
        intent: 'queue_zone',
        occurredAt: '2026-09-29T00:00:00Z',
        queueDepth: 12,
        occupancy: 20,
        subjectCount: 20,
      },
      {},
      {
        queueDepthThreshold: 10,
        crowdThreshold: 15,
        alertTypeKey: 'lobby_attention',
        severity: 'critical',
      },
    );
    expect(send).toHaveBeenCalledTimes(1);
    const body = send.mock.calls[0][1].body;
    expect(body.id).toBe('ai-rule:event-a:rule-a:crowd_threshold_exceeded');
    expect(body).not.toHaveProperty('severity');
    expect(service.alertModel.updateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          type: 'lobby_attention',
          category: 'suspicious',
          severity: 'high',
        }),
      }),
      { upsert: true },
    );
  });
});
