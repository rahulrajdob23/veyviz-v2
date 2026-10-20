jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { AnalyticsService } from './analytics.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('AnalyticsService LNPR access', () => {
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
  let analyticsSend: jest.Mock;
  let lprSend: jest.Mock;
  let alertsAuthoritySend: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    analyticsSend = jest.fn().mockReturnValue(of({ ok: true }));
    lprSend = jest.fn().mockReturnValue(of({ ok: true }));
    alertsAuthoritySend = jest.fn().mockReturnValue(of({ ok: true }));
    mockedCreateInternalTcpClient.mockImplementation((config) =>
      config.hostEnvKeys.some((key) => key.startsWith('LPR_'))
        ? ({ send: lprSend } as never)
        : config.hostEnvKeys.includes('ALERTS_SERVICE_HOST')
          ? ({ send: alertsAuthoritySend } as never)
          : ({ send: analyticsSend } as never),
    );
  });

  afterEach(() => {
    if (originalInternalToken === undefined) {
      delete process.env.INTERNAL_SERVICE_TOKEN;
      return;
    }
    process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
  });

  function makeUser() {
    return {
      sub: 'user-1',
      principalIds: ['user-1', 'alias-1'],
      principalType: 'user',
      tenantId: 'tenant-a',
      roles: ['viewer'],
      permissions: ['ws.tickets.execute'],
      raw: {},
    };
  }

  it('reads operator facts with server-resolved camera scope and validates the owner response', async () => {
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const snapshot = {
      responseVersion: 'operator.site-facts.v1',
      tenantId: 'tenant-a',
      siteId: 'site-a',
      siteLabel: 'Test Mall',
      reportingTime: {
        status: 'unavailable',
        ianaTimezone: null,
        businessDayStartsAt: null,
        window: null,
        reason: 'site_time_policy_missing',
      },
      areas: [],
      boundaries: [],
    };
    analyticsSend.mockReturnValueOnce(of(snapshot));
    const service = new AnalyticsService(permissionsResolver as never);

    await expect(
      service.getOperatorFacts(
        'tenant-a',
        'site-a',
        makeUser() as never,
        '10.0.0.8',
      ),
    ).resolves.toEqual(snapshot);

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-1', 'alias-1'],
      'analytics.global_kpis.read',
      '10.0.0.8',
    );
    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.operator_facts.current' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        siteId: 'site-a',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('requires a human tenant actor and resolves correction camera scope on the write permission', async () => {
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new AnalyticsService(permissionsResolver as never);
    const input = {
      siteId: 'site-a',
      boundarySetId: 'place-a',
      correctionId: 'correction-a',
      expectedRevision: 0,
      configurationVersion: 'a'.repeat(64),
      value: 12,
      effectiveAt: '2026-01-01T00:00:00.000Z',
      reason: 'Verified manual count',
      evidence: 'Inspection log 12',
    };
    const { expectedRevision: _revision, ...recordInput } = input;
    const result = {
      ...recordInput,
      tenantId: 'tenant-a',
      actor: 'user-1',
      revision: 1,
      recordedAt: '2026-01-01T00:01:00.000Z',
      previousBalance: null,
    };
    analyticsSend.mockReturnValueOnce(of(result));
    await expect(
      service.correctOccupancy('tenant-a', input, makeUser() as never),
    ).resolves.toEqual(result);
    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-1', 'alias-1'],
      'topology.polygons.write',
      undefined,
    );
    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.operator_facts.correct' },
      expect.objectContaining({
        ...input,
        actor: 'user-1',
        tenantId: 'tenant-a',
        allowedCameraIds: ['cam-1'],
      }),
    );
    for (const user of [
      undefined,
      { ...makeUser(), principalType: 'device' },
      { ...makeUser(), tenantId: 'tenant-b' },
    ]) {
      await expect(
        service.correctOccupancy('tenant-a', input, user as never),
      ).rejects.toThrow('authenticated tenant user');
    }
    for (const patch of [
      { actor: 'forged' },
      { tenantId: 'other' },
      { value: -1 },
      { effectiveAt: '2999-01-01T00:00:00.000Z' },
    ]) {
      await expect(
        service.correctOccupancy(
          'tenant-a',
          { ...input, ...patch },
          makeUser() as never,
        ),
      ).rejects.toThrow('Invalid occupancy correction');
    }
    expect(analyticsSend).toHaveBeenCalledTimes(1);
  });

  it('sends lnpr events requests with camera-scoped permission resolution', async () => {
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new AnalyticsService(permissionsResolver as never) as any;

    await service.getLnprEvents(
      'tenant-a',
      'cam-1',
      '2026-04-13T00:00:00.000Z',
      '2026-04-13T23:59:59.999Z',
      '1',
      '50',
      makeUser() as never,
      '10.0.0.8',
    );

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-1', 'alias-1'],
      'analytics.lnpr.read',
      '10.0.0.8',
    );
    expect(lprSend).not.toHaveBeenCalled();
    expect(service.alertsClient.send).toHaveBeenCalledWith(
      { cmd: 'analytics.lnpr_events' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraId: 'cam-1',
        from: '2026-04-13T00:00:00.000Z',
        to: '2026-04-13T23:59:59.999Z',
        page: '1',
        limit: '50',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('sends lnpr stats requests with camera-scoped permission resolution', async () => {
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue([]),
    };
    const service = new AnalyticsService(permissionsResolver as never) as any;

    await service.getLnprStats(
      'tenant-a',
      'cam-9',
      '2026-04-13T00:00:00.000Z',
      '2026-04-13T23:59:59.999Z',
      makeUser() as never,
      '10.0.0.8',
      'floor-a',
    );

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-1', 'alias-1'],
      'analytics.lnpr.read',
      '10.0.0.8',
    );
    expect(lprSend).not.toHaveBeenCalled();
    expect(service.alertsClient.send).toHaveBeenCalledWith(
      { cmd: 'analytics.lnpr_stats' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraId: 'cam-9',
        agentId: 'floor-a',
        from: '2026-04-13T00:00:00.000Z',
        to: '2026-04-13T23:59:59.999Z',
        allowedCameraIds: [],
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('does not configure native LPR traffic for API Gateway read compatibility', () => {
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn(),
    };

    new AnalyticsService(permissionsResolver as never);

    expect(mockedCreateInternalTcpClient).not.toHaveBeenCalledWith(
      expect.objectContaining({
        hostEnvKeys: expect.arrayContaining(['LPR_SERVICE_HOST']),
      }),
    );
  });

  it('sends LPR visit session reads through analytics compatibility commands', async () => {
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new AnalyticsService(permissionsResolver as never) as any;

    await service.getLprVisitSessions(
      'tenant-a',
      'cam-1',
      'MH12',
      '2026-04-13T00:00:00.000Z',
      '2026-04-13T23:59:59.999Z',
      '1',
      '20',
      makeUser() as never,
      '10.0.0.8',
      'floor-a',
    );
    await service.getLprVisitSession(
      'tenant-a',
      'session-1',
      makeUser() as never,
      '10.0.0.8',
    );
    await service.getLprVisitSummary(
      'tenant-a',
      'cam-1',
      '2026-04-13T00:00:00.000Z',
      '2026-04-13T23:59:59.999Z',
      makeUser() as never,
      '10.0.0.8',
      'floor-a',
    );

    expect(lprSend).not.toHaveBeenCalled();
    expect(service.alertsClient.send).toHaveBeenCalledWith(
      { cmd: 'analytics.lpr_visit_sessions' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraId: 'cam-1',
        agentId: 'floor-a',
        plateText: 'MH12',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
    expect(service.alertsClient.send).toHaveBeenCalledWith(
      { cmd: 'analytics.lpr_visit_session' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'session-1',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
    expect(service.alertsClient.send).toHaveBeenCalledWith(
      { cmd: 'analytics.lpr_visit_summary' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraId: 'cam-1',
        agentId: 'floor-a',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('sends LPR purpose and policy reads through analytics compatibility commands', async () => {
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn(),
    };
    const service = new AnalyticsService(permissionsResolver as never) as any;

    await service.listLprPurposes('tenant-a');
    await service.listLprVehiclePolicies('tenant-a', {
      q: 'MH12',
      mode: 'monitor',
      enabled: 'true',
    });

    expect(lprSend).not.toHaveBeenCalled();
    expect(service.alertsClient.send).toHaveBeenCalledWith(
      { cmd: 'analytics.lpr_purposes.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
      }),
    );
    expect(service.alertsClient.send).toHaveBeenCalledWith(
      { cmd: 'analytics.lpr_vehicle_policies.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        query: {
          q: 'MH12',
          mode: 'monitor',
          enabled: 'true',
        },
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('sends LPR visit decisions through the analytics session command', async () => {
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new AnalyticsService(permissionsResolver as never) as any;

    await service.recordLprVisitDecision(
      'tenant-a',
      'session-1',
      {
        decision: 'escalated',
        approvalNote: 'Escalated to supervisor review',
      },
      makeUser() as never,
      '10.0.0.8',
    );

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-1', 'alias-1'],
      'lpr.visits.annotate',
      '10.0.0.8',
    );
    expect(lprSend).not.toHaveBeenCalled();
    expect(service.alertsClient.send).toHaveBeenCalledWith(
      { cmd: 'analytics.lpr_visit_sessions.decision' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        id: 'session-1',
        body: {
          decision: 'escalated',
          approvalNote: 'Escalated to supervisor review',
        },
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('returns listPerimeters calibration correlation fields from analytics unchanged', async () => {
    analyticsSend.mockReturnValue(
      of({
        items: [
          {
            id: 'cam-1_f1',
            lineCalibrationId: 'cal_line_main_entrance',
            calibrationVersion: 7,
            topologyCursor: '123',
          },
        ],
      }),
    );
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new AnalyticsService(permissionsResolver as never);

    await expect(
      service.listPerimeters(
        'tenant-a',
        undefined,
        undefined,
        undefined,
        makeUser() as never,
      ),
    ).resolves.toEqual({
      items: [
        expect.objectContaining({
          lineCalibrationId: 'cal_line_main_entrance',
          calibrationVersion: 7,
          topologyCursor: '123',
        }),
      ],
    });
    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.perimeters' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        query: expect.objectContaining({
          allowedCameraIds: ['cam-1'],
        }),
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('returns history calibration correlation fields from analytics unchanged', async () => {
    analyticsSend.mockReturnValue(
      of({
        items: [
          {
            perimeterId: 'cam-1_p1',
            polygonCalibrationId: 'cal_poly_lobby_density',
            calibrationVersion: 7,
            topologyCursor: '123',
          },
        ],
      }),
    );
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new AnalyticsService(permissionsResolver as never);

    await expect(
      service.getHistory(
        'tenant-a',
        'cam-1_p1',
        undefined,
        undefined,
        undefined,
        makeUser() as never,
      ),
    ).resolves.toEqual({
      items: [
        expect.objectContaining({
          polygonCalibrationId: 'cal_poly_lobby_density',
          calibrationVersion: 7,
          topologyCursor: '123',
        }),
      ],
    });
    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.history' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        perimeterId: 'cam-1_p1',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('sends shared camera lens reads through analytics with camera scope', async () => {
    analyticsSend.mockReturnValue(
      of({
        cameraId: 'cam-1',
        configSummary: { totalPerimeters: 0, totalLines: 0, items: [] },
        directionalFlow: [],
        livePerimeters: [],
        alertDensity: [],
      }),
    );
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['floor-a-cam-1']),
    };
    const service = new AnalyticsService(permissionsResolver as never);

    await expect(
      service.getCameraAnalytics(
        'tenant-a',
        'floor-a-cam-1',
        makeUser() as never,
        '10.0.0.8',
      ),
    ).resolves.toEqual(
      expect.objectContaining({
        cameraId: 'cam-1',
      }),
    );

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-1', 'alias-1'],
      'analytics.history.read',
      '10.0.0.8',
    );
    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.camera_analytics' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraId: 'floor-a-cam-1',
        allowedCameraIds: ['floor-a-cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('defaults analytics trends range to day for direct API reads', async () => {
    analyticsSend.mockReturnValue(of({ range: 'day', data: [] }));
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(undefined),
    };
    const service = new AnalyticsService(permissionsResolver as never);

    await expect(
      service.getTrends(
        'tenant-a',
        undefined,
        undefined,
        undefined,
        makeUser() as never,
      ),
    ).resolves.toEqual({ range: 'day', data: [] });

    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.trends' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        range: 'day',
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('reads grouped queue incidents from Alerts with filters and authorized camera scope', async () => {
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new AnalyticsService(permissionsResolver as never);

    const response = {
      total: 2,
      detectionTotal: 4,
      newTotal: 1,
      ongoingTotal: 1,
      metric: 'grouped_incidents',
      timeBasis: 'detection_event_time',
    };
    alertsAuthoritySend.mockReturnValueOnce(of(response));
    const result = await service.getQueueBreaches(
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
      makeUser() as never,
      '10.0.0.8',
    );

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['user-1', 'alias-1'],
      'analytics.infrastructure.read',
      '10.0.0.8',
    );
    expect(result).toEqual(response);
    expect(analyticsSend).not.toHaveBeenCalled();
    expect(alertsAuthoritySend).toHaveBeenCalledWith(
      { cmd: 'alerts.stats' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        view: 'incidents',
        type: 'ai_rule_queue_threshold',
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
        cameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      }),
    );
  });

  it.each([{ cameraIds: [] }, { cameraIds: undefined }])(
    'fails closed for queue incidents with camera scope %p',
    async ({ cameraIds }) => {
      const service = new AnalyticsService({
        resolveAllowedCameraIds: jest.fn().mockResolvedValue(cameraIds),
      } as never);
      await service.getQueueBreaches(
        'tenant-a',
        { cameraId: 'forbidden-camera' },
        makeUser() as never,
      );
      expect(alertsAuthoritySend).toHaveBeenCalledWith(
        { cmd: 'alerts.stats' },
        expect.objectContaining({
          tenantId: 'tenant-a',
          cameraIds: [],
          cameraId: 'forbidden-camera',
          view: 'incidents',
        }),
      );
      expect(analyticsSend).not.toHaveBeenCalled();
    },
  );

  it('defaults an omitted queue range to today through now', async () => {
    const service = new AnalyticsService({
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    } as never);

    await service.getQueueBreaches('tenant-a', {}, makeUser() as never);

    expect(alertsAuthoritySend).toHaveBeenCalledWith(
      { cmd: 'alerts.stats' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        view: 'incidents',
        from: expect.any(String),
        to: expect.any(String),
      }),
    );
  });

  it('merges analytics infrastructure with authoritative alert groups from alerts-service', async () => {
    analyticsSend.mockReturnValue(
      of({
        floors: 1,
        stores: 0,
        storesPerFloor: 0,
        alertsByFloor: [],
        alertsByZone: [],
      }),
    );
    alertsAuthoritySend.mockReturnValue(
      of({
        byFloorCategory: [
          {
            floorId: 'full-screen-cinemas-ground',
            floorName: 'Ground floor',
            category: 'suspicious',
            count: 8,
          },
        ],
        byZoneCategory: [
          {
            zoneId: 'ground-reception',
            zoneName: 'Ground Reception',
            category: 'suspicious',
            count: 8,
          },
        ],
      }),
    );
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-03']),
    };
    const service = new AnalyticsService(permissionsResolver as never);

    await expect(
      service.getInfrastructure(
        'kgf-studio',
        undefined,
        makeUser() as never,
        '10.0.0.8',
      ),
    ).resolves.toEqual({
      floors: 1,
      stores: 0,
      storesPerFloor: 0,
      alertsByFloor: [
        { name: 'Ground floor', resourceId: 'full-screen-cinemas-ground', category: 'suspicious', count: 8 },
      ],
      alertsByZone: [
        { name: 'Ground Reception', resourceId: 'ground-reception', category: 'suspicious', count: 8 },
      ],
    });

    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.infrastructure' },
      expect.objectContaining({
        tenantId: 'kgf-studio',
        allowedCameraIds: ['cam-03'],
        internalToken: 'test-internal-token',
      }),
    );
    expect(alertsAuthoritySend).toHaveBeenCalledWith(
      { cmd: 'alerts.stats' },
      expect.objectContaining({
        tenantId: 'kgf-studio',
        view: 'incidents',
        from: expect.any(Number),
        to: expect.any(Number),
        cameraIds: ['cam-03'],
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('retains stable group IDs and exact configured text for current-name presentation', async () => {
    analyticsSend.mockReturnValue(of({ floors: 2, stores: 0 }));
    alertsAuthoritySend.mockReturnValue(of({ byFloorCategory: [
      { floorId: 'floor-a', floorName: '  floor_code_01  ', category: 'suspicious', count: 2 },
      { floorId: 'floor-b', floorName: '  floor_code_01  ', category: 'suspicious', count: 3 },
    ], byZoneCategory: [] }));
    const service = new AnalyticsService({ resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-03']) } as never);
    await expect(service.getInfrastructure('tenant-a', undefined, makeUser() as never)).resolves.toMatchObject({
      alertsByFloor: [
        { resourceId: 'floor-a', name: '  floor_code_01  ', count: 2 },
        { resourceId: 'floor-b', name: '  floor_code_01  ', count: 3 },
      ],
    });
    expect(alertsAuthoritySend).toHaveBeenCalledWith({ cmd: 'alerts.stats' }, expect.objectContaining({
      tenantId: 'tenant-a', cameraIds: ['cam-03'],
    }));
  });

  it('forwards the fixed incident period and site only to grouped Alerts statistics', async () => {
    const service = new AnalyticsService({ resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-03']) } as never);
    await service.getInfrastructure('tenant-a', 'floor-a', makeUser() as never, '10.0.0.8', { from: 1000, to: 35000, siteId: 'site-a' });
    expect(alertsAuthoritySend).toHaveBeenCalledWith({ cmd: 'alerts.stats' }, expect.objectContaining({
      from: 1000, to: 35000, siteId: 'site-a', agentId: 'floor-a', view: 'incidents', cameraIds: ['cam-03'],
    }));
    const inventory = analyticsSend.mock.calls.find(([pattern]) => pattern.cmd === 'analytics.infrastructure')?.[1];
    expect(inventory).not.toHaveProperty('from');
    expect(inventory).not.toHaveProperty('to');
    expect(inventory.allowedCameraIds).toEqual(['cam-03']);
  });

  it('requests grouped infrastructure for the existing server-day window and fails closed without a camera scope', async () => {
    const now = new Date(2026, 9, 3, 14, 30, 20).getTime();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const service = new AnalyticsService({ resolveAllowedCameraIds: jest.fn() } as never);
      await service.getInfrastructure('tenant-a', 'floor-a');
      expect(alertsAuthoritySend).toHaveBeenCalledWith(
        { cmd: 'alerts.stats' },
        expect.objectContaining({
          tenantId: 'tenant-a',
          agentId: 'floor-a',
          view: 'incidents',
          from: new Date(2026, 9, 3).getTime(),
          to: now,
          cameraIds: [],
        }),
      );
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps authoritative empty alert groups instead of copied legacy counts', async () => {
    analyticsSend.mockReturnValue(of({
      alertsByFloor: [{ name: 'Old floor', category: 'legacy', count: 9 }],
      alertsByZone: [{ name: 'Old zone', category: 'legacy', count: 9 }],
    }));
    alertsAuthoritySend.mockReturnValue(of({ byFloorCategory: [], byZoneCategory: [] }));
    const service = new AnalyticsService({
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    } as never);
    await expect(service.getInfrastructure('tenant-a', undefined, makeUser() as never))
      .resolves.toEqual({ alertsByFloor: [], alertsByZone: [] });
  });

  it('preserves missing owner-group fallback and propagates owner transport failures', async () => {
    const legacy = { alertsByFloor: [{ name: 'Old floor', category: 'legacy', count: 9 }], alertsByZone: [] };
    analyticsSend.mockReturnValue(of(legacy));
    alertsAuthoritySend.mockReturnValue(of(undefined));
    const service = new AnalyticsService({
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    } as never);
    await expect(service.getInfrastructure('tenant-a', undefined, makeUser() as never))
      .resolves.toEqual(legacy);
    alertsAuthoritySend.mockReturnValue(throwError(() => new Error('owner unavailable')));
    await expect(service.getInfrastructure('tenant-a', undefined, makeUser() as never))
      .rejects.toThrow('owner unavailable');
  });

  it.each(['complete', 'partial'])('retains bounded owner %s evidence with authoritative empty groups', async (completeness) => {
    analyticsSend.mockReturnValue(of({
      floors: 1,
      alertsByFloor: [{ name: 'Old floor', category: 'legacy', count: 9 }],
      alertsByZone: [{ name: 'Old zone', category: 'legacy', count: 9 }],
    }));
    const evidence = { completeness, timeBasis: 'detection_event_time', from: 1000,
      to: 35000, generatedAt: '2026-10-03T00:00:00.000Z', metric: 'grouped_incidents' };
    alertsAuthoritySend.mockReturnValue(of({ ...evidence, byFloorCategory: [], byZoneCategory: [], items: [{ private: 'not forwarded' }] }));
    const service = new AnalyticsService({ resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']) } as never);
    await expect(service.getInfrastructure('tenant-a', undefined, makeUser() as never))
      .resolves.toEqual({ floors: 1, ...evidence, alertsByFloor: [], alertsByZone: [] });
    const request = alertsAuthoritySend.mock.calls[0][1];
    expect(request).not.toHaveProperty('severity');
  });

  it('does not forward malformed owner evidence or unrelated owner fields', async () => {
    analyticsSend.mockReturnValue(of({ floors: 1 }));
    alertsAuthoritySend.mockReturnValue(of({ completeness: 'unknown', timeBasis: {}, metric: 'raw_alerts',
      from: '1000', to: Number.POSITIVE_INFINITY, generatedAt: 'not-a-date', items: [{ private: true }],
      byFloorCategory: [], byZoneCategory: [] }));
    const service = new AnalyticsService({ resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']) } as never);
    await expect(service.getInfrastructure('tenant-a', undefined, makeUser() as never))
      .resolves.toEqual({ floors: 1, alertsByFloor: [], alertsByZone: [] });
  });

  it('sends visit-session rebuild commands with the tenant-bound scope', async () => {
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn(),
    };
    const service = new AnalyticsService(permissionsResolver as never) as any;

    await service.rebuildLprVisitSessions('tenant-a', {
      cameraId: 'cam-9',
      fromTs: 1_776_384_000_000,
      toTs: 1_776_387_600_000,
      clearExisting: true,
      batchSize: 50,
      createDerivedAlerts: false,
    });

    expect(permissionsResolver.resolveAllowedCameraIds).not.toHaveBeenCalled();
    expect(service.alertsClient.send).toHaveBeenCalledWith(
      { cmd: 'analytics.lpr_visit_sessions.rebuild' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: {
          cameraId: 'cam-9',
          fromTs: 1_776_384_000_000,
          toTs: 1_776_387_600_000,
          clearExisting: true,
          batchSize: 50,
          createDerivedAlerts: false,
        },
        internalToken: 'test-internal-token',
      }),
    );
  });
});
