import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { LprAuthorityRoutingService } from './lpr-authority-routing.service';

describe('LprAuthorityRoutingService owner boundary', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      INTERNAL_SERVICE_TOKEN: 'test-internal-token',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  function makeService() {
    const permissionsResolver = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const nativeClient = {
      send: jest.fn().mockReturnValue(of({ source: 'lpr-owner' })),
    };

    return {
      service: new LprAuthorityRoutingService(
        permissionsResolver as never,
        nativeClient as never,
      ),
      permissionsResolver,
      nativeClient,
    };
  }

  it('routes every public LPR operation to the native owner even with both authority flags set to roll back', async () => {
    // These two are shipped in the gateway ConfigMaps and read nowhere in the
    // service. Set to the position the runbook calls "rollback to Analytics" so
    // that re-introducing a flag branch fails here instead of in production.
    process.env.LPR_SERVICE_AUTHORITY_ENABLED = 'false';
    process.env.LPR_SERVICE_AUTHORITY_FALLBACK_TO_ANALYTICS = 'true';
    const { service, nativeClient } = makeService();

    await service.ingestLprRecognition('tenant-a', { eventId: 'evt-1' });
    await service.getLnprEvents('tenant-a', {});
    await service.getLnprStats('tenant-a', {});
    await service.getLprVisitSessions('tenant-a', {});
    await service.getLprVisitSession('tenant-a', 'visit-1');
    await service.getLprVisitSummary('tenant-a', {});
    await service.listLprVehiclePolicies('tenant-a', {});
    await service.upsertLprVehiclePolicy('tenant-a', { id: 'policy-1' });
    await service.deleteLprVehiclePolicy('tenant-a', 'policy-1');
    await service.listLprPurposes('tenant-a');
    await service.replaceLprPurposes('tenant-a', []);
    await service.rebuildLprVisitSessions('tenant-a', {});
    await service.appendLprVisitorLog('tenant-a', 'visit-1', {});
    await service.flagLprVisitToAuthorities('tenant-a', 'visit-1', {});
    await service.recordLprVisitDecision('tenant-a', 'visit-1', {});

    expect(nativeClient.send.mock.calls.map(([pattern]) => pattern)).toEqual([
      { cmd: 'lpr.recognitions.ingest' },
      { cmd: 'lpr.lnpr_events' },
      { cmd: 'lpr.lnpr_stats' },
      { cmd: 'lpr.visit_sessions' },
      { cmd: 'lpr.visit_session' },
      { cmd: 'lpr.visit_summary' },
      { cmd: 'lpr.vehicle_policies.list' },
      { cmd: 'lpr.vehicle_policies.upsert' },
      { cmd: 'lpr.vehicle_policies.delete' },
      { cmd: 'lpr.purposes.list' },
      { cmd: 'lpr.purposes.replace' },
      { cmd: 'lpr.visit_sessions.rebuild' },
      { cmd: 'lpr.visit_sessions.visitor_log' },
      { cmd: 'lpr.visit_sessions.authority_flag' },
      { cmd: 'lpr.visit_sessions.decision' },
    ]);
  });

  it('preserves tenant camera scope while targeting the owner', async () => {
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
        principalId: 'operator-1',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-internal-token',
      },
    );
  });

  it('does not dispatch a visit decision when the annotate permission is denied', async () => {
    const { service, permissionsResolver, nativeClient } = makeService();
    const permissionError = new ForbiddenException(
      'lpr.visits.annotate is required',
    );
    permissionsResolver.resolveAllowedCameraIds.mockRejectedValue(
      permissionError,
    );
    const user = {
      sub: 'operator-1',
      principalType: 'user',
      principalIds: ['principal-1'],
    };

    await expect(
      service.recordLprVisitDecision(
        'tenant-a',
        'visit-1',
        { decision: 'denied_entry' },
        user as never,
        '10.0.0.5',
      ),
    ).rejects.toBe(permissionError);

    expect(permissionsResolver.resolveAllowedCameraIds).toHaveBeenCalledWith(
      'tenant-a',
      'user',
      ['operator-1', 'principal-1'],
      'lpr.visits.annotate',
      '10.0.0.5',
    );
    expect(nativeClient.send).not.toHaveBeenCalled();
  });

  it('rejects invalid payloads before owner dispatch', async () => {
    const { service, nativeClient } = makeService();

    await expect(
      service.upsertLprVehiclePolicy('tenant-a', 'not-an-object' as never),
    ).rejects.toThrow();

    expect(nativeClient.send).not.toHaveBeenCalled();
  });

  it.each([
    [400, BadRequestException],
    [404, NotFoundException],
  ])(
    'translates owner status %i without invoking another authority',
    async (statusCode, ErrorType) => {
      const { service, nativeClient } = makeService();
      nativeClient.send.mockReturnValue(
        throwError(() => ({ statusCode, message: 'owner decision' })),
      );

      await expect(
        service.getLprVisitSession('tenant-a', 'missing'),
      ).rejects.toBeInstanceOf(ErrorType);
      expect(nativeClient.send).toHaveBeenCalledTimes(1);
    },
  );
});
