import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { ServiceUnavailableException } from '@nestjs/common';
import { streamTicketJwk } from '@veyviz/contracts/dist/direct-feed-ticket';
import { DeviceIdentityAuthorityService } from './device-identity-authority.service';

function setPublisherControl(
  service: DeviceIdentityAuthorityService,
  control: Record<string, unknown>,
) {
  Reflect.set(service, 'publisherControl', control);
}

test('device enrollment atomically schedules the tenant runtime projection', async () => {
  const calls: unknown[][] = [];
  const iamCalls: unknown[][] = [];
  const store = {
    getDevice: async () => null,
    upsertDeviceAndScheduleRuntimeProjection: async (...args: unknown[]) => {
      calls.push(args);
      return { tenantId: args[0], deviceId: args[1] };
    },
  };
  const service = new DeviceIdentityAuthorityService(
    store as never,
    {} as never,
    {} as never,
    {} as never,
    {
      reconcile: async (...args: unknown[]) => {
        iamCalls.push(args);
        return {};
      },
      delete: async () => ({ data: { deletedBindings: 1 } }),
    } as never,
  );

  await service.deviceEnroll('tenant-a', { deviceId: 'device-a' }, 'admin-a');

  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'tenant-a');
  assert.equal(calls[0][1], 'device-a');
  assert.equal(calls[0][3], 'device_identity.device_enrolled.v1');
  assert.deepEqual(iamCalls, [['tenant-a', 'device-a', true]]);
});

test('service-client registry returns its server-owned topology-sync association version', async () => {
  const service = new DeviceIdentityAuthorityService(
    {
      requireServiceClient: async () => ({
        tenantId: 'tenant-a',
        clientId: 'sync-client-a',
        requestedPurposes: ['topology_sync'],
        adminStatus: 'active',
        topologySyncAssociationVersion: 12,
      }),
      getActiveCertificate: async () => null,
      listCertificates: async () => [],
    } as never,
    {} as never,
    {} as never,
    { isWatchlistSyncEnabled: async () => false } as never,
    {} as never,
  );

  const result = await service.serviceClientGet('tenant-a', 'sync-client-a');
  const data = result.data as Record<string, unknown>;
  assert.deepEqual(data.topologySyncAssociation, {
    tenantId: 'tenant-a',
    serviceClientId: 'sync-client-a',
    associationVersion: 12,
    enabled: true,
  });
  assert.equal('topologySyncAssociationVersion' in data, false);
});

test('service-client creation initializes its topology-sync association revision', async () => {
  let saved: Record<string, unknown> | undefined;
  const service = new DeviceIdentityAuthorityService(
    {
      createServiceClient: async (
        _tenantId: string,
        _clientId: string,
        document: Record<string, unknown>,
      ) => {
        saved = document;
        return document;
      },
      requireServiceClient: async () => saved,
      getActiveCertificate: async () => null,
      listCertificates: async () => [],
    } as never,
    {} as never,
    {} as never,
    { isWatchlistSyncEnabled: async () => false } as never,
    {} as never,
  );

  const result = await service.serviceClientCreate(
    'tenant-a',
    {
      clientId: 'sync-client-a',
      displayName: 'Topology worker',
      requestedPurposes: ['topology_sync'],
    },
    'admin-a',
  );

  assert.equal(saved?.topologySyncAssociationVersion, 1);
  assert.deepEqual((result.data as Record<string, unknown>).topologySyncAssociation, {
    tenantId: 'tenant-a',
    serviceClientId: 'sync-client-a',
    associationVersion: 1,
    enabled: true,
  });
});

test('service-client sync association is disabled when access is inactive', async () => {
  const service = new DeviceIdentityAuthorityService(
    {
      requireServiceClient: async () => ({
        tenantId: 'tenant-a',
        clientId: 'sync-client-a',
        requestedPurposes: ['topology_sync'],
        adminStatus: 'bootstrap_blocked',
        topologySyncAssociationVersion: 4,
      }),
      getActiveCertificate: async () => null,
      listCertificates: async () => [],
    } as never,
    {} as never,
    {} as never,
    { isWatchlistSyncEnabled: async () => false } as never,
    {} as never,
  );

  const result = await service.serviceClientGet('tenant-a', 'sync-client-a');
  assert.deepEqual((result.data as Record<string, unknown>).topologySyncAssociation, {
    tenantId: 'tenant-a',
    serviceClientId: 'sync-client-a',
    associationVersion: 4,
    enabled: false,
  });
});

