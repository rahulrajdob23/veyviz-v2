import {
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { verifyInternalServiceJwt } from '../../common/internal-service-jwt';
import { ForensicsService } from './forensics.service';

jest.mock('../../common/production-observability', () => ({
  recordForensicsCallbackStatus: jest.fn(),
  recordForensicsProcessorDisabled: jest.fn(),
}));

describe('ForensicsService gateway adapter', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      FORENSICS_SERVICE_JWT_SECRETS: 'current=current-forensics-secret',
      FORENSICS_SERVICE_JWT_ACTIVE_KID: 'current',
      FORENSICS_SERVICE_JWT_AUDIENCE: 'veyviz-forensics-service',
      FORENSICS_SERVICE_JWT_ISSUER: 'veyviz-api-gateway',
      FORENSICS_SERVICE_JWT_SUBJECT: 'api-gateway',
      FORENSICS_ENABLED: 'true',
      FORENSICS_SEARCH_ENABLED: 'true',
    };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.clearAllMocks();
  });

  function setup() {
    const service = new ForensicsService() as any;
    service.client = { send: jest.fn() };
    return {
      service: service as ForensicsService,
      send: service.client.send as jest.Mock,
    };
  }

  const user = {
    sub: 'user-1',
    email: 'user@example.com',
    principalType: 'user' as const,
    principalIds: ['user-1', 'role-viewer'],
    sid: 'sid-1',
    jti: 'jti-1',
  };

  it('forwards raw search and principal context without gateway hydration or projection', async () => {
    const { service, send } = setup();
    const publicStatus = {
      id: 'search-1',
      status: 'queued',
      submittedAt: '2026-07-11T00:00:00.000Z',
      source: {
        type: 'approvedUrl',
        url: 'https://allowed.example/video',
        cameraId: 'cam-1',
      },
      items: [],
      errors: [],
    };
    send.mockReturnValue(of({ data: publicStatus }));

    await expect(
      service.startSearch(
        {
          personIds: ['person-1'],
          source: {
            type: 'approvedUrl',
            url: 'https://allowed.example/video',
            cameraId: 'cam-1',
          },
        },
        'tenant-a',
        user as never,
        '10.0.0.4',
      ),
    ).resolves.toEqual(publicStatus);

    const payload = send.mock.calls[0][1];
    expect(payload.body.request.personIds).toEqual(['person-1']);
    expect(payload.body).toEqual({
      request: expect.objectContaining({ personIds: ['person-1'] }),
    });
    expect(payload.body).not.toHaveProperty('featureEnabled');
    expect(payload.body).not.toHaveProperty('requestedBy');
    expect(payload.body).not.toHaveProperty('watchlistPeople');
    expect(payload.body).not.toHaveProperty('allowedCameraIds');
    expect(payload.sourceIp).toBe('10.0.0.4');
    const claims = await verifyInternalServiceJwt({
      token: payload.internalToken,
      audience: 'veyviz-forensics-service',
      issuer: 'veyviz-api-gateway',
      subject: 'api-gateway',
      expectedPurpose: 'forensics.searches.start',
      secretsEnvKey: 'FORENSICS_SERVICE_JWT_SECRETS',
    });
    expect(claims.requestedBy?.sub).toBe('user-1');
    expect(
      (claims.requestedBy as typeof user | undefined)?.principalIds,
    ).toEqual(user.principalIds);
  });

  it.each([undefined, false, true])('forwards read authority and the owner retry capability %s unchanged', async (canRetry) => {
    const { service, send } = setup();
    const status = {
      id: 'search-1',
      canRetry,
      items: [{ id: 'visible-result' }],
      errors: [],
    };
    send.mockReturnValue(of({ data: status }));

    await expect(
      service.getStatus('search-1', 'tenant-a', user as never),
    ).resolves.toEqual(status);
    expect(send.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        id: 'search-1',
        internalToken: expect.any(String),
      }),
    );
    expect(send.mock.calls[0][1]).not.toHaveProperty('authContext');
  });

  it('keeps gateway not-found translation', async () => {
    const { service, send } = setup();
    send.mockReturnValue(
      throwError(() => ({ statusCode: 404, message: 'missing' })),
    );
    await expect(
      service.getStatus('missing', 'tenant-a', user as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each([
    [
      'cancelSearch',
      'forensics.searches.cancel',
      { reason: 'Operator stopped the search' },
    ],
    [
      'retrySearch',
      'forensics.searches.retry',
      { retryKey: 'same-key-after-lost-response' },
    ],
  ] as const)(
    'signs %s for the human and preserves the owner projection',
    async (method, command, body) => {
      const { service, send } = setup();
      const status = {
        id: 'search-1',
        status: 'error',
        cancellation: { code: 'user_cancelled' },
      };
      send.mockReturnValue(of({ data: status }));
      await expect(
        service[method]('search-1', body as never, 'tenant-a', user as never),
      ).resolves.toBe(status);
      const [pattern, payload] = send.mock.calls[0];
      expect(pattern).toEqual({ cmd: command });
      expect(payload).toMatchObject({
        tenantId: 'tenant-a',
        id: 'search-1',
        body,
      });
      const claims = await verifyInternalServiceJwt({
        token: payload.internalToken,
        audience: 'veyviz-forensics-service',
        issuer: 'veyviz-api-gateway',
        subject: 'api-gateway',
        expectedPurpose: command,
        secretsEnvKey: 'FORENSICS_SERVICE_JWT_SECRETS',
      });
      expect(claims.requestedBy).toMatchObject({
        sub: user.sub,
        principalType: 'user',
      });
    },
  );

  it.each(['client', 'device', undefined] as const)(
    'refuses nonhuman mutations (%s) before owner dispatch',
    async (principalType) => {
      const { service, send } = setup();
      const principal = { ...user, principalType } as never;
      await expect(
        service.cancelSearch('search-1', {}, 'tenant-a', principal),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.retrySearch(
          'search-1',
          { retryKey: 'retry' },
          'tenant-a',
          principal,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('rejects forged mutation authority and blank retry keys before owner dispatch', async () => {
    const { service, send } = setup();
    await expect(
      service.cancelSearch(
        'search-1',
        { requestedBy: user } as never,
        'tenant-a',
        user as never,
      ),
    ).rejects.toThrow();
    await expect(
      service.retrySearch(
        'search-1',
        { retryKey: '' },
        'tenant-a',
        user as never,
      ),
    ).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps processor-disabled error translation', async () => {
    const { service, send } = setup();
    send.mockReturnValue(
      throwError(() => ({
        statusCode: 503,
        message: 'Forensics processor integration is not configured yet.',
      })),
    );
    await expect(
      service.startSearch(
        {
          personIds: ['person-1'],
          source: {
            type: 'approvedUrl',
            url: 'https://allowed.example/video',
            cameraId: 'cam-1',
          },
        },
        'tenant-a',
        user as never,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('forwards callback identity for owner-side defense', async () => {
    const { service, send } = setup();
    send.mockReturnValue(
      of({ data: { id: 'search-1', items: [], errors: [] } }),
    );
    await service.handleCallback(
      { searchId: 'search-1', taskId: 'task-1', status: 'done' },
      'tenant-a',
      { ...user, principalType: 'client' } as never,
    );
    expect(send.mock.calls[0][1]).not.toHaveProperty('authContext');
    const callbackClaims = await verifyInternalServiceJwt({
      token: send.mock.calls[0][1].internalToken,
      audience: 'veyviz-forensics-service',
      issuer: 'veyviz-api-gateway',
      subject: 'api-gateway',
      expectedPurpose: 'forensics.callbacks.ingest',
      secretsEnvKey: 'FORENSICS_SERVICE_JWT_SECRETS',
    });
    expect(callbackClaims.requestedBy).toEqual(
      expect.objectContaining({ sub: 'user-1', principalType: 'client' }),
    );
  });

  it('mediates Reports summaries with a Gateway-signed fixed-purpose tenant token', async () => {
    const { service, send } = setup();
    const aggregate = { searches: { total: 2 }, resultCount: 1 };
    send.mockReturnValue(of({ data: aggregate }));

    await expect(
      service.reportSiteSummary({
        tenantId: 'tenant-a',
        siteRef: 'site-a',
        cameraRefs: ['camera-a'],
        from: '2026-09-11T08:00:00.000Z',
        to: '2026-09-12T08:00:00.000Z',
      }),
    ).resolves.toBe(aggregate);

    const [pattern, payload] = send.mock.calls[0];
    expect(pattern).toEqual({ cmd: 'forensics.report.site-summary' });
    expect(payload).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        siteRef: 'site-a',
        cameraRefs: ['camera-a'],
        from: '2026-09-11T08:00:00.000Z',
        to: '2026-09-12T08:00:00.000Z',
        internalToken: expect.any(String),
      }),
    );
    expect(payload).not.toHaveProperty('command');
    expect(payload).not.toHaveProperty('claims');
    const claims = await verifyInternalServiceJwt({
      token: payload.internalToken,
      audience: 'veyviz-forensics-service',
      issuer: 'veyviz-api-gateway',
      subject: 'api-gateway',
      expectedPurpose: 'forensics.report.site-summary',
      secretsEnvKey: 'FORENSICS_SERVICE_JWT_SECRETS',
    });
    expect(claims.tenantId).toBe('tenant-a');
    expect(claims.requestedBy).toEqual({
      sub: 'reports-service',
      principalType: 'client',
    });
  });

  it('does not return an empty summary when the owner omitted aggregate data', async () => {
    const { service, send } = setup();
    send.mockReturnValue(of({}));
    await expect(
      service.reportSiteSummary({
        tenantId: 'tenant-a',
        siteRef: 'site-a',
        cameraRefs: [],
        from: '2026-09-11T08:00:00.000Z',
        to: '2026-09-12T08:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('denies searches before owner dispatch when Forensics is disabled for the tenant', async () => {
    const { service, send } = setup();
    process.env.VV_TENANT_MENU_CONFIG_JSON = JSON.stringify({
      sparemate: { topLevel: { forensics: false } },
    });

    await expect(
      service.startSearch(
        {
          personIds: ['person-1'],
          source: {
            type: 'approvedUrl',
            url: 'https://allowed.example/video',
            cameraId: 'cam-1',
          },
        },
        'sparemate',
        user as never,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(send).not.toHaveBeenCalled();
  });

  it('denies callbacks before owner dispatch when Forensics is disabled for the tenant', async () => {
    const { service, send } = setup();
    process.env.VV_TENANT_MENU_CONFIG_JSON = JSON.stringify({
      sparemate: { topLevel: { forensics: false } },
    });

    await expect(
      service.handleCallback(
        { searchId: 'search-1', taskId: 'task-1', status: 'done' },
        'sparemate',
        { ...user, principalType: 'client' } as never,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(send).not.toHaveBeenCalled();
  });
});
