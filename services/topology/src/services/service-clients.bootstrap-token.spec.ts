import { ServiceClientsService } from './service-clients.service';

const execResult = <T>(value: T) => ({
  exec: jest.fn().mockResolvedValue(value),
});

const leanExecResult = <T>(value: T) => ({
  lean: jest.fn().mockReturnValue(execResult(value)),
});

const sortLeanExecResult = <T>(value: T) => ({
  sort: jest.fn().mockReturnValue(leanExecResult(value)),
});

describe('ServiceClientsService bootstrap token recovery', () => {
  it('restores a consumed bootstrap token when cert persistence fails before any cert is saved', async () => {
    const certModel = {
      findOne: jest.fn().mockImplementation(() => sortLeanExecResult(null)),
      create: jest.fn().mockRejectedValue(new Error('mongo write failed')),
    };
    const bootstrapTokenModel = {
      findOne: jest.fn().mockReturnValue(sortLeanExecResult(null)),
      findOneAndUpdate: jest.fn().mockReturnValue(
        leanExecResult({
          _id: 'token-1',
          tenantId: 'tenant-a',
          clientId: 'ai-service',
        }),
      ),
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const serviceClientCa = {
      issueCertificateFromCsr: jest.fn().mockResolvedValue({
        serial: 'serial-1',
        issuer: 'Veyviz Service Client CA',
        validFrom: new Date('2026-04-12T00:00:00Z'),
        validTo: new Date('2027-04-12T00:00:00Z'),
        fingerprint: 'fingerprint-1',
        csrFingerprint: 'csr-fingerprint-1',
        publicKeyFingerprint: 'pubkey-fingerprint-1',
        certificatePem: 'leaf-cert',
        certificateChainPem: ['ca-cert'],
      }),
      getAuthorityBundle: jest.fn(),
    };
    const audit = {
      record: jest.fn(),
    };

    const service = new ServiceClientsService(
      {
        findOne: jest.fn().mockReturnValue(
          leanExecResult({
            tenantId: 'tenant-a',
            clientId: 'ai-service',
            displayName: 'AI Service',
            requestedPurposes: ['watchlist_sync'],
            permissionModel: 'legacy_full_runtime_bundle_v1',
            adminStatus: 'active',
          }),
        ),
        findOneAndUpdate: jest.fn().mockReturnValue(leanExecResult(null)),
        updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
        create: jest.fn(),
      } as never,
      certModel as never,
      {
        findOne: jest.fn().mockReturnValue(sortLeanExecResult(null)),
      } as never,
      bootstrapTokenModel as never,
      {
        findOne: jest.fn().mockReturnValue(leanExecResult(null)),
        distinct: jest.fn().mockReturnValue(execResult([])),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      serviceClientCa as never,
      audit as never,
    );

    await expect(
      service.bootstrapCertificate(
        {
          clientId: 'ai-service',
          bootstrapToken: 'token-value',
          csr: 'csr-pem',
        },
        'bootstrap',
      ),
    ).rejects.toThrow('mongo write failed');

    expect(bootstrapTokenModel.updateOne).toHaveBeenCalledWith(
      { _id: 'token-1', issuedSerial: { $exists: false } },
      {
        $unset: {
          consumedAt: '',
          consumedBy: '',
          consumedSourceIp: '',
          consumedUserAgent: '',
        },
      },
    );
  });

  it('seeds topology sync runtime permissions for service clients', async () => {
    const iamPermissionModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const iamRoleModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const iamRolePermissionModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const iamPrincipalBindingModel = {
      exists: jest.fn().mockReturnValue(execResult(null)),
      create: jest.fn().mockResolvedValue({}),
    };

    const service = new ServiceClientsService(
      {
        findOne: jest.fn().mockReturnValue(
          leanExecResult({
            tenantId: 'tenant-a',
            clientId: 'sync-reader',
            displayName: 'Sync Reader',
            requestedPurposes: ['topology_sync'],
            permissionModel: 'scoped_runtime_bundle_v2',
            adminStatus: 'active',
          }),
        ),
        findOneAndUpdate: jest.fn(),
        updateOne: jest.fn(),
        create: jest.fn(),
      } as never,
      {
        findOne: jest.fn().mockReturnValue(sortLeanExecResult(null)),
      } as never,
      {
        findOne: jest.fn(),
        updateOne: jest.fn(),
      } as never,
      {
        findOne: jest.fn().mockReturnValue(sortLeanExecResult(null)),
        findOneAndUpdate: jest.fn(),
        updateOne: jest.fn(),
      } as never,
      {
        findOne: jest.fn().mockReturnValue(leanExecResult(null)),
        distinct: jest.fn().mockReturnValue(execResult([])),
      } as never,
      iamPermissionModel as never,
      iamRoleModel as never,
      {
        ...iamRolePermissionModel,
        deleteMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      } as never,
      iamPrincipalBindingModel as never,
      {
        issueCertificateFromCsr: jest.fn(),
        getAuthorityBundle: jest.fn(),
      } as never,
      {
        record: jest.fn(),
      } as never,
    );

    await service.ensureRuntimePermissionsForClient('tenant-a', 'sync-reader');

    expect(iamPermissionModel.updateOne).toHaveBeenCalledWith(
      { key: 'topology.sync.read' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          key: 'topology.sync.read',
          service: 'topology',
          resource: 'sync',
          action: 'read',
        }),
      }),
      { upsert: true },
    );
    expect(iamRolePermissionModel.updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        roleId: 'service-client.runtime.sync-reader',
        permissionId: 'topology.sync.read',
      },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-a',
          roleId: 'service-client.runtime.sync-reader',
          permissionId: 'topology.sync.read',
        }),
      }),
      { upsert: true },
    );
    expect(iamPrincipalBindingModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalType: 'client',
        principalId: 'sync-reader',
        roleId: 'service-client.runtime.sync-reader',
        scope: 'global',
      }),
    );
  });

  it('seeds AI rule measurement ingest runtime permissions for service clients', async () => {
    const iamPermissionModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const iamRoleModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const iamRolePermissionModel = {
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const iamPrincipalBindingModel = {
      exists: jest.fn().mockReturnValue(execResult(null)),
      create: jest.fn().mockResolvedValue({}),
    };

    const service = new ServiceClientsService(
      {
        findOne: jest.fn().mockReturnValue(
          leanExecResult({
            tenantId: 'tenant-a',
            clientId: 'ai-rule-worker',
            displayName: 'AI Rule Worker',
            requestedPurposes: ['ai_rule_measurements_ingest'],
            permissionModel: 'scoped_runtime_bundle_v2',
            adminStatus: 'active',
          }),
        ),
        findOneAndUpdate: jest.fn(),
        updateOne: jest.fn(),
        create: jest.fn(),
      } as never,
      {
        findOne: jest.fn().mockReturnValue(sortLeanExecResult(null)),
      } as never,
      {
        findOne: jest.fn(),
        updateOne: jest.fn(),
      } as never,
      {
        findOne: jest.fn().mockReturnValue(sortLeanExecResult(null)),
        findOneAndUpdate: jest.fn(),
        updateOne: jest.fn(),
      } as never,
      {
        findOne: jest.fn().mockReturnValue(leanExecResult(null)),
        distinct: jest.fn().mockReturnValue(execResult([])),
      } as never,
      iamPermissionModel as never,
      iamRoleModel as never,
      {
        ...iamRolePermissionModel,
        deleteMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      } as never,
      iamPrincipalBindingModel as never,
      {
        issueCertificateFromCsr: jest.fn(),
        getAuthorityBundle: jest.fn(),
      } as never,
      {
        record: jest.fn(),
      } as never,
    );

    await service.ensureRuntimePermissionsForClient('tenant-a', 'ai-rule-worker');

    expect(iamPermissionModel.updateOne).toHaveBeenCalledWith(
      { key: 'topology.ai_rule_measurements.ingest' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          key: 'topology.ai_rule_measurements.ingest',
          service: 'topology',
          resource: 'ai_rule_measurements',
          action: 'ingest',
        }),
      }),
      { upsert: true },
    );
    expect(iamRolePermissionModel.updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        roleId: 'service-client.runtime.ai-rule-worker',
        permissionId: 'topology.ai_rule_measurements.ingest',
      },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-a',
          roleId: 'service-client.runtime.ai-rule-worker',
          permissionId: 'topology.ai_rule_measurements.ingest',
        }),
      }),
      { upsert: true },
    );
    expect(iamPermissionModel.updateOne).not.toHaveBeenCalledWith(
      { key: 'camera.streams.read' },
      expect.anything(),
      expect.anything(),
    );
    expect(iamRolePermissionModel.updateOne).not.toHaveBeenCalledWith(
      expect.objectContaining({
        permissionId: 'camera.streams.read',
      }),
      expect.anything(),
      expect.anything(),
    );
  });

  it('rejects bootstrap issuance for scoped clients with no capabilities selected', async () => {
    const service = new ServiceClientsService(
      {
        findOne: jest.fn().mockReturnValue(
          leanExecResult({
            tenantId: 'tenant-a',
            clientId: 'scoped-empty',
            displayName: 'Scoped Empty',
            requestedPurposes: [],
            permissionModel: 'scoped_runtime_bundle_v2',
            adminStatus: 'active',
          }),
        ),
        findOneAndUpdate: jest.fn(),
        updateOne: jest.fn(),
        create: jest.fn(),
      } as never,
      {
        findOne: jest.fn().mockReturnValue(sortLeanExecResult(null)),
      } as never,
      {} as never,
      {
        updateMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
        create: jest.fn(),
        findOne: jest.fn().mockReturnValue(sortLeanExecResult(null)),
      } as never,
      {
        findOne: jest.fn().mockReturnValue(leanExecResult(null)),
        distinct: jest.fn().mockReturnValue(execResult([])),
      } as never,
      {
        updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      } as never,
      {
        updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      } as never,
      {
        updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
        deleteMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      } as never,
      {
        exists: jest.fn().mockReturnValue(execResult(null)),
        create: jest.fn().mockResolvedValue({}),
      } as never,
      {
        issueCertificateFromCsr: jest.fn(),
        getAuthorityBundle: jest.fn(),
      } as never,
      {
        record: jest.fn(),
      } as never,
    );

    await expect(
      service.issueBootstrapToken('tenant-a', { clientId: 'scoped-empty' }, 'admin-user'),
    ).rejects.toThrow(
      'scoped service clients must select at least one capability before bootstrap-token issuance',
    );
  });
});
