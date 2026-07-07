import { ClientProxyFactory } from '@nestjs/microservices';
import { Logger } from '@nestjs/common';
import type { Model } from 'mongoose';
import { of } from 'rxjs';
import { PolicyAuditEntity } from '../models/policy-audit.model';
import { PolicyAuditService } from './policy-audit.service';

jest.mock('@nestjs/microservices', () => ({
  ClientProxyFactory: {
    create: jest.fn(),
  },
  Transport: {
    TCP: 'tcp',
  },
}));

function makePreviousHashQuery(entryHash?: string) {
  return {
    sort: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(entryHash ? { entryHash } : null),
  };
}

type AuditModelMock = Partial<Record<'create' | 'find' | 'findOne', jest.Mock>>;

function createService(auditModel: AuditModelMock) {
  return new PolicyAuditService(auditModel as unknown as Model<PolicyAuditEntity>);
}

describe('PolicyAuditService', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-09T08:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    delete process.env.POLICY_AUDIT_RETENTION_DAYS;
    delete process.env.POLICY_AUDIT_TRAFFIC_SWITCHED;
    delete process.env.INTERNAL_SERVICE_TOKEN;
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  });

  it('persists the audit record and emits a structured stdout event for Loki', async () => {
    const create = jest.fn().mockResolvedValue(undefined);
    const auditModel: AuditModelMock = {
      findOne: jest.fn().mockReturnValue(makePreviousHashQuery('prev-hash')),
      create,
    };
    const service = createService(auditModel);
    const stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);

    await service.record({
      tenantId: 'tenant-a',
      actorId: 'user-1',
      action: 'auth.bearer.reject',
      decision: 'deny',
      reason: 'invalid_token',
      context: { path: '/api/cameras', method: 'GET' },
      writeSource: 'api-gateway',
      requestId: 'req-123',
      sourceIp: '203.0.113.9',
      userAgent: 'jest',
    });

    expect(auditModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'user-1',
        action: 'auth.bearer.reject',
        decision: 'deny',
        reason: 'invalid_token',
        context: { path: '/api/cameras', method: 'GET' },
        writeSource: 'api-gateway',
        requestId: 'req-123',
        sourceIp: '203.0.113.9',
        userAgent: 'jest',
        prevHash: 'prev-hash',
        expiresAt: new Date('2027-04-09T08:00:00.000Z'),
      }),
    );

    const createPayload = create.mock.calls[0][0];
    const stdoutLine = stdoutSpy.mock.calls[0]?.[0];
    expect(typeof stdoutLine).toBe('string');
    const parsed = JSON.parse((stdoutLine as string).trim());

    expect(parsed).toMatchObject({
      event: 'security.audit',
      schemaVersion: 1,
      recordedAt: '2026-04-09T08:00:00.000Z',
      expiresAt: '2027-04-09T08:00:00.000Z',
      tenantId: 'tenant-a',
      actorId: 'user-1',
      action: 'auth.bearer.reject',
      decision: 'deny',
      reason: 'invalid_token',
      context: { path: '/api/cameras', method: 'GET' },
      writeSource: 'api-gateway',
      requestId: 'req-123',
      sourceIp: '203.0.113.9',
      userAgent: 'jest',
      prevHash: 'prev-hash',
      entryHash: createPayload.entryHash,
    });
  });

  it('does not fail the audit write if stdout emission fails', async () => {
    const auditModel: AuditModelMock = {
      findOne: jest.fn().mockReturnValue(makePreviousHashQuery()),
      create: jest.fn().mockResolvedValue(undefined),
    };
    const service = createService(auditModel);
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    jest.spyOn(process.stdout, 'write').mockImplementation(() => {
      throw new Error('stdout unavailable');
    });

    await expect(
      service.record({
        tenantId: 'tenant-a',
        actorId: 'user-1',
        action: 'iam.permission.enforce',
        decision: 'allow',
      }),
    ).resolves.toBeUndefined();

    expect(auditModel.create).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('policy audit stdout emit failed: stdout unavailable'),
    );
  });

  it('forwards audit writes to policy-audit-service when traffic switch is enabled', async () => {
    process.env.POLICY_AUDIT_TRAFFIC_SWITCHED = 'true';
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const send = jest.fn().mockReturnValue(of({ ok: true }));
    (ClientProxyFactory.create as jest.Mock).mockReturnValue({ send });
    const auditModel: AuditModelMock = {
      findOne: jest.fn(),
      create: jest.fn(),
    };

    const service = createService(auditModel);
    await service.record({
      tenantId: 'tenant-a',
      actorId: 'user-1',
      action: 'iam.permission.enforce',
      decision: 'allow',
      requestId: 'req-1',
    });

    expect(auditModel.create).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(
      { cmd: 'policy-audit.record' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
        body: expect.objectContaining({
          actorId: 'user-1',
          action: 'iam.permission.enforce',
          decision: 'allow',
        }),
        requestId: 'req-1',
      }),
    );
  });

  it('forwards audit list reads to policy-audit-service when traffic switch is enabled', async () => {
    process.env.POLICY_AUDIT_TRAFFIC_SWITCHED = 'true';
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    const send = jest.fn().mockReturnValue(of({ data: [] }));
    (ClientProxyFactory.create as jest.Mock).mockReturnValue({ send });
    const auditModel: AuditModelMock = {
      find: jest.fn(),
    };

    const service = createService(auditModel);
    await expect(service.list('tenant-a', 25)).resolves.toEqual({ data: [] });

    expect(auditModel.find).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(
      { cmd: 'policy-audit.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
        query: { limit: 25 },
      }),
    );
  });
});