test('mapping replacement validates topology then atomically schedules the tenant projection', async () => {
  const calls: unknown[][] = [];
  const mappedDevice = {
    tenantId: 'tenant-a',
    deviceId: 'device-a',
    agents: ['agent-a'],
    cameras: [{ cameraId: 'cam-01', agentId: 'agent-a' }],
  };
  const store = {
    requireDevice: async () => mappedDevice,
    listDevices: async () => [],
    upsertDeviceAndScheduleRuntimeProjection: async (...args: unknown[]) => {
      calls.push(args);
      return mappedDevice;
    },
  };
  const topology = { validateMappings: async () => ({ valid: true }) };
  const service = new DeviceIdentityAuthorityService(
    store as never,
    {} as never,
    topology as never,
    {} as never,
    {
      reconcile: async () => ({}),
      delete: async () => ({ data: { deletedBindings: 1 } }),
    } as never,
  );

  await service.mappingsReplace(
    'tenant-a',
    'device-a',
    {
      agents: ['agent-a'],
      cameras: [{ cameraId: 'cam-01', agentId: 'agent-a' }],
    },
    'admin-a',
  );

  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'tenant-a');
  assert.equal(calls[0][1], 'device-a');
  assert.equal(calls[0][3], 'device_identity.mappings_replaced.v1');
});

test('reconciles device runtime IAM before issuing a one-time enrollment token', async () => {
  const calls: string[] = [];
  const store = {
    requireDevice: async () => ({
      deviceId: 'device-a',
      status: 'active',
      agents: ['agent-a'],
      cameras: [{ cameraId: 'cam-a', agentId: 'agent-a' }],
    }),
    getActiveCertificate: async () => null,
    putBootstrapToken: async () => void calls.push('token'),
  };
  const ca = {
    bundle: async () => {
      calls.push('ca');
      return {
        caCertificatePem: 'certificate',
        caCertificateFingerprint: 'fingerprint',
        issuer: 'issuer',
      };
    },
  };
  const topology = {
    validateMappings: async () => void calls.push('topology'),
  };
  const iam = {
    reconcile: async () => void calls.push('iam'),
  };
  const service = new DeviceIdentityAuthorityService(
    store as never,
    ca as never,
    topology as never,
    {} as never,
    iam as never,
  );

  await service.issueDeviceBootstrapToken(
    'tenant-a',
    { deviceId: 'device-a', ttlMinutes: 60 },
    'admin-a',
  );

  // The CA is read before the token is stored, because storing deletes whatever
  // unused token the device already had.
  assert.deepEqual(calls, ['topology', 'iam', 'ca', 'token']);
});

test('a bootstrap token is not minted, and the old one not destroyed, when the CA is unusable', async () => {
  // putBootstrapToken deletes the subject's unused token before inserting the new
  // one. Running it before the CA is known good destroyed a token an operator may
  // still have been holding, and left an undisclosed hash in its place — the
  // caller never sees the replacement, because the CA read is what fails.
  for (const kind of ['device', 'service_client'] as const) {
    const writes: string[] = [];
    const store = {
      requireDevice: async () => ({
        deviceId: 'device-a',
        status: 'active',
        agents: ['agent-a'],
        cameras: [{ cameraId: 'cam-a', agentId: 'agent-a' }],
      }),
      requireServiceClient: async () => ({
        clientId: 'client-a',
        requestedPurposes: ['runtime'],
      }),
      getActiveCertificate: async () => null,
      putBootstrapToken: async () => void writes.push('putBootstrapToken'),
      updateServiceClient: async () => void writes.push('updateServiceClient'),
    };
    const service = new DeviceIdentityAuthorityService(
      store as never,
      {
        bundle: async () => {
          throw new ServiceUnavailableException('certificate authority is unavailable');
        },
      } as never,
      { validateMappings: async () => ({}) } as never,
      {} as never,
      { reconcile: async () => ({}) } as never,
    );

    const call =
      kind === 'device'
        ? service.issueDeviceBootstrapToken('tenant-a', { deviceId: 'device-a' }, 'admin-a')
        : service.issueServiceClientBootstrapToken('tenant-a', { clientId: 'client-a' }, 'admin-a');

    await assert.rejects(call, (error: unknown) => {
      assert.ok(error instanceof ServiceUnavailableException, `${kind} threw ${error}`);
      return true;
    });
    assert.deepEqual(writes, [], `${kind} wrote bootstrap state after the CA failed`);
  }
});

