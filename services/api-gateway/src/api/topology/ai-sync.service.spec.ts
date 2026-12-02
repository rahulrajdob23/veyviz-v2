jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { ForbiddenException, GoneException } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { of, throwError } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { AiSyncService } from './ai-sync.service';

const serviceClient: RequestUser = {
  sub: 'sync-client-a',
  principalType: 'client',
  authnMethod: 'service-client-mtls',
  tenantId: 'tenant-a',
  roles: [],
  permissions: ['topology.sync.read'],
  raw: {},
};
const currentAssociation = {
  tenantId: 'tenant-a',
  serviceClientId: 'sync-client-a',
  associationVersion: 7,
  enabled: true,
};
const registration = {
  tenantId: 'tenant-a',
  clientId: 'sync-client-a',
  requestedPurposes: ['topology_sync'],
  topologySyncAssociation: currentAssociation,
  // No aiWorkerAssignment is present: sync reports have their own server-owned binding.
};
const applied = {
  tenantId: 'tenant-a',
  connectorAgentId: 'agent-a',
  serviceClientId: 'sync-client-a',
  associationVersion: 7,
  family: 'topology' as const,
  revision: 'topology-rev-12',
  cursor: '41',
  status: 'applied' as const,
};
const observation = {
  state: 'ready' as const,
  observedAt: '2026-09-30T10:00:00.000Z',
  staleAfterMs: 60_000,
};
const readiness = {
  association: {
    tenantId: 'tenant-a',
    connectorAgentId: 'agent-a',
    serviceClientId: 'sync-client-a',
    associationVersion: 7,
    enabled: true,
  },
  connector: observation,
  mqttSubscription: observation,
  localRelay: observation,
  aiWorker: observation,
  cameraInput: observation,
  appliedConfiguration: observation,
  result: observation,
  evidence: observation,
  pendingJobs: 0,
  effectiveMode: 'mqtt_wakeup' as const,
};

