import { DevicesService } from './devices.service';

const execResult = <T>(value: T) => ({
  exec: jest.fn().mockResolvedValue(value),
});

const leanExecResult = <T>(value: T) => ({
  lean: jest.fn().mockReturnValue(execResult(value)),
});

const sortLeanExecResult = <T>(value: T) => ({
  sort: jest.fn().mockReturnValue(leanExecResult(value)),
});

describe('DevicesService bootstrap token recovery', () => {
  it('issues a bootstrap token for a device mapped only at agent scope', async () => {
    const deviceModel = {
      findOne: jest.fn().mockReturnValue(
        leanExecResult({
          tenantId: 'tenant-1',
          deviceId: 'agent-device',
          status: 'active',
        }),
      ),
    };
    const deviceAgentBindingModel = {
      find: jest.fn().mockReturnValue(
        sortLeanExecResult([
          {
            tenantId: 'tenant-1',
            deviceId: 'agent-device',
            agentId: 'full-screen-cinemas-ground',
          },
        ]),
      ),
    };
    const deviceCameraBindingModel = {
      find: jest.fn().mockReturnValue(sortLeanExecResult([])),
    };
    const certModel = {
      findOne: jest.fn().mockReturnValue(sortLeanExecResult(null)),
    };
    const bootstrapTokenModel = {
      updateMany: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
      create: jest.fn().mockResolvedValue({}),
    };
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
    const deviceCa = {
      getAuthorityBundle: jest.fn().mockResolvedValue({
        caCertificatePem: 'mqtt-server-ca',
        caCertificateFingerprint: 'mqtt-server-ca-fingerprint',
        issuer: 'veyviz-prod live-video device CA',
      }),
    };
    const audit = {
      record: jest.fn(),
    };
    const runtimeConfigRefresh = {
      requestAclRefreshAndWait: jest.fn().mockResolvedValue(undefined),
    };

    const service = new DevicesService(
      deviceModel as never,
      {} as never,
      {} as never,
      {} as never,
      deviceAgentBindingModel as never,
      deviceCameraBindingModel as never,
      certModel as never,
      {} as never,
      bootstrapTokenModel as never,
      iamPermissionModel as never,
      iamRoleModel as never,
      iamRolePermissionModel as never,
      iamPrincipalBindingModel as never,
      deviceCa as never,
      audit as never,
      runtimeConfigRefresh as never,
    );

    const result = await service.issueBootstrapToken(
      'tenant-1',
      { deviceId: 'agent-device', ttlMinutes: 10 },
      'admin-user',
    );

    expect(result.data).toEqual(
      expect.objectContaining({
        deviceId: 'agent-device',
        ttlMinutes: 10,
        mappedAgents: ['full-screen-cinemas-ground'],
        mappedCameras: [],
        mqttServerCaCertificatePem: 'mqtt-server-ca',
      }),
    );
    expect(bootstrapTokenModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        deviceId: 'agent-device',
        purpose: 'first-cert',
        issuedBy: 'admin-user',
      }),
    );
    expect(runtimeConfigRefresh.requestAclRefreshAndWait).toHaveBeenCalledWith(
      'device.bootstrap-token.issue',
    );
  });

  it('returns separate MQTT server CA fields with issued connector certificates', async () => {
    const validFrom = new Date('2026-03-29T00:00:00Z');
    const validTo = new Date('2027-03-29T00:00:00Z');
    const deviceModel = {
      findOne: jest.fn().mockReturnValue(
        leanExecResult({
          tenantId: 'tenant-1',
          deviceId: 'pi-device',
          status: 'active',
        }),
      ),
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const certModel = {
      findOne: jest.fn().mockReturnValue(sortLeanExecResult(null)),
      create: jest.fn().mockResolvedValue({
        tenantId: 'tenant-1',
        deviceId: 'pi-device',
        serial: 'serial-1',
        issuer: 'Veyviz Device CA',
        validFrom,
        validTo,
        fingerprint: 'fingerprint-1',
        csrFingerprint: 'csr-fingerprint-1',
        publicKeyFingerprint: 'pubkey-fingerprint-1',
        certificatePem: 'leaf-cert',
        certificateChainPem: ['ca-cert'],
      }),
    };
    const bootstrapTokenModel = {
      findOneAndUpdate: jest.fn().mockReturnValue(
        leanExecResult({
          _id: 'token-1',
          tenantId: 'tenant-1',
          deviceId: 'pi-device',
        }),
      ),
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const deviceCa = {
      issueCertificateFromCsr: jest.fn().mockResolvedValue({
        serial: 'serial-1',
        issuer: 'Veyviz Device CA',
        validFrom,
        validTo,
        fingerprint: 'fingerprint-1',
        csrFingerprint: 'csr-fingerprint-1',
        publicKeyFingerprint: 'pubkey-fingerprint-1',
        certificatePem: 'leaf-cert',
        certificateChainPem: ['ca-cert'],
      }),
      getAuthorityBundle: jest.fn().mockResolvedValue({
        caCertificatePem: 'mqtt-server-ca',
        caCertificateFingerprint: 'mqtt-server-ca-fingerprint',
        issuer: 'veyviz-prod live-video device CA',
      }),
    };
    const audit = {
      record: jest.fn(),
    };
    const runtimeConfigRefresh = {
      requestAclRefreshAndWait: jest.fn().mockResolvedValue(undefined),
    };

    const service = new DevicesService(
      deviceModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      certModel as never,
      {} as never,
      bootstrapTokenModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      deviceCa as never,
      audit as never,
      runtimeConfigRefresh as never,
    );

    const result = await service.bootstrapCertificate(
      {
        deviceId: 'pi-device',
        bootstrapToken: 'token-value',
        csr: 'csr-pem',
      },
      'bootstrap',
    );

    expect(result.data.caCertificatePem).toBe('mqtt-server-ca');
    expect(result.data.mqttServerCaCertificatePem).toBe('mqtt-server-ca');
    expect(result.data.mqttServerCaCertificateFingerprint).toBe('mqtt-server-ca-fingerprint');
    expect(result.data.mqttServerCaIssuer).toBe('veyviz-prod live-video device CA');
  });

  it('restores a consumed bootstrap token when issuance fails before any cert is saved', async () => {
    const deviceModel = {
      findOne: jest.fn().mockReturnValue(
        leanExecResult({
          tenantId: 'tenant-1',
          deviceId: 'pi-device',
          status: 'active',
        }),
      ),
    };
    const certModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce(sortLeanExecResult(null))
        .mockReturnValueOnce(sortLeanExecResult(null)),
      create: jest.fn().mockRejectedValue(new Error('mongo write failed')),
    };
    const bootstrapTokenModel = {
      findOneAndUpdate: jest.fn().mockReturnValue(
        leanExecResult({
          _id: 'token-1',
          tenantId: 'tenant-1',
          deviceId: 'pi-device',
        }),
      ),
      updateOne: jest.fn().mockReturnValue(execResult({ acknowledged: true })),
    };
    const deviceCa = {
      issueCertificateFromCsr: jest.fn().mockResolvedValue({
        serial: 'serial-1',
        issuer: 'Veyviz Device CA',
        validFrom: new Date('2026-03-29T00:00:00Z'),
        validTo: new Date('2027-03-29T00:00:00Z'),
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
    const runtimeConfigRefresh = {
      requestAclRefreshAndWait: jest.fn().mockResolvedValue(undefined),
    };

    const service = new DevicesService(
      deviceModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      certModel as never,
      {} as never,
      bootstrapTokenModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      deviceCa as never,
      audit as never,
      runtimeConfigRefresh as never,
    );

    await expect(
      service.bootstrapCertificate(
        {
          deviceId: 'pi-device',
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
});