test('restores the consumed enrollment token when IAM reconciliation fails closed', async () => {
  const calls: string[] = [];
  const store = {
    consumeBootstrapTokenBySubject: async () => 'tenant-a',
    requireDevice: async () => ({ deviceId: 'device-a', status: 'active' }),
    restoreBootstrapToken: async () => void calls.push('restore-token'),
    getActiveCertificate: async () => null,
  };
  const service = new DeviceIdentityAuthorityService(
    store as never,
    { issue: async () => void calls.push('certificate-issued') } as never,
    {} as never,
    {} as never,
    {
      reconcile: async () => {
        calls.push('iam');
        throw new Error('iam unavailable');
      },
    } as never,
  );

  await assert.rejects(
    () =>
      service.bootstrapDeviceCertificate(
        { deviceId: 'device-a', bootstrapToken: 'one-time-token', csr: 'csr' },
        'device-a',
      ),
    /iam unavailable/,
  );
  assert.deepEqual(calls, ['iam', 'restore-token']);
});

test('never resolves a device mapping across tenants', async () => {
  const store = {
    listDevices: async (tenantId: string) =>
      tenantId === 'tenant-a'
        ? [{ deviceId: 'device-a', agents: ['agent-a'], cameras: [] }]
        : [{ deviceId: 'device-b', agents: ['agent-b'], cameras: [] }],
  };
  const service = new DeviceIdentityAuthorityService(
    store as never,
    {} as never,
    {} as never,
    {} as never,
    {
      reconcile: async () => ({}),
      delete: async () => ({ data: { deletedBindings: 1 } }),
    } as never,
  );
  const tenantA = await service.mappingsResolve('tenant-a', 'agent-a');
  const crossTenant = await service.mappingsResolve('tenant-a', 'agent-b');
  assert.deepEqual(tenantA.data, [{ deviceId: 'device-a', status: undefined }]);
  assert.deepEqual(crossTenant.data, []);
});

test('rejects an RTSP stream outside the authenticated device mapping', async () => {
  const store = {
    getActiveCertificate: async () => ({ serial: 'cert-a', validTo: '2099-01-01T00:00:00Z' }),
    requireDevice: async () => ({
      deviceId: 'device-a',
      cameras: [{ cameraId: 'cam-a', agentId: 'agent-a', siteId: 'site-a' }],
    }),
  };
  const service = new DeviceIdentityAuthorityService(
    store as never,
    {} as never,
    {} as never,
    {} as never,
    {
      reconcile: async () => ({}),
      delete: async () => ({ data: { deletedBindings: 1 } }),
    } as never,
  );
  await assert.rejects(
    () =>
      service.authorizeRtspPublish('tenant-a', 'device-a', {
        authenticatedDeviceId: 'device-a',
        streams: [{ cameraId: 'cam-b', agentId: 'agent-a', variant: 'hd_ai' }],
      }),
    /device is not mapped to requested camera/,
  );
});

test('mapping resolution reads beyond the first 500 devices', async () => {
  const store = {
    listDevices: async (_tenantId: string, _limit: number, offset: number) =>
      offset === 0
        ? Array.from({ length: 500 }, (_, index) => ({
            deviceId: `device-${index}`,
            agents: [],
            cameras: [],
          }))
        : offset === 500
          ? [{ deviceId: 'device-500', agents: ['agent-target'], cameras: [] }]
          : [],
  };
  const service = new DeviceIdentityAuthorityService(
    store as never,
    {} as never,
    {} as never,
    {} as never,
    {
      reconcile: async () => ({}),
      delete: async () => ({ data: { deletedBindings: 1 } }),
    } as never,
  );

  const result = await service.mappingsResolve('tenant-a', 'agent-target');

  assert.deepEqual(result.data, [{ deviceId: 'device-500', status: undefined }]);
});

