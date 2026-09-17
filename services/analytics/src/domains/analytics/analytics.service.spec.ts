import { BadRequestException } from '@nestjs/common';
import { AnalyticsDomainService } from './analytics.service';

describe('AnalyticsDomainService operations ledger messages', () => {
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
  });

  afterAll(() => {
    process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  });

  function makeService(operationsLedger: Record<string, jest.Mock>) {
    return new AnalyticsDomainService(
      {} as never,
      {} as never,
      operationsLedger as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  function makeServiceWithRuntime(runtime: Record<string, jest.Mock>) {
    return new AnalyticsDomainService(
      {} as never,
      runtime as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  function makeServiceWithDashboardReadModel(dashboardReadModel: Record<string, jest.Mock>) {
    return new AnalyticsDomainService(
      {} as never,
      {} as never,
      {} as never,
      dashboardReadModel as never,
      {} as never,
      {} as never,
    );
  }

  function makeServiceWithQueries(analyticsQueries: Record<string, jest.Mock>) {
    return new AnalyticsDomainService(
      analyticsQueries as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  function makeServiceWithOperationalTelemetry(telemetry: Record<string, jest.Mock>) {
    return new AnalyticsDomainService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      telemetry as never,
      {} as never,
    );
  }

  it('owns heartbeat ingest and live camera reads in analytics-core', async () => {
    const telemetry = {
      ingestHeartbeat: jest.fn().mockResolvedValue({ ok: true }),
      listLiveCameras: jest.fn().mockResolvedValue([{ id: 'cam-1' }]),
    };
    const service = makeServiceWithOperationalTelemetry(telemetry);
    const heartbeat = {
      internalToken: 'test-token',
      tenantId: ' tenant-a ',
      body: { tenantId: 'tenant-a', agentId: 'agent-1' },
    };

    await expect(service.agentsHeartbeatIngest(heartbeat)).resolves.toEqual({ ok: true });
    await expect(
      service.liveCameras({
        internalToken: 'test-token',
        tenantId: 'tenant-a',
        siteId: 'site-a',
      }),
    ).resolves.toEqual([{ id: 'cam-1' }]);

    expect(telemetry.ingestHeartbeat).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', body: heartbeat.body }),
    );
    expect(telemetry.listLiveCameras).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-a', siteId: 'site-a' }),
    );
  });

  it('forwards operations ledger event queries with tenant and camera scope', async () => {
    const operationsLedger = {
      listEvents: jest.fn().mockResolvedValue([{ id: 'op-1' }]),
    };
    const service = makeService(operationsLedger);

    await expect(
      service.operationsLedgerEvents({
        internalToken: 'test-token',
        tenantId: 'tenant-a',
        siteId: 'fuel-1',
        status: 'open',
        allowedCameraIds: ['cam-1'],
        limit: '50',
      }),
    ).resolves.toEqual([{ id: 'op-1' }]);

    expect(operationsLedger.listEvents).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      siteId: 'fuel-1',
      status: 'open',
      areaId: undefined,
      from: undefined,
      to: undefined,
      limit: '50',
      allowedCameraIds: ['cam-1'],
    });
  });

  it('requires review status and actor fields before updating an event', async () => {
    const service = makeService({
      reviewEvent: jest.fn(),
    });

    await expect(
      service.operationsLedgerReviewEvent({
        internalToken: 'test-token',
        tenantId: 'tenant-a',
        eventId: 'op-1',
        body: { status: 'resolved', actorId: 'user-1' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('forwards topology-validated AI rule measurements to the analytics runtime', async () => {
    const runtime = {
      ingestAiRuleMeasurement: jest.fn().mockResolvedValue({ data: { persisted: true } }),
    };
    const service = makeServiceWithRuntime(runtime);

    await expect(
      service.analyticsIngestAiRuleMeasurement({
        internalToken: 'test-token',
        tenantId: 'tenant-a',
        body: {
          eventId: 'evt-queue-1',
          intent: 'queue_zone',
        },
        criteria: {
          queueDepthThreshold: 10,
        },
      }),
    ).resolves.toEqual({ data: { persisted: true } });

    expect(runtime.ingestAiRuleMeasurement).toHaveBeenCalledWith(
      'tenant-a',
      expect.objectContaining({ eventId: 'evt-queue-1' }),
      expect.objectContaining({ queueDepthThreshold: 10 }),
    );
  });

  it('requires an AI rule measurement body', async () => {
    const service = makeServiceWithRuntime({
      ingestAiRuleMeasurement: jest.fn(),
    });

    await expect(
      service.analyticsIngestAiRuleMeasurement({
        internalToken: 'test-token',
        tenantId: 'tenant-a',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('forwards dashboard snapshot reads through analytics-core ownership', async () => {
    const dashboardReadModel = {
      getSnapshot: jest.fn().mockResolvedValue({ peopleCount: 12 }),
    };
    const service = makeServiceWithDashboardReadModel(dashboardReadModel);

    await expect(
      service.dashboardSnapshot({
        internalToken: 'test-token',
        tenantId: 'tenant-a',
        authContext: {
          principalType: 'user',
          principalIds: ['user-1'],
          permissionId: 'dashboard.snapshots.read',
          sourceIp: '10.0.0.5',
        },
      }),
    ).resolves.toEqual({ peopleCount: 12, tenantId: 'tenant-a' });

    expect(dashboardReadModel.getSnapshot).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      authContext: {
        principalType: 'user',
        principalIds: ['user-1'],
        permissionId: 'dashboard.snapshots.read',
        sourceIp: '10.0.0.5',
      },
      internalToken: 'test-token',
    });
  });

  it('normalizes tenant ids before forwarding analytics reads', async () => {
    const analyticsQueries = {
      getHistory: jest.fn().mockResolvedValue({ data: [] }),
    };
    const service = makeServiceWithQueries(analyticsQueries);

    await service.analyticsHistory({
      internalToken: 'test-token',
      tenantId: ' tenant-a ',
      perimeterId: 'perimeter-1',
    });

    expect(analyticsQueries.getHistory).toHaveBeenCalledWith(
      'tenant-a',
      'perimeter-1',
      undefined,
      undefined,
      undefined,
      undefined,
    );
  });

  it('forwards queue breach analytics queries with filters and camera scope', async () => {
    const analyticsQueries = {
      getQueueBreaches: jest.fn().mockResolvedValue({ total: 2, openTotal: 1 }),
    };
    const service = makeServiceWithQueries(analyticsQueries);

    await expect(
      service.analyticsQueueBreaches({
        internalToken: 'test-token',
        tenantId: ' tenant-a ',
        query: {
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
          allowedCameraIds: ['cam-1'],
        },
      }),
    ).resolves.toEqual({ total: 2, openTotal: 1 });

    expect(analyticsQueries.getQueueBreaches).toHaveBeenCalledWith(
      'tenant-a',
      expect.objectContaining({
        ruleIntent: 'queue_zone',
        ruleId: 'rule-queue-1',
        geometryId: 'geom-queue-1',
        calibrationVersion: '12',
      }),
      ['cam-1'],
    );
  });

  it('rejects blank tenant ids before analytics reads and writes', async () => {
    const analyticsQueries = {
      getHistory: jest.fn().mockResolvedValue({ data: [] }),
      deleteLprVehiclePolicy: jest.fn().mockResolvedValue({ deleted: true }),
    };
    const service = makeServiceWithQueries(analyticsQueries);

    await expect(
      service.analyticsHistory({
        internalToken: 'test-token',
        tenantId: '   ',
        perimeterId: 'perimeter-1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.analyticsDeleteLprVehiclePolicy({
        internalToken: 'test-token',
        tenantId: '',
        id: 'policy-1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(analyticsQueries.getHistory).not.toHaveBeenCalled();
    expect(analyticsQueries.deleteLprVehiclePolicy).not.toHaveBeenCalled();
  });

  it('forwards one-time LPR visit decisions to the visit-session history service', async () => {
    const analyticsQueries = {
      recordLprVisitDecision: jest.fn().mockResolvedValue({ id: 'session-1' }),
    };
    const service = makeServiceWithQueries(analyticsQueries);

    await expect(
      service.analyticsRecordLprVisitDecision({
        internalToken: 'test-token',
        tenantId: ' tenant-a ',
        id: 'session-1',
        body: {
          decision: 'authorized_once',
          approvalNote: 'Manager approved this visit only',
        },
        allowedCameraIds: ['cam-1'],
      }),
    ).resolves.toEqual({ id: 'session-1' });

    expect(analyticsQueries.recordLprVisitDecision).toHaveBeenCalledWith(
      'tenant-a',
      'session-1',
      {
        decision: 'authorized_once',
        approvalNote: 'Manager approved this visit only',
      },
      ['cam-1'],
    );
  });
});

describe('AnalyticsDomainService.purgeTenant', () => {
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
  });

  afterAll(() => {
    process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  });

  function makeServiceWithQueries(analyticsQueries: Record<string, jest.Mock>) {
    return new AnalyticsDomainService(
      analyticsQueries as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  it('refuses a call with the wrong internal token, without touching the store', async () => {
    const analyticsQueries = { purgeTenant: jest.fn() };
    const service = makeServiceWithQueries(analyticsQueries);

    await expect(
      service.purgeTenant({
        internalToken: 'wrong-token',
        tenantId: 'tenant-a',
        purgeId: 'purge-1',
      }),
    ).rejects.toThrow('invalid internal token');
    expect(analyticsQueries.purgeTenant).not.toHaveBeenCalled();
  });

  it('delegates to the store and wraps the counts as {ok:true, deleted}', async () => {
    const analyticsQueries = {
      purgeTenant: jest.fn().mockResolvedValue({ perimeters: 3, perimeterEvents: 5 }),
    };
    const service = makeServiceWithQueries(analyticsQueries);

    await expect(
      service.purgeTenant({
        internalToken: 'test-token',
        tenantId: 'tenant-a',
        purgeId: 'purge-1',
      }),
    ).resolves.toEqual({
      ok: true,
      deleted: { perimeters: 3, perimeterEvents: 5 },
    });
    expect(analyticsQueries.purgeTenant).toHaveBeenCalledWith('tenant-a');
  });

  // A STORE FAILURE MUST NOT ESCAPE AS AN RPC FAULT. The driver reads a thrown fault as
  // `unreachable`, which is RETRYABLE, so the operation re-drives against a database that will not
  // answer any differently and burns its whole attempt budget before parking. Every other owner
  // returns a terminal `*_store_unavailable`; analytics is the SECOND command in the walk, so this
  // is the failure shape of the most destructive fan-out in the product. MUTATION PROOF: delete the
  // try/catch and this goes red on the rejection escaping.
  it('answers a terminal ok:false when the store fails, rather than throwing', async () => {
    const analyticsQueries = {
      purgeTenant: jest.fn().mockRejectedValue(new Error('mongo connection closed')),
    };
    const service = makeServiceWithQueries(analyticsQueries);

    await expect(
      service.purgeTenant({
        internalToken: 'test-token',
        tenantId: 'tenant-a',
        purgeId: 'purge-1',
      }),
    ).resolves.toEqual({ ok: false, reason: 'analytics_purge_store_unavailable' });
  });
});
