import { ForbiddenException } from '@nestjs/common';
import { issueInternalServiceJwt } from '../../../api-gateway/src/common/internal-service-jwt';
import { ForensicsDomainService } from '../domains/forensics/forensics.service';
import { requireInternalServiceJwt } from '../domains/internal-service-jwt';

const signingSecretRing = 'current=current-forensics-secret';
const jwtEnvKeys = [
  'FORENSICS_SERVICE_JWT_SECRETS',
  'FORENSICS_SERVICE_JWT_SECRET',
  'FORENSICS_SERVICE_JWT_ACTIVE_KID',
  'FORENSICS_SERVICE_JWT_ISSUER',
  'FORENSICS_SERVICE_JWT_AUDIENCE',
  'FORENSICS_SERVICE_JWT_SUBJECT',
] as const;

describe('Forensics report summary Gateway-to-owner JWT path', () => {
  const previousEnv = new Map<string, string | undefined>();
  const getSiteSummary = jest.fn(async (input: Record<string, unknown>) => ({
    tenantId: input.tenantId,
    siteRef: input.siteRef,
    cameraRefs: input.cameraRefs,
    interval: { from: input.from, to: input.to },
    capturedAt: '2026-09-11T08:01:00.000Z',
    searches: { total: 0, queued: 0, running: 0, completed: 0, failed: 0 },
    personTasks: {
      total: 0,
      pending: 0,
      completed: 0,
      failed: 0,
      completedWithResults: 0,
      completedWithoutResults: 0,
    },
    resultCount: 0,
  }));

  const topologyDependencies = {
    send: jest.fn(async (command: string) => {
      if (command === 'sites.list') return { data: [{ id: 'site-a', tenantId: 'tenant-a' }] };
      if (command === 'cameras.registry') return { tenantId: 'tenant-a', items: [] };
      throw new Error(`unexpected topology command ${command}`);
    }),
  };

  const service = new ForensicsDomainService(
    { getSiteSummary } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    undefined,
    undefined,
    topologyDependencies as never,
  );

  beforeAll(() => {
    for (const key of jwtEnvKeys) previousEnv.set(key, process.env[key]);
    process.env.FORENSICS_SERVICE_JWT_SECRETS = signingSecretRing;
    process.env.FORENSICS_SERVICE_JWT_ACTIVE_KID = 'current';
    process.env.FORENSICS_SERVICE_JWT_ISSUER = 'veyviz-api-gateway';
    process.env.FORENSICS_SERVICE_JWT_AUDIENCE = 'veyviz-forensics-service';
    process.env.FORENSICS_SERVICE_JWT_SUBJECT = 'api-gateway';
  });

  afterAll(() => {
    for (const key of jwtEnvKeys) {
      const value = previousEnv.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  beforeEach(() => {
    getSiteSummary.mockClear();
    topologyDependencies.send.mockClear();
  });

  async function token(claims: Record<string, unknown>, purpose = 'forensics.report.site-summary') {
    return issueInternalServiceJwt({
      audience: 'veyviz-forensics-service',
      issuer: 'veyviz-api-gateway',
      subject: 'api-gateway',
      purpose,
      claims,
    });
  }

  function request(internalToken: string, tenantId = 'tenant-a') {
    return {
      tenantId,
      siteRef: 'all',
      cameraRefs: [],
      from: '2026-09-11T08:00:00.000Z',
      to: '2026-09-12T08:00:00.000Z',
      internalToken,
    };
  }

  it('accepts the Gateway signer claims through the real owner verifier and report handler', async () => {
    const signed = await token({
      tenantId: 'tenant-a',
      requestedBy: { sub: 'reports-service', principalType: 'client' },
    });
    const envelope = request(signed);
    const claims = await requireInternalServiceJwt(envelope, {
      expectedPurpose: 'forensics.report.site-summary',
    });

    expect(claims).toMatchObject({
      iss: 'veyviz-api-gateway',
      aud: 'veyviz-forensics-service',
      sub: 'api-gateway',
      purpose: 'forensics.report.site-summary',
      tenantId: 'tenant-a',
      requestedBy: { sub: 'reports-service', principalType: 'client' },
    });
    await expect(service.reportSiteSummary(envelope)).resolves.toMatchObject({
      data: {
        tenantId: 'tenant-a',
        siteRef: 'all',
        cameraRefs: [],
        interval: { from: envelope.from, to: envelope.to },
        capturedAt: expect.any(String),
      },
    });
    expect(topologyDependencies.send).toHaveBeenCalledTimes(2);
    expect(getSiteSummary).toHaveBeenCalledTimes(1);
  });

  it('rejects a correctly signed token with the wrong purpose before reading aggregates', async () => {
    const signed = await token(
      { tenantId: 'tenant-a', requestedBy: { sub: 'reports-service', principalType: 'client' } },
      'forensics.execution-config.current.get',
    );
    await expect(service.reportSiteSummary(request(signed))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(topologyDependencies.send).not.toHaveBeenCalled();
    expect(getSiteSummary).not.toHaveBeenCalled();
  });

  it('rejects a tenant claim that does not match the owner request', async () => {
    const signed = await token({
      tenantId: 'tenant-b',
      requestedBy: { sub: 'reports-service', principalType: 'client' },
    });
    await expect(service.reportSiteSummary(request(signed, 'tenant-a'))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(topologyDependencies.send).not.toHaveBeenCalled();
    expect(getSiteSummary).not.toHaveBeenCalled();
  });
});