test('enforces device certificate self-identity in the authority', async () => {
  const store = { requireDevice: async () => ({ deviceId: 'device-a' }) };
  const service = new DeviceIdentityAuthorityService(
    store as never,
    {} as never,
    {} as never,
    {} as never,
    {
      reconcile: async () => ({}),
      delete: async () => ({ data: { deletedBindings: 1 } }),
    } as never,
  );

  await assert.rejects(
    () => service.deviceCsr('tenant-a', { deviceId: 'device-a', csr: 'csr' }, 'device-b'),
    /device certificate identity does not match requested deviceId/,
  );
  await assert.rejects(
    () =>
      service.rotateDeviceCertificate('tenant-a', { deviceId: 'device-a', csr: 'csr' }, 'device-b'),
    /device certificate identity does not match requested deviceId/,
  );
  await assert.rejects(
    () =>
      service.authorizeRtspPublish('tenant-a', 'device-a', {
        authenticatedDeviceId: 'device-b',
        streams: [],
      }),
    /device certificate identity does not match requested deviceId/,
  );
});

test('deletes only local identity records and preserves response counters', async () => {
  const calls: string[] = [];
  const store = {
    requireDevice: async () => ({
      deviceId: 'device-a',
      cameras: [{ cameraId: 'cam-a', agentId: 'agent-a' }],
    }),
    deleteDevice: async () => {
      calls.push('identity');
      return {
        deletedDevice: true,
        deletedCertificates: 2,
        deletedBootstrapTokens: 3,
        deletedCertificateRevocations: 4,
      };
    },
  };
  const service = new DeviceIdentityAuthorityService(
    store as never,
    {} as never,
    {} as never,
    {} as never,
    {
      reconcile: async () => ({}),
      delete: async () => ({ data: { deletedBindings: 1 } }),
    } as never,
  );
  setPublisherControl(service, {
    kickPublishers: async (tenantId: string, deviceId: string, paths: string[]) => {
      calls.push('signaling');
      assert.equal(tenantId, 'tenant-a');
      assert.equal(deviceId, 'device-a');
      return { ok: true, kickedPublishers: 0, paths };
    },
  });

  const result = await service.deviceDelete('tenant-a', 'device-a', 'admin-a');

  assert.deepEqual(calls, ['identity', 'signaling']);
  assert.deepEqual(result, {
    data: {
      deviceId: 'device-a',
      deletedDevice: true,
      deletedCertificates: 2,
      deletedBootstrapTokens: 3,
      deletedCertificateRevocations: 4,
      deletedAgentBindings: 0,
      deletedCameraBindings: 0,
      deletedIamBindings: 1,
      deletedIamRolePermissions: 0,
      deletedIamRoles: 0,
    },
    teardown: {
      ok: true,
      kickedPublishers: 0,
      paths: [
        'tenants/tenant-a/agents/agent-a/cam-a/sd',
        'tenants/tenant-a/agents/agent-a/cam-a/hd_hevc',
        'tenants/tenant-a/agents/agent-a/cam-a/hd_ai',
        'tenants/tenant-a/agents/agent-a/cam-a/hd_source',
      ],
    },
  });
});

test('issues tenant-scoped publish tickets through the signaling owner', async () => {
  const calls: Record<string, unknown>[] = [];
  const store = {
    getActiveCertificate: async () => ({ serial: 'cert-a' }),
    requireDevice: async () => ({
      deviceId: 'device-a',
      cameras: [{ cameraId: 'cam-a', agentId: 'agent-a', siteId: 'site-a' }],
    }),
  };
  const service = new DeviceIdentityAuthorityService(
    store as never,
    {} as never,
    {} as never,
    {} as never,
    {
      reconcile: async () => ({}),
      delete: async () => ({ data: { deletedBindings: 1 } }),
    } as never,
  );
  setPublisherControl(service, {
    issueTickets: async (input: Record<string, unknown>) => {
      calls.push(input);
      return { deviceId: 'device-a', streams: [{ token: 'redacted-ticket' }] };
    },
  });

  const result = await service.authorizeRtspPublish('tenant-a', 'device-a', {
    authenticatedDeviceId: 'device-a',
    streams: [{ cameraId: 'cam-a', agentId: 'agent-a', variant: 'hd_ai' }],
  });

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    tenantId: 'tenant-a',
    deviceId: 'device-a',
    streams: [
      {
        tenantId: 'tenant-a',
        deviceId: 'device-a',
        siteId: 'site-a',
        agentId: 'agent-a',
        cameraId: 'cam-a',
        variant: 'hd_ai',
        path: 'tenants/tenant-a/agents/agent-a/cam-a/hd_ai',
      },
    ],
  });
  assert.deepEqual(result.data, {
    deviceId: 'device-a',
    streams: [{ token: 'redacted-ticket' }],
  });
});

