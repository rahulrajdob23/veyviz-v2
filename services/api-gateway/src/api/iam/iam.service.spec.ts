jest.mock('@nestjs/microservices', () => ({
  ClientProxyFactory: { create: jest.fn(() => ({ send: jest.fn() })) },
  Transport: { TCP: 'TCP' },
}));

import { ClientProxyFactory } from '@nestjs/microservices';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { of, throwError } from 'rxjs';
import { IamService } from './iam.service';

describe('IamService owner routing contract', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      INTERNAL_SERVICE_TOKEN: 'internal-token',
      IAM_INTERNAL_SERVICE_TOKEN: 'internal-token',
      IAM_SERVICE_HOST: 'iam.internal',
      IAM_SERVICE_PORT: '7013',
      POLICY_AUDIT_SERVICE_HOST: 'policy-audit.internal',
      POLICY_AUDIT_SERVICE_PORT: '7011',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  function clients() {
    const service = new IamService();
    return {
      service,
      iam: (ClientProxyFactory.create as jest.Mock).mock.results[0].value,
      audit: (ClientProxyFactory.create as jest.Mock).mock.results[1].value,
    };
  }

  it('routes catalog mutations to IAM without applying gateway feature flags', async () => {
    process.env.IAM_CATALOG_MUTATION_ENABLED = 'false';
    const { service, iam } = clients();
    iam.send.mockReturnValue(of({ key: 'camera.streams.read' }));

    await service.upsertPermission('platform', 'admin-1', {
      key: 'camera.streams.read',
    });

    expect(iam.send).toHaveBeenCalledWith(
      { cmd: 'iam.permissions.upsert' },
      {
        tenantId: 'platform',
        actorId: 'admin-1',
        body: { key: 'camera.streams.read' },
        internalToken: 'internal-token',
      },
    );
  });

  it('delegates the complete bootstrap workflow to one IAM owner command', async () => {
    const { service, iam } = clients();
    const input = {
      tenantId: 'tenant-a',
      actorId: 'admin-1',
      permissions: [{ key: 'camera.streams.read' }],
      roles: [{ id: 'viewer', name: 'viewer' }],
      bindings: [{ id: 'binding-1', principalId: 'user-1' }],
    };
    iam.send.mockReturnValue(
      of({ ok: true, permissions: 0, roles: 1, bindings: 1 }),
    );

    await service.bootstrapDemoAccess(input);

    expect(iam.send).toHaveBeenCalledWith(
      { cmd: 'iam.demo-access.bootstrap' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        actorId: 'admin-1',
        body: input,
        internalToken: 'internal-token',
      }),
    );
  });

  it('routes Keycloak administration through IAM owner commands', async () => {
    const { service, iam } = clients();
    iam.send.mockReturnValue(of({ success: true }));

    await service.listUserSessions('tenant-a', 'user-1');
    await service.logoutOwnSessions(
      'tenant-a',
      'user-1',
      'others',
      'session-1',
    );
    await service.disableUser('tenant-a', 'user-1');
    await service.deleteUser('tenant-a', 'user-1');

    expect(iam.send.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      { cmd: 'iam.user-sessions.list' },
      { cmd: 'iam.user-sessions.logout-own' },
      { cmd: 'iam.users.disable' },
      { cmd: 'iam.users.delete' },
    ]);
    for (const call of iam.send.mock.calls) {
      expect(call[1]).toEqual(
        expect.objectContaining({
          tenantId: 'tenant-a',
          internalToken: 'internal-token',
        }),
      );
    }
  });

  it('routes discovery and translates display-name owner responses', async () => {
    const { service, iam } = clients();
    iam.send
      .mockReturnValueOnce(of({ status: 'none' }))
      .mockReturnValueOnce(of({ displayName: 'alice@example.com' }));

    await service.discoverTenantsByUserEmail('alice@example.com', [
      { realm: 'tenant-a', displayName: 'Tenant A' },
    ]);
    await expect(
      service.resolveUserDisplayName('tenant-a', 'user-1', {
        username: 'alice',
      }),
    ).resolves.toBe('alice@example.com');

    expect(iam.send).toHaveBeenNthCalledWith(
      1,
      { cmd: 'iam.users.discover-tenants-by-email' },
      expect.objectContaining({ internalToken: 'internal-token' }),
    );
    expect(iam.send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'iam.users.display-name.resolve' },
      expect.objectContaining({ tenantId: 'tenant-a' }),
    );
  });

  it('preserves Policy Audit routing and IAM RPC error translation', async () => {
    const { service, iam, audit } = clients();
    audit.send.mockReturnValue(of({ data: [] }));
    iam.send.mockReturnValue(
      throwError(() => ({
        statusCode: 403,
        message: 'catalog mutation disabled',
      })),
    );

    await expect(service.listAudit('tenant-a', 20)).resolves.toEqual({
      data: [],
    });
    await expect(
      service.upsertPermission('tenant-a', 'admin-1', {
        key: 'camera.streams.read',
      }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('reads the Policy Audit token from the production file mount', async () => {
    const directory = mkdtempSync(
      join(tmpdir(), 'gateway-policy-audit-token-'),
    );
    const tokenFile = join(directory, 'INTERNAL_SERVICE_TOKEN');
    writeFileSync(tokenFile, 'file-backed-token');
    delete process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN_FILE = tokenFile;

    try {
      const { service, audit } = clients();
      audit.send.mockReturnValue(of({ data: [] }));

      await expect(service.listAudit('tenant-a', 20)).resolves.toEqual({
        data: [],
      });
      expect(audit.send).toHaveBeenCalledWith(
        { cmd: 'policy-audit.list' },
        expect.objectContaining({
          tenantId: 'tenant-a',
          internalToken: 'file-backed-token',
        }),
      );
    } finally {
      delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
