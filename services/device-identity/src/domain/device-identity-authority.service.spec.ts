import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto';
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
    bundle: async () => ({
      caCertificatePem: 'certificate',
      caCertificateFingerprint: 'fingerprint',
      issuer: 'issuer',
    }),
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

  assert.deepEqual(calls, ['topology', 'iam', 'token']);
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

test('certificate rotation requests publisher teardown after issuing the replacement', async () => {
  const calls: string[] = [];
  const store = {
    requireDevice: async () => ({
      deviceId: 'device-a',
      cameras: [{ cameraId: 'cam-a', agentId: 'agent-a' }],
    }),
    getActiveCertificate: async () => ({ serial: 'old-cert' }),
    revokeActiveCertificate: async () => {
      calls.push('revoke');
      return {};
    },
    insertCertificate: async () => {
      calls.push('issue');
    },
    upsertDevice: async () => ({}),
  };
  const ca = {
    issue: async () => ({
      serial: 'new-cert',
      publicKeyFingerprint: 'fingerprint',
      certificatePem: 'certificate',
    }),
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
  assert.deepEqual(calls, ['revoke', 'issue', 'signaling']);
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

/**
 * The connector verifies a direct-read ticket with the key it was handed at enrolment, so the
 * `kid` device-identity publishes must be the one api-gateway stamps into the ticket header. The
 * expectation below re-derives it from the raw JWK rather than from the implementation, which is
 * what makes this a parity check and not a restatement.
 */
function streamTicketKeyPair() {
  const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicKeyPem = publicKey.export({ format: 'pem', type: 'spki' }) as string;
  const jwk = createPublicKey(publicKeyPem).export({ format: 'jwk' }) as Record<string, unknown>;
  return {
    publicKeyPem,
    jwk,
    kid: createHash('sha256').update(JSON.stringify(jwk)).digest('hex').slice(0, 16),
  };
}

function enrollingDeviceAuthority() {
  const store = {
    requireDevice: async () => ({
      deviceId: 'device-a',
      agents: ['agent-a'],
      cameras: [
        { cameraId: 'cam-a', agentId: 'agent-a' },
        { cameraId: 'cam-b', agentId: 'agent-b' },
      ],
    }),
    getActiveCertificate: async () => null,
    insertCertificate: async () => undefined,
    upsertDevice: async () => ({}),
  };
  const ca = {
    issue: async () => ({
      serial: 'cert-a',
      publicKeyFingerprint: 'fingerprint',
      certificatePem: 'certificate',
      validTo: '2027-01-01T00:00:00.000Z',
    }),
  };
  return new DeviceIdentityAuthorityService(
    store as never,
    ca as never,
    {} as never,
    {} as never,
    { reconcile: async () => ({}), delete: async () => ({ data: {} }) } as never,
  );
}

async function withStreamTicketKey<T>(value: string | undefined, run: () => Promise<T>) {
  const previous = process.env.STREAM_TICKET_JWT_PUBLIC_KEY_PEM;
  if (value === undefined) delete process.env.STREAM_TICKET_JWT_PUBLIC_KEY_PEM;
  else process.env.STREAM_TICKET_JWT_PUBLIC_KEY_PEM = value;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env.STREAM_TICKET_JWT_PUBLIC_KEY_PEM;
    else process.env.STREAM_TICKET_JWT_PUBLIC_KEY_PEM = previous;
  }
}

test('device enrolment carries the ticket verification key, audience and expiry, public half only', async () => {
  const key = streamTicketKeyPair();
  const service = enrollingDeviceAuthority();

  const issued = await withStreamTicketKey(key.publicKeyPem, () =>
    service.rotateDeviceCertificate('tenant-a', { deviceId: 'device-a', csr: 'csr' }, 'device-a'),
  );

  const jwks = (issued.data as Record<string, unknown>).streamTicketJwks as {
    keys: Array<Record<string, unknown>>;
    notAfter: string;
    audience: string[];
  };
  assert.equal(jwks.keys.length, 1);
  assert.equal(jwks.keys[0].kid, key.kid);
  assert.equal(jwks.keys[0].alg, 'RS256');
  assert.equal(jwks.keys[0].n, key.jwk.n);
  assert.deepEqual(jwks.notAfter, '2027-01-01T00:00:00.000Z');
  assert.deepEqual(jwks.audience, [
    'mediamtx-read-direct:tenant-a:agent-a',
    'mediamtx-read-direct:tenant-a:agent-b',
  ]);
  for (const secretField of ['d', 'p', 'q', 'dp', 'dq', 'qi']) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(jwks.keys[0], secretField),
      false,
      `${secretField} is private RSA material and must never reach the connector`,
    );
  }
});

test('omits the ticket key set entirely when no verification key is configured', async () => {
  const service = enrollingDeviceAuthority();

  const issued = await withStreamTicketKey(undefined, () =>
    service.rotateDeviceCertificate('tenant-a', { deviceId: 'device-a', csr: 'csr' }, 'device-a'),
  );

  assert.equal(
    Object.prototype.hasOwnProperty.call(issued.data, 'streamTicketJwks'),
    false,
    'absence is the fail-closed state; a fabricated key would let the connector trust nothing real',
  );
});

test('refuses ticket signing private key material placed in the public key variable', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const service = enrollingDeviceAuthority();

  await assert.rejects(
    withStreamTicketKey(privateKey.export({ format: 'pem', type: 'pkcs8' }) as string, () =>
      service.rotateDeviceCertificate('tenant-a', { deviceId: 'device-a', csr: 'csr' }, 'device-a'),
    ),
    /private key material is refused/,
  );
});

function revokingServiceClientAuthority() {
  const service = new DeviceIdentityAuthorityService(
    {
      revokeActiveCertificate: async () => ({
        serial: 'cert-a',
        revokedAt: '2026-07-31T00:00:00.000Z',
      }),
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return service;
}

test('service-client revocation asks runtime-config to republish the affected camera policies', async () => {
  const calls: unknown[][] = [];
  const service = revokingServiceClientAuthority();
  Reflect.set(service, 'runtimeConfig', {
    republishForServiceClient: async (...args: unknown[]) => {
      calls.push(args);
      return { ok: true, republishedCameras: 2 };
    },
  });

  const result = await service.serviceClientRevokeActive('tenant-a', 'client-a', 'admin-a');

  assert.deepEqual(calls, [['tenant-a', 'client-a']]);
  assert.deepEqual(result.streamPolicyRepublish, { ok: true, republishedCameras: 2 });
  assert.equal((result.data as Record<string, unknown>).serial, 'cert-a');
});

test('a runtime-config outage is reported on the revocation rather than failing it', async () => {
  const service = revokingServiceClientAuthority();
  Reflect.set(service, 'runtimeConfig', {
    republishForServiceClient: async () => ({ ok: false, reason: 'runtime_config_unreachable' }),
  });

  const result = await service.serviceClientRevokeActive('tenant-a', 'client-a', 'admin-a');

  assert.equal((result.data as Record<string, unknown>).revokedAt, '2026-07-31T00:00:00.000Z');
  assert.deepEqual(result.streamPolicyRepublish, {
    ok: false,
    reason: 'runtime_config_unreachable',
  });
});