test('revoke requests publisher teardown owner-side and tolerates control failure', async () => {
  const store = {
    requireDevice: async () => ({
      deviceId: 'device-a',
      cameras: [{ cameraId: 'cam-a', agentId: 'agent-a' }],
    }),
    revokeActiveCertificate: async () => ({
      serial: 'cert-a',
      revokedAt: '2026-07-11T00:00:00.000Z',
    }),
  };
  const service = new DeviceIdentityAuthorityService(
    store as never,
    {} as never,
    {} as never,
    {} as never,
    {
      reconcile: async () => ({}),
      delete: async () => ({ data: { deletedBindings: 1 } }),
    } as never,
  );
  setPublisherControl(service, {
    kickPublishers: async () => {
      throw new Error('offline');
    },
  });

  const result = await service.deviceRevokeActive('tenant-a', 'device-a', 'admin-a');
  assert.deepEqual(result.teardown, {
    ok: false,
    kickedPublishers: 0,
    paths: [
      'tenants/tenant-a/agents/agent-a/cam-a/sd',
      'tenants/tenant-a/agents/agent-a/cam-a/hd_hevc',
      'tenants/tenant-a/agents/agent-a/cam-a/hd_ai',
      'tenants/tenant-a/agents/agent-a/cam-a/hd_source',
    ],
    reason: 'publisher_control_unavailable',
  });
});

test('certificate rotation signs before it revokes, and revokes and records together', async () => {
  // The replacement is signed first, so an unusable CA fails the rotation without
  // taking the device's working certificate with it, and the revoke of the old
  // certificate is the same store call that records the new one — there is no
  // point in between where the device has neither.
  const calls: string[] = [];
  const store = {
    requireDevice: async () => ({
      deviceId: 'device-a',
      cameras: [{ cameraId: 'cam-a', agentId: 'agent-a' }],
    }),
    revokeActiveCertificate: async () => {
      calls.push('revoke-alone');
      return {};
    },
    insertCertificate: async () => {
      calls.push('insert-alone');
    },
    revokeActiveAndInsertCertificate: async (input: Record<string, unknown>) => {
      calls.push(`revoke+insert:${String(input.serial)}:${String(input.reason)}`);
    },
    upsertDevice: async () => ({}),
  };
  const ca = {
    issue: async () => {
      calls.push('sign');
      return {
        serial: 'new-cert',
        publicKeyFingerprint: 'fingerprint',
        certificatePem: 'certificate',
      };
    },
  };
  const service = new DeviceIdentityAuthorityService(
    store as never,
    ca as never,
    {} as never,
    {} as never,
    {
      reconcile: async () => ({}),
      delete: async () => ({ data: { deletedBindings: 1 } }),
    } as never,
  );
  setPublisherControl(service, {
    kickPublishers: async () => {
      calls.push('signaling');
      return { ok: true };
    },
  });

  await service.rotateDeviceCertificate(
    'tenant-a',
    { deviceId: 'device-a', csr: 'csr' },
    'device-a',
  );
  assert.deepEqual(calls, ['sign', 'revoke+insert:new-cert:rotated', 'signaling']);
});

test('a rotation the CA refuses leaves the working certificate alone', async () => {
  // The defect this replaced: revoke ran first, so a mismatched, weak, expired or
  // future-dated authority took a healthy device off the network and then failed
  // to give it anything back. The device could not connect and could not rotate
  // its way out, because rotating is what broke it.
  for (const method of ['rotateDeviceCertificate', 'rotateServiceClientCertificate'] as const) {
    const destructive: string[] = [];
    const store = {
      requireDevice: async () => ({ deviceId: 'device-a', cameras: [] }),
      requireServiceClient: async () => ({ clientId: 'device-a' }),
      revokeActiveCertificate: async () => void destructive.push('revokeActiveCertificate'),
      revokeActiveAndInsertCertificate: async () =>
        void destructive.push('revokeActiveAndInsertCertificate'),
      insertCertificate: async () => void destructive.push('insertCertificate'),
      upsertDevice: async () => ({}),
    };
    const service = new DeviceIdentityAuthorityService(
      store as never,
      {
        issue: async () => {
          throw new ServiceUnavailableException('certificate authority is unavailable');
        },
      } as never,
      {} as never,
      {} as never,
      {
        reconcile: async () => ({}),
        delete: async () => ({ data: { deletedBindings: 1 } }),
      } as never,
    );
    setPublisherControl(service, { kickPublishers: async () => ({ ok: true }) });

    await assert.rejects(
      service[method](
        'tenant-a',
        { deviceId: 'device-a', clientId: 'device-a', csr: 'csr' },
        'device-a',
      ),
      (error: unknown) => {
        assert.ok(error instanceof ServiceUnavailableException, `${method} threw ${error}`);
        return true;
      },
    );
    assert.deepEqual(destructive, [], `${method} touched stored certificates after a CA failure`);
  }
});