describe('AI synchronization Gateway', () => {
  const oldIdentityToken = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
  const oldInternalToken = process.env.INTERNAL_SERVICE_TOKEN;
  let identitySend: jest.Mock;
  let topologySend: jest.Mock;

  beforeEach(() => {
    process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN =
      'identity-internal-test';
    process.env.INTERNAL_SERVICE_TOKEN = 'topology-internal-test';
    identitySend = jest.fn().mockReturnValue(of({ data: registration }));
    topologySend = jest
      .fn()
      .mockReturnValue(of({ accepted: true, idempotent: false }));
    (createInternalTcpClient as jest.Mock).mockImplementation(
      ({ hostEnvKeys }) =>
        hostEnvKeys[0].startsWith('DEVICE_IDENTITY')
          ? { send: identitySend, close: jest.fn() }
          : { send: topologySend, close: jest.fn() },
    );
  });
  it('rejects a shared connector alias and a different canonical camera before reading Topology', async () => {
    const peer = { tenantId: 'tenant-a', serviceClientId: 'sync-client-a', certificateFingerprint: 'a'.repeat(64) };
    const user = { ...serviceClient, verifiedClientCertificateFingerprint: peer.certificateFingerprint };
    identitySend.mockReturnValue(of({ data: { peer, mqttClientId: 'scoped-client', expiresAt: '2036-01-01T00:00:00Z',
      routes: [{ tenantId: peer.tenantId, serviceClientId: peer.serviceClientId, family: 'topology',
        scopeRef: 'registry-a', routeVersion: 1 }],
    } }));
    const service = new AiSyncService();
    for (const camera of ['shared-camera-alias', 'registry-b'])
      await expect(service.getCurrentProjection(peer.tenantId, camera, user)).rejects.toThrow(ForbiddenException);
    expect(topologySend).not.toHaveBeenCalled();
    topologySend.mockReturnValue(of({ data: null }));
    await expect(service.getCurrentProjection(peer.tenantId, 'registry-a', user)).resolves.toMatchObject({ data: null });
    expect(topologySend).toHaveBeenCalledWith({ cmd: 'measurement-config-projection.read' },
      expect.objectContaining({ tenantId: peer.tenantId, registryId: 'registry-a', expectedCameraRef: 'registry-a' }));
  });

  it('returns only requested, current-camera readiness context', async () => {
    const peer = { tenantId: 'tenant-a', serviceClientId: 'sync-client-a', certificateFingerprint: 'a'.repeat(64) };
    const user = { ...serviceClient, verifiedClientCertificateFingerprint: peer.certificateFingerprint };
    const route = { tenantId: peer.tenantId, serviceClientId: peer.serviceClientId, family: 'topology',
      scopeRef: 'registry-a', routeVersion: 1 };
    identitySend.mockReturnValue(of({ data: { peer, mqttClientId: 'scoped-client', expiresAt: '2036-01-01T00:00:00Z',
      routes: [route] } }));
    const data = { tenantId: peer.tenantId, siteId: 'site-a', registryId: route.scopeRef, cameraId: 'cam-a',
      calibrationVersion: 4, projectionSeq: 59, projectedAt: '2026-12-02T08:51:07Z', geometries: [], bindings: [], rules: [],
      geometryRevisionIdByMeasurementBindingId: {}, geometryRevisionIdByRuleId: {} };
    const readinessContext = { agentId: 'agent-a', streamVariant: 'hd_ai', topologyCursor: '27' };
    topologySend.mockReturnValue(of({ data, readinessContext }));
    const service = new AiSyncService();
    await expect(service.getCurrentProjection(peer.tenantId, route.scopeRef, user)).resolves.toEqual({ data, route });
    await expect(service.getCurrentProjection(peer.tenantId, route.scopeRef, user, true))
      .resolves.toEqual({ data, route, readinessContext });
    expect(topologySend).toHaveBeenLastCalledWith({ cmd: 'measurement-config-projection.read' },
      expect.objectContaining({ registryId: route.scopeRef, includeReadinessContext: true }));
    topologySend.mockReturnValue(of({ data }));
    await expect(service.getCurrentProjection(peer.tenantId, route.scopeRef, user, true))
      .rejects.toThrow('Managed readiness context is unavailable');
  });

  it('binds HTTPS ACK to the maintained topology agent and rejects the independent job epoch', async () => {
    identitySend.mockReturnValue(of({ data: { ...registration, topologySyncAssociation: {
      ...currentAssociation, connectorAgentId: 'agent-a', associationVersion: 17,
    } } }));
    const service = new AiSyncService();
    await expect(service.acknowledgeApplied('tenant-a', serviceClient, { ...applied, associationVersion: 17 })).resolves.toBeDefined();
    topologySend.mockClear();
    await expect(service.acknowledgeApplied('tenant-a', serviceClient, { ...applied, associationVersion: 17, connectorAgentId: 'wrong-agent' })).rejects.toThrow(ForbiddenException);
    await expect(service.acknowledgeApplied('tenant-a', serviceClient, applied)).rejects.toThrow(ForbiddenException);
    expect(topologySend).not.toHaveBeenCalled();
  });

  afterEach(() => {
    if (oldIdentityToken === undefined)
      delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
    else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = oldIdentityToken;
    if (oldInternalToken === undefined)
      delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = oldInternalToken;
    jest.clearAllMocks();
  });

  it('returns the server-owned association to an authorized sync client', async () => {
    const service = new AiSyncService();

    await expect(
      service.getAssociation('tenant-a', serviceClient),
    ).resolves.toEqual(currentAssociation);
    expect(identitySend).toHaveBeenCalledWith(
      { cmd: 'service-client.registry.get' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        clientId: 'sync-client-a',
        internalToken: 'identity-internal-test',
      }),
    );
  });

  it('accepts an applied report with only topology-sync capability and current owner version', async () => {
    const service = new AiSyncService();

    await expect(
      service.acknowledgeApplied('tenant-a', serviceClient, applied),
    ).resolves.toEqual({ accepted: true, idempotent: false });

    expect(topologySend).toHaveBeenCalledWith(
      { cmd: 'topology.ai-sync.report' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        serviceClientId: 'sync-client-a',
        reportType: 'applied',
        report: applied,
        internalToken: 'topology-internal-test',
      }),
    );
  });

  it('accepts readiness with its explicit capability and current owner version', async () => {
    const readinessClient = {
      ...serviceClient,
      permissions: ['topology.calibration_readiness.write'],
    };
    const service = new AiSyncService();

    await expect(
      service.reportReadiness('tenant-a', readinessClient, readiness),
    ).resolves.toMatchObject({ accepted: true });
    expect(topologySend.mock.calls[0]?.[1]).toMatchObject({
      reportType: 'readiness',
      serviceClientId: 'sync-client-a',
      report: readiness,
    });
  });

  it('denies job-only, unauthenticated, cross-tenant, and missing-capability principals', async () => {
    const service = new AiSyncService();
    const denied = [
      { ...serviceClient, permissions: ['ai.jobs.execute'] },
      { ...serviceClient, principalType: 'user' as const },
      { ...serviceClient, tenantId: 'tenant-b' },
      { ...serviceClient, authnMethod: 'bearer' as const },
      { ...serviceClient, permissions: [] },
    ];

    for (const principal of denied) {
      await expect(
        service.acknowledgeApplied('tenant-a', principal, applied),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(identitySend).not.toHaveBeenCalled();
    expect(topologySend).not.toHaveBeenCalled();
  });

  it('rejects a caller-changed version before it can open a new monotonic report key', async () => {
    const service = new AiSyncService();

    await expect(
      service.acknowledgeApplied('tenant-a', serviceClient, {
        ...applied,
        associationVersion: 8,
        cursor: '1',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(identitySend).toHaveBeenCalledTimes(1);
    expect(topologySend).not.toHaveBeenCalled();
  });

  it('rejects an old report version after revocation and re-provisioning', async () => {
    identitySend
      .mockReturnValueOnce(of({ data: registration }))
      .mockReturnValueOnce(
        of({
          data: {
            ...registration,
            topologySyncAssociation: {
              ...currentAssociation,
              associationVersion: 8,
              enabled: false,
            },
          },
        }),
      )
      .mockReturnValueOnce(
        of({
          data: {
            ...registration,
            topologySyncAssociation: {
              ...currentAssociation,
              associationVersion: 9,
              enabled: true,
            },
          },
        }),
      );
    const service = new AiSyncService();

    await expect(
      service.acknowledgeApplied('tenant-a', serviceClient, applied),
    ).resolves.toMatchObject({ accepted: true });
    await expect(
      service.getAssociation('tenant-a', serviceClient),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.acknowledgeApplied('tenant-a', serviceClient, applied),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(topologySend).toHaveBeenCalledTimes(1);
  });

  it('refuses another client, tenant, disabled association, and stale readiness version', async () => {
    const service = new AiSyncService();
    await expect(
      service.acknowledgeApplied('tenant-a', serviceClient, {
        ...applied,
        serviceClientId: 'sync-client-b',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.acknowledgeApplied('tenant-a', serviceClient, {
        ...applied,
        tenantId: 'tenant-b',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.reportReadiness(
        'tenant-a',
        {
          ...serviceClient,
          permissions: ['topology.calibration_readiness.write'],
        },
        {
          ...readiness,
          association: { ...readiness.association, associationVersion: 6 },
        },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    identitySend.mockReturnValue(
      of({
        data: {
          ...registration,
          topologySyncAssociation: { ...currentAssociation, enabled: false },
        },
      }),
    );
    await expect(
      service.getAssociation('tenant-a', serviceClient),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(topologySend).not.toHaveBeenCalled();
  });

  it('returns 410 when Topology requires a fresh snapshot', async () => {
    topologySend.mockReturnValueOnce(throwError(() => ({ statusCode: 410 })));
    const service = new AiSyncService();

    await expect(
      service.acknowledgeApplied('tenant-a', serviceClient, applied),
    ).rejects.toBeInstanceOf(GoneException);
  });
});
