import { SignJWT } from 'jose';
import { AiInboxController } from './ai-inbox.controller';
import { AiInboxService } from './ai-inbox.service';
import { ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { z } from 'zod';

describe('AI inbox signed machine boundary', () => {
  const identity = {
    kind: 'service_client',
    tenantId: 'v41_inbox_tenant',
    serviceClientId: 'v41_inbox_ai',
    installationRef: 'v41_inbox_install',
    sessionEpoch: 3,
  };
  const secret = 'v41_inbox_test_secret_only_01234567890123456789';
  const keys = [
    'FORENSICS_SERVICE_JWT_SECRETS',
    'FORENSICS_SERVICE_JWT_ACTIVE_KID',
    'FORENSICS_SERVICE_JWT_ISSUER',
    'FORENSICS_SERVICE_JWT_AUDIENCE',
    'FORENSICS_SERVICE_JWT_SUBJECT',
  ];
  const saved = new Map(keys.map((key) => [key, process.env[key]]));
  beforeAll(() => {
    process.env.FORENSICS_SERVICE_JWT_SECRETS = `v41=${secret}`;
    process.env.FORENSICS_SERVICE_JWT_ACTIVE_KID = 'v41';
    process.env.FORENSICS_SERVICE_JWT_ISSUER = 'veyviz-api-gateway';
    process.env.FORENSICS_SERVICE_JWT_AUDIENCE = 'veyviz-forensics-service';
    process.env.FORENSICS_SERVICE_JWT_SUBJECT = 'api-gateway';
  });
  afterAll(() => {
    for (const key of keys) {
      const value = saved.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const token = (action = 'claim', extra: Record<string, unknown> = {}, signingSecret = secret) =>
    new SignJWT({
      tokenUse: 'internal_service',
      purpose: `forensics.ai-jobs.${action}`,
      tenantId: identity.tenantId,
      requestedBy: { sub: identity.serviceClientId, principalType: 'client' },
      aiWorker: identity,
      ...extra,
    })
      .setProtectedHeader({ alg: 'HS256', kid: 'v41' })
      .setIssuer('veyviz-api-gateway')
      .setAudience('veyviz-forensics-service')
      .setSubject('api-gateway')
      .setIssuedAt()
      .setExpirationTime('1m')
      .sign(new TextEncoder().encode(signingSecret));
  const setup = () => {
    const methods = {
      claim: jest.fn(async () => ({ jobs: [] })),
      accept: jest.fn(),
      renew: jest.fn(),
      reject: jest.fn(),
      result: jest.fn(),
    };
    return { methods, controller: new AiInboxController(methods as unknown as AiInboxService) };
  };
  it('passes only signed machine identity into the existing owner service', async () => {
    const { methods, controller } = setup();
    const body = {
      installationRef: identity.installationRef,
      sessionEpoch: 3,
      waitSeconds: 0,
      maxJobs: 1,
      availableSlots: { presence: 1 },
    };
    expect(
      await controller.claim({ tenantId: identity.tenantId, internalToken: await token(), body }),
    ).toEqual({ data: { jobs: [] } });
    expect(methods.claim).toHaveBeenCalledWith(identity, body);
  });
  it('denies missing, wrong-purpose and wrongly signed tokens before service access', async () => {
    const { methods, controller } = setup();
    for (const internalToken of [
      undefined,
      await token('result'),
      await token('claim', {}, 'wrong_secret_value'),
    ]) {
      await expect(
        controller.claim({ tenantId: identity.tenantId, internalToken }),
      ).rejects.toThrow();
    }
    expect(methods.claim).not.toHaveBeenCalled();
  });
  it('rejects user/device substitution, wrong tenant or another client subject', async () => {
    const { methods, controller } = setup();
    for (const extra of [
      { requestedBy: { sub: identity.serviceClientId, principalType: 'user' } },
      { requestedBy: { sub: identity.serviceClientId, principalType: 'device' } },
      { requestedBy: { sub: 'other', principalType: 'client' } },
      { aiWorker: { ...identity, tenantId: 'other' } },
      { aiWorker: { ...identity, kind: 'device' } },
    ]) {
      await expect(
        controller.claim({
          tenantId: identity.tenantId,
          internalToken: await token('claim', extra),
        }),
      ).rejects.toThrow();
    }
    expect(methods.claim).not.toHaveBeenCalled();
  });
  it.each(['accept', 'renew', 'result', 'reject'] as const)(
    'routes authenticated %s to its exact owner method',
    async (action) => {
      const { methods, controller } = setup();
      const body = { fixture: true };
      await controller[action]({
        tenantId: identity.tenantId,
        jobId: 'v41_inbox_job',
        internalToken: await token(action),
        body,
      });
      expect(methods[action]).toHaveBeenCalledWith(identity, 'v41_inbox_job', body);
    },
  );

  it('preserves safe RPC status for validation, denial, fencing and unavailable; redacts unknown errors', async () => {
    const errors: [Error, number][] = [
      [new z.ZodError([{ code: 'custom', path: [], message: 'secret input' }]), 400],
      [new ForbiddenException('private identity'), 403],
      [new ConflictException('private lease'), 409],
      [new ServiceUnavailableException('private endpoint'), 503],
      [new Error('private credential'), 500],
    ];
    for (const [error, code] of errors) {
      const { controller, methods } = setup();
      methods.claim.mockRejectedValueOnce(error);
      try {
        await controller.claim({ tenantId: identity.tenantId, internalToken: await token() });
        throw new Error('expected refusal');
      } catch (caught) {
        expect(caught).toBeInstanceOf(RpcException);
        const reply = (caught as RpcException).getError();
        expect(reply).toMatchObject({ statusCode: code });
        expect(JSON.stringify(reply)).not.toMatch(/private|secret/);
      }
    }
  });

  it('preserves only allowlisted numeric dependency statuses without forwarding private messages', async () => {
    for (const status of [400, 403, 404, 409, 429, 503, 302, '403']) {
      const { controller, methods } = setup();
      methods.claim.mockRejectedValueOnce({
        statusCode: status,
        message: 'private authority details',
      });
      try {
        await controller.claim({ tenantId: identity.tenantId, internalToken: await token() });
        throw new Error('expected refusal');
      } catch (error) {
        expect((error as RpcException).getError()).toMatchObject({
          statusCode: typeof status === 'number' && status >= 400 ? status : 500,
        });
        expect(JSON.stringify((error as RpcException).getError())).not.toContain('private');
      }
    }
  });
});