/**
 * Mirrors the JSONB store: documents survive a JSON round-trip, so a key set to `undefined`
 * disappears exactly as `JSON.stringify` drops it on the way into Postgres.
 */
function serviceClientRegistry() {
  const documents = new Map<string, Record<string, unknown>>();
  const persist = (clientId: string, document: Record<string, unknown>) => {
    documents.set(clientId, JSON.parse(JSON.stringify(document)) as Record<string, unknown>);
  };
  return {
    documents,
    store: {
      createServiceClient: async (
        _tenantId: string,
        clientId: string,
        document: Record<string, unknown>,
      ) => {
        persist(clientId, document);
        return document;
      },
      updateServiceClient: async (
        tenantId: string,
        clientId: string,
        patch: Record<string, unknown>,
      ) => {
        persist(clientId, {
          ...(documents.get(clientId) ?? {}),
          ...patch,
          tenantId,
          clientId,
        });
      },
      requireServiceClient: async (_tenantId: string, clientId: string) =>
        documents.get(clientId) ?? {},
      getActiveCertificate: async () => null,
      listCertificates: async () => [],
    },
    integrations: { isWatchlistSyncEnabled: async () => false },
  };
}

/** The response projection spreads the stored JSONB document, so it has no static shape. */
function tailnetAddressOf(response: { data: object }) {
  return (response.data as Record<string, unknown>).tailnetAddress;
}

function serviceClientAuthority(registry: ReturnType<typeof serviceClientRegistry>) {
  return new DeviceIdentityAuthorityService(
    registry.store as never,
    {} as never,
    {} as never,
    registry.integrations as never,
    {} as never,
  );
}

test('records a CGNAT tailnet address on the service-client registration', async () => {
  const registry = serviceClientRegistry();
  const service = serviceClientAuthority(registry);

  const created = await service.serviceClientCreate(
    'tenant-a',
    { clientId: 'client-a', displayName: 'Vendor AI', tailnetAddress: ' 100.101.1.7 ' },
    'admin-a',
  );

  assert.equal(tailnetAddressOf(created), '100.101.1.7');
  assert.equal(registry.documents.get('client-a')?.tailnetAddress, '100.101.1.7');
});

test('refuses a service-client tailnet address outside the CGNAT range', async () => {
  const registry = serviceClientRegistry();
  const service = serviceClientAuthority(registry);

  for (const tailnetAddress of ['10.0.0.5', '100.128.0.1', '0.0.0.0', 'fd7a:115c::1', '100.64.1']) {
    await assert.rejects(
      service.serviceClientCreate(
        'tenant-a',
        { clientId: 'client-a', displayName: 'Vendor AI', tailnetAddress },
        'admin-a',
      ),
      /100\.64\.0\.0\/10/,
      `expected ${tailnetAddress} to be rejected as a non-tailnet peer`,
    );
  }

  assert.equal(registry.documents.size, 0);
});

test('carries the tailnet address forward on unrelated edits and clears it only when submitted empty', async () => {
  const registry = serviceClientRegistry();
  const service = serviceClientAuthority(registry);
  await service.serviceClientCreate(
    'tenant-a',
    { clientId: 'client-a', displayName: 'Vendor AI', tailnetAddress: '100.101.1.7' },
    'admin-a',
  );

  const renamed = await service.serviceClientUpdate(
    'tenant-a',
    'client-a',
    { displayName: 'Vendor AI Prod' },
    'admin-a',
  );
  assert.equal(tailnetAddressOf(renamed), '100.101.1.7');

  const revoked = await service.serviceClientUpdate(
    'tenant-a',
    'client-a',
    { tailnetAddress: '' },
    'admin-a',
  );
  assert.equal(tailnetAddressOf(revoked), undefined);
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      registry.documents.get('client-a') ?? {},
      'tailnetAddress',
    ),
    false,
  );
});

