import { ClientProxyFactory } from '@nestjs/microservices';
import { Logger } from '@nestjs/common';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { of, throwError } from 'rxjs';
import { PolicyAuditService, resolvePolicyAuditTlsOptions } from './policy-audit.service';

jest.mock('@nestjs/microservices', () => ({
  ClientProxyFactory: { create: jest.fn() },
  Transport: { TCP: 'tcp' },
}));

describe('PolicyAuditService topology compatibility client', () => {
  const send = jest.fn();
  const close = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'unit-test-token';
    process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
    (ClientProxyFactory.create as jest.Mock).mockReturnValue({ send, close });
    send.mockReturnValue(of({ ok: true }));
  });

  afterEach(() => {
    delete process.env.INTERNAL_SERVICE_TOKEN;
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    delete process.env.INTERNAL_SERVICE_TLS_ENABLED;
    delete process.env.INTERNAL_SERVICE_CA_CERT_FILE;
    delete process.env.POLICY_AUDIT_RPC_ATTEMPTS;
  });

  it('always records through policy-audit-service', async () => {
    const service = new PolicyAuditService();
    await service.record({
      tenantId: 'tenant-a',
      actorId: 'user-1',
      action: 'iam.permission.enforce',
      decision: 'allow',
      requestId: 'req-1',
    });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'policy-audit.record' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'unit-test-token',
        body: expect.objectContaining({
          actorId: 'user-1',
          action: 'iam.permission.enforce',
          decision: 'allow',
        }),
      }),
    );
  });

  it('preserves tenant and action filters for owner reads', async () => {
    send.mockReturnValue(of({ data: [] }));
    const service = new PolicyAuditService();
    await service.listByActions('tenant-a', ['iam.', 'device.'], 25, 'user-1');

    expect(send).toHaveBeenCalledWith(
      { cmd: 'policy-audit.list-by-actions' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        actionPrefixes: ['iam.', 'device.'],
        actorId: 'user-1',
        query: { limit: 25 },
      }),
    );
  });

  it('reconnects and retries after a stale TCP connection closes', async () => {
    process.env.POLICY_AUDIT_RPC_ATTEMPTS = '2';
    const firstSend = jest.fn().mockReturnValue(throwError(() => new Error('Connection closed')));
    const firstClose = jest.fn();
    const secondSend = jest.fn().mockReturnValue(of({ ok: true }));
    (ClientProxyFactory.create as jest.Mock)
      .mockReturnValueOnce({ send: firstSend, close: firstClose })
      .mockReturnValueOnce({ send: secondSend, close: jest.fn() });
    const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const service = new PolicyAuditService();

    await expect(
      service.record({
        tenantId: 'tenant-a',
        actorId: 'user-1',
        action: 'camera.lnpr.update',
        decision: 'allow',
      }),
    ).resolves.toEqual({ ok: true });

    expect(firstClose).toHaveBeenCalledTimes(1);
    expect(ClientProxyFactory.create).toHaveBeenCalledTimes(2);
    expect(secondSend).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      'policy-audit RPC policy-audit.record failed; reconnecting before retry 2/2',
    );
  });

  it('uses the mounted internal CA for the policy-audit TLS transport', () => {
    const directory = mkdtempSync(join(tmpdir(), 'topology-policy-audit-tls-'));
    const caPath = join(directory, 'internal-http-ca.crt');
    writeFileSync(caPath, 'test-ca');

    try {
      expect(
        resolvePolicyAuditTlsOptions(
          {
            INTERNAL_SERVICE_TLS_ENABLED: 'true',
            INTERNAL_SERVICE_CA_CERT_FILE: caPath,
          },
          'policy-audit-service',
        ),
      ).toEqual({
        ca: [Buffer.from('test-ca')],
        minVersion: 'TLSv1.2',
        rejectUnauthorized: true,
        servername: 'policy-audit-service',
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('fails closed when TLS is enabled without a readable CA', () => {
    expect(() =>
      resolvePolicyAuditTlsOptions({
        INTERNAL_SERVICE_TLS_ENABLED: 'true',
        INTERNAL_SERVICE_CA_CERT_FILE: 'missing-policy-audit-ca.crt',
      }),
    ).toThrow('policy-audit CA certificate is missing or unreadable');
  });

  it('has no traffic-switch fallback and fails closed without service credentials', async () => {
    delete process.env.INTERNAL_SERVICE_TOKEN;
    process.env.POLICY_AUDIT_TRAFFIC_SWITCHED = 'false';
    const service = new PolicyAuditService();

    await expect(service.list('tenant-a')).rejects.toThrow(
      'INTERNAL_SERVICE_TOKEN is required for policy-audit service calls.',
    );
    expect(send).not.toHaveBeenCalled();
    delete process.env.POLICY_AUDIT_TRAFFIC_SWITCHED;
  });
});
