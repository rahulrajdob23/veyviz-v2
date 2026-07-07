import { of, throwError } from 'rxjs';
import { LprAuthorityRoutingService } from './lpr-authority-routing.service';

describe('LprAuthorityRoutingService', () => {
  const originalEnv = {
    internalToken: process.env.INTERNAL_SERVICE_TOKEN,
    authorityEnabled: process.env.LPR_SERVICE_AUTHORITY_ENABLED,
    fallbackEnabled: process.env.LPR_SERVICE_AUTHORITY_FALLBACK_TO_ANALYTICS,
  };

  afterEach(() => {
    restoreEnv('INTERNAL_SERVICE_TOKEN', originalEnv.internalToken);
    restoreEnv('LPR_SERVICE_AUTHORITY_ENABLED', originalEnv.authorityEnabled);
    restoreEnv(
      'LPR_SERVICE_AUTHORITY_FALLBACK_TO_ANALYTICS',
      originalEnv.fallbackEnabled,
    );
  });

  function makeService() {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const analyticsService = {
      ingestLprRecognition: jest
        .fn()
        .mockResolvedValue({ source: 'analytics' }),
      listLprVehiclePolicies: jest
        .fn()
        .mockResolvedValue({ source: 'analytics' }),
      upsertLprVehiclePolicy: jest
        .fn()
        .mockResolvedValue({ source: 'analytics' }),
      deleteLprVehiclePolicy: jest
        .fn()
        .mockResolvedValue({ source: 'analytics' }),
      listLprPurposes: jest.fn().mockResolvedValue({ source: 'analytics' }),
      replaceLprPurposes: jest.fn().mockResolvedValue({ source: 'analytics' }),
      rebuildLprVisitSessions: jest
        .fn()
        .mockResolvedValue({ source: 'analytics' }),
      appendLprVisitorLog: jest.fn().mockResolvedValue({ source: 'analytics' }),
      flagLprVisitToAuthorities: jest
        .fn()
        .mockResolvedValue({ source: 'analytics' }),
      recordLprVisitDecision: jest
        .fn()
        .mockResolvedValue({ source: 'analytics' }),
      getLnprEvents: jest.fn().mockResolvedValue({ source: 'analytics' }),
      getLnprStats: jest.fn().mockResolvedValue({ source: 'analytics' }),
      getLprVisitSessions: jest.fn().mockResolvedValue({ source: 'analytics' }),
      getLprVisitSession: jest.fn().mockResolvedValue({ source: 'analytics' }),
      getLprVisitSummary: jest.fn().mockResolvedValue({ source: 'analytics' }),
    };
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const nativeClient = {
      send: jest.fn().mockReturnValue(of({ source: 'native' })),
    };

    return {
      service: new LprAuthorityRoutingService(
        analyticsService as never,
        permissionsResolver as never,
        nativeClient as never,
      ),
      analyticsService,
      permissionsResolver,
      nativeClient,
    };
  }

  it('keeps legacy Analytics routing when LPR authority flag is absent', async () => {
    const { service, analyticsService, nativeClient } = makeService();

    await expect(
      service.listLprVehiclePolicies('tenant-a', { mode: 'restrict' }),
    ).resolves.toEqual({ source: 'analytics' });

    expect(analyticsService.listLprVehiclePolicies).toHaveBeenCalledWith(
      'tenant-a',
      { mode: 'restrict' },
    );
    expect(nativeClient.send).not.toHaveBeenCalled();
  });

  it('routes policy writes to native LPR authority when explicitly enabled', async () => {
    process.env.LPR_SERVICE_AUTHORITY_ENABLED = 'true';
    const { service, analyticsService, nativeClient } = makeService();

    await expect(
      service.upsertLprVehiclePolicy('tenant-a', {
        plateText: 'MH 12 AB 1234',
        mode: 'restrict',
      }),
    ).resolves.toEqual({ source: 'native' });

    expect(nativeClient.send).toHaveBeenCalledWith(
      { cmd: 'lpr.vehicle_policies.upsert' },
      {
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
        body: {
          plateText: 'MH 12 AB 1234',
          mode: 'restrict',
        },
      },
    );
    expect(analyticsService.upsertLprVehiclePolicy).not.toHaveBeenCalled();
  });

  it('rejects invalid native LPR payloads before RPC dispatch', async () => {
    process.env.LPR_SERVICE_AUTHORITY_ENABLED = 'true';
    const { service, analyticsService, nativeClient } = makeService();

    await expect(
      service.upsertLprVehiclePolicy('tenant-a', 'not-an-object' as never),
    ).rejects.toThrow();

    expect(nativeClient.send).not.toHaveBeenCalled();
    expect(analyticsService.upsertLprVehiclePolicy).not.toHaveBeenCalled();
  });

  it('routes visit decisions to native LPR with tenant camera scope when enabled', async () => {
    process.env.LPR_SERVICE_AUTHORITY_ENABLED = 'true';
    const { service, permissionsResolver, nativeClient } = makeService();
    const user = {
      sub: 'operator-1',
      principalType: 'user',
      principalIds: ['principal-1'],
    };

    await service.recordLprVisitDecision(
      'tenant-a',
      'visit-1',
      { decision: 'denied_entry' },
      user as never,
      '10.0.0.5',
    );

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['operator-1', 'principal-1'],
      'lpr.visits.annotate',
      '10.0.0.5',
    );
    expect(nativeClient.send).toHaveBeenCalledWith(
      { cmd: 'lpr.visit_sessions.decision' },
      {
        tenantId: 'tenant-a',
        id: 'visit-1',
        body: { decision: 'denied_entry' },
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      },
    );
  });

  it('routes visit session reads to native LPR when explicitly enabled', async () => {
    process.env.LPR_SERVICE_AUTHORITY_ENABLED = 'true';
    const { service, permissionsResolver, nativeClient, analyticsService } =
      makeService();
    const user = {
      sub: 'viewer-1',
      principalType: 'user',
      principalIds: ['principal-1'],
    };

    await service.getLprVisitSessions(
      'tenant-a',
      {
        cameraId: 'cam-1',
        agentId: 'floor-a',
        plateText: 'MH12',
        from: '2026-04-13T00:00:00.000Z',
        to: '2026-04-13T23:59:59.999Z',
        page: '1',
        limit: '20',
      },
      user as never,
      '10.0.0.5',
    );

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['viewer-1', 'principal-1'],
      'analytics.lnpr.read',
      '10.0.0.5',
    );
    expect(nativeClient.send).toHaveBeenCalledWith(
      { cmd: 'lpr.visit_sessions' },
      {
        tenantId: 'tenant-a',
        cameraId: 'cam-1',
        agentId: 'floor-a',
        plateText: 'MH12',
        from: '2026-04-13T00:00:00.000Z',
        to: '2026-04-13T23:59:59.999Z',
        page: '1',
        limit: '20',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      },
    );
    expect(analyticsService.getLprVisitSessions).not.toHaveBeenCalled();
  });

  it('keeps visit session reads on Analytics compatibility when authority flag is false', async () => {
    process.env.LPR_SERVICE_AUTHORITY_ENABLED = 'false';
    const { service, nativeClient, analyticsService } = makeService();

    await service.getLprVisitSession(
      'tenant-a',
      'session-1',
      undefined,
      undefined,
    );

    expect(analyticsService.getLprVisitSession).toHaveBeenCalledWith(
      'tenant-a',
      'session-1',
      undefined,
      undefined,
    );
    expect(nativeClient.send).not.toHaveBeenCalled();
  });

  it('falls back to Analytics only when the explicit fallback flag is enabled', async () => {
    process.env.LPR_SERVICE_AUTHORITY_ENABLED = 'true';
    process.env.LPR_SERVICE_AUTHORITY_FALLBACK_TO_ANALYTICS = 'true';
    const { service, analyticsService, nativeClient } = makeService();
    nativeClient.send.mockReturnValue(
      throwError(() => new Error('native down')),
    );

    await expect(
      service.ingestLprRecognition('tenant-a', { sourceEventId: 'evt-1' }),
    ).resolves.toEqual({ source: 'analytics' });

    expect(analyticsService.ingestLprRecognition).toHaveBeenCalledWith(
      'tenant-a',
      { sourceEventId: 'evt-1' },
    );
  });
});

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
    return;
  }
  process.env[key] = value;
}