function certificateAuthority(deviceId: string) {
  const documents = new Map<string, Record<string, unknown>>([
    [
      deviceId,
      {
        tenantId: 'kgf-studio',
        deviceId,
        agents: ['kgf-studio-hq-floor1'],
        cameras: [{ cameraId: 'cam-01', agentId: 'kgf-studio-hq-floor2' }],
      },
    ],
  ]);
  const store = {
    requireDevice: async (_tenantId: string, id: string) => documents.get(id) ?? {},
    getActiveCertificate: async () => null,
    insertCertificate: async () => undefined,
    revokeActiveAndInsertCertificate: async () => undefined,
    upsertDevice: async () => undefined,
  };
  const ca = {
    issue: async () => ({
      serial: '01',
      certificatePem: 'cert',
      publicKeyFingerprint: 'fp',
      validFrom: '2026-01-01T00:00:00.000Z',
      validTo: '2026-04-01T00:00:00.000Z',
    }),
  };
  return new DeviceIdentityAuthorityService(
    store as never,
    ca as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

function streamTicketJwksOf(response: { data: object }) {
  return (response.data as Record<string, unknown>).streamTicketJwks as
    | { keys: Array<Record<string, unknown>>; audience: string[]; notAfter: string }
    | undefined;
}

// Any public key will do here; that this one is derived the same way the courier derives it is
// asserted in `stream-ticket-jwks.spec.ts` against the committed fixture.
const verificationKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .publicKey.export({ format: 'pem', type: 'spki' })
  .toString();

async function withVerificationKey<T>(pem: string | undefined, run: () => Promise<T>) {
  const previous = process.env.RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM;
  const set = (value: string | undefined) => {
    if (value === undefined) delete process.env.RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM;
    else process.env.RTSP_PUBLISH_JWT_PUBLIC_KEY_PEM = value;
  };
  set(pem);
  try {
    return await run();
  } finally {
    set(previous);
  }
}

test('a device certificate carries the ticket verification key, its audiences and its expiry', async () => {
  const jwks = await withVerificationKey(verificationKeyPem, async () =>
    streamTicketJwksOf(
      await certificateAuthority('device-a').deviceCsr(
        'kgf-studio',
        { deviceId: 'device-a', csr: 'csr' },
        'device-a',
      ),
    ),
  );
  assert.ok(jwks, 'expected the certificate response to carry streamTicketJwks');
  assert.deepEqual(jwks.keys, [streamTicketJwk(verificationKeyPem)]);
  // Both the agent mappings and the agents behind camera mappings, because a ticket is minted
  // per agent and a camera's agent is as real an audience as a directly mapped one.
  assert.deepEqual(jwks.audience, [
    'mediamtx-read-direct:kgf-studio:kgf-studio-hq-floor1',
    'mediamtx-read-direct:kgf-studio:kgf-studio-hq-floor2',
  ]);
  assert.equal(jwks.notAfter, '2026-04-01T00:00:00.000Z');
});

test('certificate rotation reships the key, so the connector refreshes it on the call it already makes', async () => {
  // The connector re-enrols nowhere and polls no key endpoint; `identity.py::_rotate` is the one
  // authenticated call it repeats. If rotation dropped the block, a connector would keep a key it
  // could never refresh.
  const jwks = await withVerificationKey(verificationKeyPem, async () =>
    streamTicketJwksOf(
      await certificateAuthority('device-a').rotateDeviceCertificate(
        'kgf-studio',
        { deviceId: 'device-a', csr: 'csr' },
        'device-a',
      ),
    ),
  );
  assert.ok(jwks, 'expected the rotation response to carry streamTicketJwks');
  assert.deepEqual(jwks.keys, [streamTicketJwk(verificationKeyPem)]);
  assert.equal(jwks.notAfter, '2026-04-01T00:00:00.000Z');
});

test('no configured key omits the block entirely rather than shipping an empty one', async () => {
  const issued = await withVerificationKey(undefined, () =>
    certificateAuthority('device-a').deviceCsr(
      'kgf-studio',
      { deviceId: 'device-a', csr: 'csr' },
      'device-a',
    ),
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(issued.data, 'streamTicketJwks'),
    false,
    'an unset key must omit the field, leaving the connector unable to verify anything',
  );
});
