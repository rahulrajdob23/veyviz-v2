/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { TopologyDomainService } from './topology.service';
import { MobileNotificationSchema } from '../../models/mobile-notification.model';

describe('TopologyService camera scope aliases', () => {
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  afterEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
    jest.resetAllMocks();
  });

  function createTopologyDomainService(overrides: Record<string, unknown> = {}) {
    const dependency = (name: string, fallback: unknown = {}) => overrides[name] ?? fallback;
    const policyAudit = dependency('policyAudit', {
      record: jest.fn().mockResolvedValue(undefined),
      list: jest.fn().mockResolvedValue({ data: [] }),
    });

    return new TopologyDomainService(
      dependency('agents') as any,
      dependency('cameras') as any,
      dependency('sites') as any,
      dependency('zones') as any,
      dependency('polygons') as any,
      dependency('cameraCalibrations') as any,
      dependency('features') as any,
      dependency('dashboard') as any,
      dependency('liveState') as any,
      dependency('iam') as any,
      dependency('devices') as any,
      dependency('serviceClients') as any,
      dependency('serviceClientRegistryModel') as any,
      dependency('serviceClientCertificateModel') as any,
      dependency('serviceClientBootstrapTokenModel') as any,
      dependency('mobileNotificationModel') as any,
      policyAudit as any,
      dependency('revocations') as any,
      dependency('mobileSessions') as any,
      dependency('topologySync') as any,
      dependency('integrationSubscriptions') as any,
      dependency('cameraCalibrationFrames') as any,
      dependency('cameraCalibrationReadiness') as any,
      dependency('legal') as any,
      dependency('aiRuleCriteria') as any,
    );
  }

  it('atomically collapses duplicate mobile notification upserts per tenant and principal', async () => {
    const stored = {
      tenantId: 'tenant-a',
      principalSub: 'operator-1',
      notificationId: 'mob_notif_existing',
      type: 'alert.intrusion',
      title: 'Intrusion alert',
      body: 'A high priority alert is ready for review.',
      resourceType: 'alert' as const,
      resourceId: 'alert-1',
      dedupeKey: 'alert:alert-1',
    };
    const exec = jest.fn().mockResolvedValue(stored);
    const findOneAndUpdate = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({ exec }),
    });
    const policyAudit = { record: jest.fn().mockResolvedValue(undefined) };
    const service = createTopologyDomainService({
      mobileNotificationModel: { findOneAndUpdate },
      policyAudit,
    });
    const payload = {
      internalToken: 'test-internal-token',
      tenantId: 'tenant-a',
      body: {
        recipientTenantId: 'tenant-a',
        principalSub: 'operator-1',
        dedupeKey: 'alert:alert-1',
        type: 'alert.intrusion',
        title: 'Intrusion alert',
        body: 'A high priority alert is ready for review.',
        resourceType: 'alert',
        resourceId: 'alert-1',
      },
    } as any;

    const first = await service.mobileNotificationUpsert(payload);
    const duplicate = await service.mobileNotificationUpsert(payload);

    expect(findOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(findOneAndUpdate).toHaveBeenNthCalledWith(
      1,
      {
        tenantId: 'tenant-a',
        principalSub: 'operator-1',
        dedupeKey: 'alert:alert-1',
      },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-a',
          principalSub: 'operator-1',
          resourceType: 'alert',
          resourceId: 'alert-1',
        }),
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    expect(first.data.notificationId).toBe('mob_notif_existing');
    expect(duplicate.data.notificationId).toBe('mob_notif_existing');
    expect(policyAudit.record).toHaveBeenCalledTimes(2);
  });

  it('rejects unauthenticated, cross-tenant, and sensitive notification upserts', async () => {
    const findOneAndUpdate = jest.fn();
    const service = createTopologyDomainService({
      mobileNotificationModel: { findOneAndUpdate },
    });
    const safeBody = {
      recipientTenantId: 'tenant-a',
      principalSub: 'operator-1',
      dedupeKey: 'alert:alert-1',
      type: 'alert.intrusion',
      title: 'Intrusion alert',
      resourceType: 'alert',
      resourceId: 'alert-1',
    };

    await expect(
      service.mobileNotificationUpsert({
        internalToken: 'wrong-token',
        tenantId: 'tenant-a',
        body: safeBody,
      } as any),
    ).rejects.toThrow();
    await expect(
      service.mobileNotificationUpsert({
        internalToken: 'test-internal-token',
        tenantId: 'tenant-a',
        body: { ...safeBody, recipientTenantId: 'tenant-b' },
      } as any),
    ).rejects.toThrow('recipient tenant does not match notification tenant');
    await expect(
      service.mobileNotificationUpsert({
        internalToken: 'test-internal-token',
        tenantId: 'tenant-a',
        body: { ...safeBody, snapshotUrl: 'https://media.example/alert-1.jpg' },
      } as any),
    ).rejects.toThrow('unsupported notification fields');
    await expect(
      service.mobileNotificationUpsert({
        internalToken: 'test-internal-token',
        tenantId: 'tenant-a',
        body: { ...safeBody, title: 'Plate number: ABC123' },
      } as any),
    ).rejects.toThrow('forbidden notification data');
    expect(findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('declares tenant, principal, and dedupe key as a unique notification index', () => {
    const dedupeIndex = MobileNotificationSchema.indexes().find(
      ([keys]) => keys.tenantId === 1 && keys.principalSub === 1 && keys.dedupeKey === 1,
    );
    expect(dedupeIndex?.[1]).toEqual(
      expect.objectContaining({
        unique: true,
        partialFilterExpression: { dedupeKey: { $type: 'string' } },
      }),
    );
  });

  it('forwards mobile read audit metadata into mobile session handlers', async () => {
    const mobileSessions = {
      listDevices: jest.fn().mockResolvedValue({ data: [] }),
      listNotifications: jest.fn().mockResolvedValue({ data: [], meta: { count: 0 } }),
      getNotification: jest.fn().mockResolvedValue({ data: null }),
    };
    const service = createTopologyDomainService({ mobileSessions });
    const auditPayload = {
      internalToken: 'test-internal-token',
      tenantId: 'demo',
      requestId: 'req-mobile-read',
      sourceIp: '10.0.0.5',
      userAgent: 'veyviz-mobile/1',
    };

    await service.mobileDevicesList({
      ...auditPayload,
      query: { principalSub: 'operator-1', limit: 10 },
    } as any);
    await service.mobileNotificationsList({
      ...auditPayload,
      query: { principalSub: 'operator-1', limit: 25, cursor: 'cursor-1', unreadOnly: true },
    } as any);
    await service.mobileNotificationGet({
      ...auditPayload,
      id: 'notif-1',
      query: { principalSub: 'operator-1' },
    } as any);

    expect(mobileSessions.listDevices).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'demo',
        principalSub: 'operator-1',
        limit: 10,
        requestId: 'req-mobile-read',
        sourceIp: '10.0.0.5',
        userAgent: 'veyviz-mobile/1',
      }),
    );
    expect(mobileSessions.listNotifications).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'demo',
        principalSub: 'operator-1',
        limit: 25,
        cursor: 'cursor-1',
        unreadOnly: true,
        requestId: 'req-mobile-read',
        sourceIp: '10.0.0.5',
        userAgent: 'veyviz-mobile/1',
      }),
    );
    expect(mobileSessions.getNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'demo',
        principalSub: 'operator-1',
        notificationId: 'notif-1',
        requestId: 'req-mobile-read',
        sourceIp: '10.0.0.5',
        userAgent: 'veyviz-mobile/1',
      }),
    );
  });

  it('routes AI rule criteria messages through internal-token protected topology methods', async () => {
    const aiRuleCriteria = {
      list: jest.fn().mockResolvedValue({ data: [{ ruleId: 'rule_queue_1' }] }),
      activateRevision: jest.fn().mockResolvedValue({ data: { ruleId: 'rule_queue_1' } }),
      getActiveForCalibration: jest.fn().mockResolvedValue({ data: [{ ruleId: 'rule_queue_1' }] }),
      validateMeasurementIngest: jest.fn().mockResolvedValue({
        data: { accepted: true, event: { eventId: 'evt-1' }, criteria: { ruleId: 'rule_queue_1' } },
      }),
    };
    const service = createTopologyDomainService({ aiRuleCriteria });

    await expect(
      service.aiRuleCriteriaList({
        internalToken: 'wrong-token',
        tenantId: 'demo',
        registryId: 'agent-1-cam-01',
      } as any),
    ).rejects.toThrow();

    await service.aiRuleCriteriaList({
      internalToken: 'test-internal-token',
      tenantId: 'demo',
      registryId: 'agent-1-cam-01',
      query: { calibrationVersion: '12' },
    } as any);
    await service.aiRuleCriteriaActivate({
      internalToken: 'test-internal-token',
      tenantId: 'demo',
      registryId: 'agent-1-cam-01',
      actorId: 'admin-user',
      body: { ruleId: 'rule_queue_1' },
    } as any);
    await service.aiRuleCriteriaActiveForCalibration({
      internalToken: 'test-internal-token',
      tenantId: 'demo',
      registryId: 'agent-1-cam-01',
      calibrationVersion: 12,
    } as any);
    await service.aiRuleMeasurementsValidate({
      internalToken: 'test-internal-token',
      tenantId: 'demo',
      body: { eventId: 'evt-1' },
    } as any);

    expect(aiRuleCriteria.list).toHaveBeenCalledWith('demo', 'agent-1-cam-01', 12);
    expect(aiRuleCriteria.activateRevision).toHaveBeenCalledWith(
      'demo',
      'agent-1-cam-01',
      { ruleId: 'rule_queue_1' },
      { actorId: 'admin-user' },
    );
    expect(aiRuleCriteria.getActiveForCalibration).toHaveBeenCalledWith(
      'demo',
      'agent-1-cam-01',
      12,
    );
    expect(aiRuleCriteria.validateMeasurementIngest).toHaveBeenCalledWith('demo', {
      eventId: 'evt-1',
    });
  });

  it('keeps alias-compatible camera scoping for user principals', async () => {
    const liveState = {
      list: jest.fn().mockResolvedValue([
        {
          id: 'veyviz_mall_floor3-cam-01',
          cameraId: 'cam-01',
          site: 'veyviz-mall',
          zoneId: 'floor3-zone-01',
          agentId: 'veyviz_mall_floor3',
        },
      ]),
    };
    const cameras = {
      registry: jest.fn().mockResolvedValue({
        items: [
          {
            id: 'veyviz_mall_floor3-cam-01',
            cameraId: 'cam-01',
            site: 'veyviz-mall',
            zoneId: 'floor3-zone-01',
          },
        ],
      }),
    };
    const iam = {
      resolveAllowedCameraIdsForPermission: jest
        .fn()
        .mockImplementation(async ({ cameras }: { cameras: Array<{ cameraId: string }> }) => {
          const allowed = cameras
            .filter((camera) => camera.cameraId === 'cam-01')
            .map((camera) => camera.cameraId);
          return new Set(allowed);
        }),
    };

    const service = createTopologyDomainService({ cameras, liveState, iam });

    const authContext = {
      principalType: 'user' as const,
      principalIds: ['security-officer'],
      permissionId: 'camera.streams.read',
    };

    const liveCameras = await service.liveCameras({
      internalToken: 'test-internal-token',
      tenantId: 'demo',
      authContext,
    } as any);
    const allowedCameras = await service.iamAllowedCamerasResolve({
      internalToken: 'test-internal-token',
      tenantId: 'demo',
      body: authContext,
    } as any);

    expect(iam.resolveAllowedCameraIdsForPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        cameras: expect.arrayContaining([
          expect.objectContaining({ cameraId: 'veyviz_mall_floor3-cam-01' }),
          expect.objectContaining({ cameraId: 'cam-01' }),
        ]),
      }),
    );
    expect(liveCameras).toHaveLength(1);
    expect(allowedCameras.data).toEqual(
      expect.arrayContaining(['veyviz_mall_floor3-cam-01', 'cam-01']),
    );
  });

  it('requires globally unique camera ids for client principals', async () => {
    const liveState = {
      list: jest.fn().mockResolvedValue([
        {
          id: 'veyviz_mall_floor3-cam-01',
          cameraId: 'cam-01',
          site: 'veyviz-mall',
          zoneId: 'floor3-zone-01',
          agentId: 'veyviz_mall_floor3',
        },
      ]),
    };
    const cameras = {
      registry: jest.fn().mockResolvedValue({
        items: [
          {
            id: 'veyviz_mall_floor3-cam-01',
            cameraId: 'cam-01',
            site: 'veyviz-mall',
            zoneId: 'floor3-zone-01',
          },
        ],
      }),
    };
    const iam = {
      resolveAllowedCameraIdsForPermission: jest
        .fn()
        .mockImplementation(async ({ cameras }: { cameras: Array<{ cameraId: string }> }) => {
          const allowed = cameras
            .filter((camera) => camera.cameraId === 'veyviz_mall_floor3-cam-01')
            .map((camera) => camera.cameraId);
          return new Set(allowed);
        }),
    };

    const service = createTopologyDomainService({ cameras, liveState, iam });

    const authContext = {
      principalType: 'client' as const,
      principalIds: ['ai-live-reader'],
      permissionId: 'camera.streams.read',
    };

    const liveCameras = await service.liveCameras({
      internalToken: 'test-internal-token',
      tenantId: 'demo',
      authContext,
    } as any);
    const allowedCameras = await service.iamAllowedCamerasResolve({
      internalToken: 'test-internal-token',
      tenantId: 'demo',
      body: authContext,
    } as any);

    expect(iam.resolveAllowedCameraIdsForPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        cameras: expect.arrayContaining([
          expect.objectContaining({ cameraId: 'veyviz_mall_floor3-cam-01' }),
        ]),
      }),
    );
    const calls = (iam.resolveAllowedCameraIdsForPermission as jest.Mock).mock.calls;
    calls.forEach(([input]) => {
      expect(
        (input.cameras as Array<{ cameraId: string }>).some(
          (camera) => camera.cameraId === 'cam-01',
        ),
      ).toBe(false);
    });
    expect(liveCameras).toHaveLength(1);
    expect(allowedCameras.data).toEqual(['veyviz_mall_floor3-cam-01']);
  });

  it('applies selected siteId after camera-scope resolution for live cameras', async () => {
    const liveState = {
      list: jest.fn().mockResolvedValue([
        {
          id: 'site-a-floor-cam-01',
          cameraId: 'cam-01',
          site: 'site-a',
          zoneId: 'zone-a',
          agentId: 'site-a-floor',
        },
        {
          id: 'site-b-floor-cam-02',
          cameraId: 'cam-02',
          site: 'site-b',
          zoneId: 'zone-b',
          agentId: 'site-b-floor',
        },
      ]),
    };
    const iam = {
      resolveAllowedCameraIdsForPermission: jest
        .fn()
        .mockResolvedValue(new Set(['site-a-floor-cam-01', 'site-b-floor-cam-02'])),
    };

    const service = createTopologyDomainService({ liveState, iam });

    const liveCameras = await service.liveCameras({
      internalToken: 'test-internal-token',
      tenantId: 'demo',
      siteId: 'site-a',
      authContext: {
        principalType: 'user',
        principalIds: ['viewer'],
        permissionId: 'camera.streams.read',
      },
    } as any);

    expect(iam.resolveAllowedCameraIdsForPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        cameras: expect.arrayContaining([
          expect.objectContaining({ cameraId: 'site-a-floor-cam-01', siteId: 'site-a' }),
          expect.objectContaining({ cameraId: 'site-b-floor-cam-02', siteId: 'site-b' }),
        ]),
      }),
    );
    expect(liveCameras).toEqual([
      expect.objectContaining({
        id: 'site-a-floor-cam-01',
        site: 'site-a',
      }),
    ]);
  });

  it('forwards request ids to IAM permission resolution handlers', async () => {
    const iam = {
      resolvePrincipalPermissions: jest.fn().mockResolvedValue({ data: ['alerts.alerts.read'] }),
    };

    const service = createTopologyDomainService({
      cameras: { registry: jest.fn().mockResolvedValue({ items: [] }) },
      iam,
    });

    await expect(
      service.iamPermissionsResolve({
        internalToken: 'test-internal-token',
        tenantId: 'demo',
        requestId: 'req-topology-123',
        body: {
          principalId: 'viewer-1',
          principalType: 'user',
        },
      } as any),
    ).resolves.toEqual({ data: ['alerts.alerts.read'] });

    expect(iam.resolvePrincipalPermissions).toHaveBeenCalledWith(
      'demo',
      'viewer-1',
      'user',
      undefined,
      'req-topology-123',
    );
  });

  it('repairs runtime permissions before resolving client principal permissions', async () => {
    const iam = {
      resolvePrincipalPermissions: jest
        .fn()
        .mockResolvedValue({ data: ['lpr.recognitions.ingest'] }),
    };
    const serviceClients = {
      ensureRuntimePermissionsForClient: jest.fn().mockResolvedValue(undefined),
    };

    const service = createTopologyDomainService({
      cameras: { registry: jest.fn().mockResolvedValue({ items: [] }) },
      iam,
      serviceClients,
    });

    await expect(
      service.iamPermissionsResolve({
        internalToken: 'test-internal-token',
        tenantId: 'demo',
        requestId: 'req-client-123',
        body: {
          principalId: 'external-ai-smoke-20260414-000411',
          principalType: 'client',
        },
      } as any),
    ).resolves.toEqual({ data: ['lpr.recognitions.ingest'] });

    expect(serviceClients.ensureRuntimePermissionsForClient).toHaveBeenCalledWith(
      'demo',
      'external-ai-smoke-20260414-000411',
    );
    expect(iam.resolvePrincipalPermissions).toHaveBeenCalledWith(
      'demo',
      'external-ai-smoke-20260414-000411',
      'client',
      undefined,
      'req-client-123',
    );
  });

  it('repairs runtime permissions before resolving client permissions in any scope', async () => {
    const iam = {
      resolvePrincipalPermissionsInAnyScope: jest
        .fn()
        .mockResolvedValue({ data: ['lpr.recognitions.ingest'] }),
    };
    const serviceClients = {
      ensureRuntimePermissionsForClient: jest.fn().mockResolvedValue(undefined),
    };

    const service = createTopologyDomainService({
      cameras: { registry: jest.fn().mockResolvedValue({ items: [] }) },
      iam,
      serviceClients,
    });

    await expect(
      service.iamPermissionsResolveAllowedInAnyScope({
        internalToken: 'test-internal-token',
        tenantId: 'demo',
        requestId: 'req-client-any-123',
        body: {
          principalId: 'external-ai-smoke-20260414-000411',
          principalType: 'client',
          requiredPermissions: ['lpr.recognitions.ingest'],
        },
      } as any),
    ).resolves.toEqual({ data: ['lpr.recognitions.ingest'] });

    expect(serviceClients.ensureRuntimePermissionsForClient).toHaveBeenCalledWith(
      'demo',
      'external-ai-smoke-20260414-000411',
    );
    expect(iam.resolvePrincipalPermissionsInAnyScope).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'demo',
        principalType: 'client',
        principalId: 'external-ai-smoke-20260414-000411',
        requiredPermissions: ['lpr.recognitions.ingest'],
        requestId: 'req-client-any-123',
      }),
    );
  });

  it('keeps empty sites visible in scoped site lists', async () => {
    const sites = {
      list: jest.fn().mockResolvedValue({
        data: [
          { id: 'site-allowed', name: 'Allowed Site' },
          { id: 'site-empty', name: 'Empty Site' },
          { id: 'site-hidden', name: 'Hidden Site' },
        ],
      }),
    };
    const cameras = {
      registry: jest.fn().mockResolvedValue({
        items: [
          {
            id: 'cam-allowed',
            cameraId: 'cam-allowed',
            agentId: 'agent-allowed',
            site: 'site-allowed',
            zoneId: 'zone-allowed',
          },
          {
            id: 'cam-hidden',
            cameraId: 'cam-hidden',
            agentId: 'agent-hidden',
            site: 'site-hidden',
            zoneId: 'zone-hidden',
          },
        ],
      }),
    };
    const iam = {
      resolveAllowedCameraIdsForPermission: jest.fn().mockResolvedValue(new Set(['cam-allowed'])),
    };

    const service = createTopologyDomainService({ cameras, sites, iam });

    const result = await service.sitesList({
      internalToken: 'test-internal-token',
      tenantId: 'demo',
      authContext: {
        principalType: 'user',
        principalIds: ['security-officer'],
        permissionId: 'topology.sites.read',
      },
    } as any);

    expect(result.data).toEqual([
      { id: 'site-allowed', name: 'Allowed Site' },
      { id: 'site-empty', name: 'Empty Site' },
    ]);
  });

  it('keeps empty floors visible in scoped floor lists', async () => {
    const agents = {
      list: jest.fn().mockResolvedValue({
        data: [
          { id: 'floor-allowed', name: 'Allowed Floor' },
          { id: 'floor-empty', name: 'Empty Floor' },
          { id: 'floor-hidden', name: 'Hidden Floor' },
        ],
      }),
    };
    const cameras = {
      registry: jest.fn().mockResolvedValue({
        items: [
          {
            id: 'cam-allowed',
            cameraId: 'cam-allowed',
            agentId: 'floor-allowed',
            site: 'site-allowed',
            zoneId: 'zone-allowed',
          },
          {
            id: 'cam-hidden',
            cameraId: 'cam-hidden',
            agentId: 'floor-hidden',
            site: 'site-hidden',
            zoneId: 'zone-hidden',
          },
        ],
      }),
    };
    const iam = {
      resolveAllowedCameraIdsForPermission: jest.fn().mockResolvedValue(new Set(['cam-allowed'])),
    };

    const service = createTopologyDomainService({ agents, cameras, iam });

    const result = await service.agentsList({
      internalToken: 'test-internal-token',
      tenantId: 'demo',
      authContext: {
        principalType: 'user',
        principalIds: ['security-officer'],
        permissionId: 'topology.agents.read',
      },
      query: {},
    } as any);

    expect(result.data).toEqual([
      { id: 'floor-allowed', name: 'Allowed Floor' },
      { id: 'floor-empty', name: 'Empty Floor' },
    ]);
  });

  it('rejects tenantless internal agent health checks before reading agent inventory', async () => {
    const agents = {
      health: jest.fn().mockResolvedValue({
        data: [{ id: 'tenant-b-agent', tenantId: 'tenant-b' }],
      }),
    };
    const service = createTopologyDomainService({ agents });

    await expect(
      service.agentsHealth({
        internalToken: 'test-internal-token',
        thresholdMs: 15000,
      } as any),
    ).rejects.toThrow(BadRequestException);

    expect(agents.health).not.toHaveBeenCalled();
  });

  it('normalizes tenant ids before reading live camera state', async () => {
    const liveState = {
      list: jest.fn().mockResolvedValue([{ id: 'cam-01', cameraId: 'cam-01', site: 'site-a' }]),
    };
    const service = createTopologyDomainService({ liveState });

    await expect(
      service.liveCameras({
        internalToken: 'test-internal-token',
        tenantId: ' demo ',
      } as any),
    ).resolves.toEqual([{ id: 'cam-01', cameraId: 'cam-01', site: 'site-a' }]);

    expect(liveState.list).toHaveBeenCalledWith('demo');
  });

  it('rejects blank tenant ids before reading live camera state', async () => {
    const liveState = {
      list: jest.fn().mockResolvedValue([{ id: 'cam-01', cameraId: 'cam-01', site: 'site-a' }]),
    };
    const service = createTopologyDomainService({ liveState });

    await expect(
      service.liveCameras({
        internalToken: 'test-internal-token',
        tenantId: '   ',
      } as any),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(liveState.list).not.toHaveBeenCalled();
  });

  it('normalizes tenant ids before forwarding live HD commands', async () => {
    const liveState = {
      liveHd: jest.fn().mockResolvedValue({ accepted: true }),
    };
    const service = createTopologyDomainService({ liveState });

    await service.liveHd({
      internalToken: 'test-internal-token',
      tenantId: ' demo ',
      agentId: 'floor-a',
      cameraId: 'cam-01',
      hdForward: true,
    } as any);

    expect(liveState.liveHd).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'demo',
        agentId: 'floor-a',
        cameraId: 'cam-01',
        hdForward: true,
      }),
    );
  });

  it('keeps empty zones visible in scoped zone lists', async () => {
    const zones = {
      list: jest.fn().mockResolvedValue([
        { id: 'zone-allowed', floorId: 'floor-allowed', name: 'Allowed Zone' },
        { id: 'zone-empty', floorId: 'floor-empty', name: 'Empty Zone' },
        { id: 'zone-hidden', floorId: 'floor-hidden', name: 'Hidden Zone' },
      ]),
    };
    const cameras = {
      registry: jest.fn().mockResolvedValue({
        items: [
          {
            id: 'cam-allowed',
            cameraId: 'cam-allowed',
            agentId: 'floor-allowed',
            site: 'site-allowed',
            zoneId: 'zone-allowed',
          },
          {
            id: 'cam-hidden',
            cameraId: 'cam-hidden',
            agentId: 'floor-hidden',
            site: 'site-hidden',
            zoneId: 'zone-hidden',
          },
        ],
      }),
    };
    const iam = {
      resolveAllowedCameraIdsForPermission: jest.fn().mockResolvedValue(new Set(['cam-allowed'])),
    };

    const service = createTopologyDomainService({ cameras, zones, iam });

    const result = await service.zonesList({
      internalToken: 'test-internal-token',
      tenantId: 'demo',
      authContext: {
        principalType: 'user',
        principalIds: ['security-officer'],
        permissionId: 'topology.zones.read',
      },
    } as any);

    expect(result).toEqual([
      { id: 'zone-allowed', floorId: 'floor-allowed', name: 'Allowed Zone' },
      { id: 'zone-empty', floorId: 'floor-empty', name: 'Empty Zone' },
    ]);
  });

  describe('service-client registry helpers', () => {
    const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;

    beforeEach(() => {
      process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
    });

    afterEach(() => {
      process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
      jest.resetAllMocks();
    });

    function createQueryResult<T>(result: T) {
      const query: {
        sort: jest.Mock;
        lean: jest.Mock;
      } = {
        sort: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(result),
        }),
      };
      return query;
    }

    function buildService(options?: {
      registryFindOne?: jest.Mock;
      registryCreate?: jest.Mock;
      registryFindOneAndUpdate?: jest.Mock;
      registryFind?: jest.Mock;
      certificateFindOne?: jest.Mock;
      certificateFind?: jest.Mock;
      bootstrapFindOne?: jest.Mock;
      auditRecord?: jest.Mock;
      watchlistConfig?: { data: { enabled: boolean } | null };
      serviceClients?: {
        issueBootstrapToken?: jest.Mock;
      };
    }) {
      const registryModel = {
        findOne:
          options?.registryFindOne ?? jest.fn().mockImplementation(() => createQueryResult(null)),
        create: options?.registryCreate ?? jest.fn(),
        findOneAndUpdate:
          options?.registryFindOneAndUpdate ?? jest.fn().mockReturnValue(createQueryResult(null)),
        find: options?.registryFind ?? jest.fn().mockReturnValue(createQueryResult([])),
        updateOne: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({ acknowledged: true }),
        }),
      };
      const certificateModel = {
        findOne:
          options?.certificateFindOne ??
          jest.fn().mockImplementation(() => createQueryResult(null)),
        find: options?.certificateFind ?? jest.fn().mockReturnValue(createQueryResult([])),
      };
      const bootstrapTokenModel = {
        findOne:
          options?.bootstrapFindOne ?? jest.fn().mockImplementation(() => createQueryResult(null)),
      };
      const integrationSubscriptions = {
        getWatchlistConfig: jest.fn().mockResolvedValue(options?.watchlistConfig ?? { data: null }),
        listClientIds: jest.fn().mockResolvedValue([]),
      };
      const audit = {
        record: options?.auditRecord ?? jest.fn().mockResolvedValue(undefined),
      };
      const serviceClients = {
        issueBootstrapToken:
          options?.serviceClients?.issueBootstrapToken ??
          jest.fn().mockResolvedValue({ data: { clientId: 'vendor-face-ai-prod' } }),
        rotateCertificate: jest.fn(),
        bootstrapCertificate: jest.fn(),
        listCertificates: jest.fn(),
        revokeActiveCertificate: jest.fn(),
        ensureRuntimePermissionsForClient: jest.fn(),
      };
      const service = createTopologyDomainService({
        serviceClients,
        serviceClientRegistryModel: registryModel,
        serviceClientCertificateModel: certificateModel,
        serviceClientBootstrapTokenModel: bootstrapTokenModel,
        policyAudit: audit,
        integrationSubscriptions,
      });
      return {
        service,
        registryModel,
        certificateModel,
        bootstrapTokenModel,
        integrationSubscriptions,
        audit,
        serviceClients,
      };
    }

    it('preserves AI measurement ingest purpose and scoped runtime grants on create', async () => {
      const createdAt = new Date('2026-05-26T05:00:00.000Z');
      const createdRow = {
        tenantId: 'demo',
        clientId: 'ai-calibration-service',
        displayName: 'AI Calibration Service',
        requestedPurposes: ['calibration_readiness', 'ai_rule_measurements_ingest'],
        permissionModel: 'scoped_runtime_bundle_v2',
        adminStatus: 'active',
        createdBy: 'admin-user',
        updatedBy: 'admin-user',
        createdAt,
        updatedAt: createdAt,
      };
      const registryCreate = jest.fn().mockResolvedValue(createdRow);
      const { service, serviceClients } = buildService({ registryCreate });

      const result = await service.serviceClientRegistryCreate({
        internalToken: 'test-internal-token',
        tenantId: 'demo',
        clientId: 'ai-calibration-service',
        actorId: 'admin-user',
        body: {
          displayName: 'AI Calibration Service',
          requestedPurposes: ['calibration_readiness', 'ai_rule_measurements_ingest'],
        },
      } as any);

      expect(registryCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: 'demo',
          clientId: 'ai-calibration-service',
          requestedPurposes: ['calibration_readiness', 'ai_rule_measurements_ingest'],
          permissionModel: 'scoped_runtime_bundle_v2',
        }),
      );
      expect(serviceClients.ensureRuntimePermissionsForClient).toHaveBeenCalledWith(
        'demo',
        'ai-calibration-service',
      );
      expect(result.data).toEqual(
        expect.objectContaining({
          clientId: 'ai-calibration-service',
          requestedPurposes: ['calibration_readiness', 'ai_rule_measurements_ingest'],
          requestedCapabilities: [
            'topology.calibration_readiness.write',
            'topology.ai_rule_measurements.ingest',
          ],
          grantedRuntimePermissions: [
            'topology.calibration_readiness.write',
            'topology.ai_rule_measurements.ingest',
          ],
          effectiveRuntimePermissions: [
            'topology.calibration_readiness.write',
            'topology.ai_rule_measurements.ingest',
          ],
          permissionModel: 'scoped_runtime_bundle_v2',
        }),
      );
    });

    it('backfills registry rows from known service-client records and marks bootstrap as issued', async () => {
      const issuedAt = new Date('2026-04-16T10:30:00.000Z');
      const activeWindow = new Date('2026-04-16T11:30:00.000Z');
      const registryRow = {
        tenantId: 'demo',
        clientId: 'vendor-face-ai-prod',
        displayName: 'Vendor Face AI Prod',
        requestedPurposes: ['watchlist_sync'],
        adminStatus: 'active',
        createdBy: 'admin-user',
        updatedBy: 'admin-user',
        lastBootstrapIssuedAt: issuedAt,
        createdAt: issuedAt,
        updatedAt: activeWindow,
      };
      const bootstrapToken = {
        tenantId: 'demo',
        clientId: 'vendor-face-ai-prod',
        tokenHash: 'hash-01',
        issuedBy: 'admin-user',
        expiresAt: activeWindow,
        createdAt: issuedAt,
      };
      const findOne = jest
        .fn()
        .mockImplementationOnce(() => createQueryResult(null))
        .mockImplementationOnce(() => createQueryResult(registryRow));
      const create = jest.fn().mockResolvedValue(registryRow);
      const bootstrapFindOne = jest.fn().mockImplementation((query: Record<string, unknown>) => {
        if ('expiresAt' in query) {
          return createQueryResult(bootstrapToken);
        }
        return createQueryResult(bootstrapToken);
      });
      const { service } = buildService({
        registryFindOne: findOne,
        registryCreate: create,
        bootstrapFindOne,
        watchlistConfig: { data: { enabled: true } },
      });

      const result = await service.serviceClientRegistryGet({
        internalToken: 'test-internal-token',
        tenantId: 'demo',
        clientId: 'vendor-face-ai-prod',
      } as any);

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          tenantId: 'demo',
          clientId: 'vendor-face-ai-prod',
          displayName: 'vendor-face-ai-prod',
          requestedPurposes: ['watchlist_sync'],
          permissionModel: 'legacy_full_runtime_bundle_v1',
          adminStatus: 'active',
          createdBy: 'admin-user',
          updatedBy: 'admin-user',
          lastBootstrapIssuedAt: issuedAt,
        }),
      );
      expect(result.data).toEqual(
        expect.objectContaining({
          clientId: 'vendor-face-ai-prod',
          requestedPurposes: ['watchlist_sync'],
          onboardingState: 'bootstrap_issued',
          watchlistSyncEnabled: true,
          permissionModel: 'legacy_full_runtime_bundle_v1',
          grantedRuntimePermissions: expect.arrayContaining([
            'service_identity.cert_rotation.execute',
            'watchlist.sync.read',
          ]),
          certificateSummary: null,
        }),
      );
    });

    it('rejects bootstrap issuance for unregistered clients without creating placeholders', async () => {
      const { service, registryModel, serviceClients } = buildService();

      await expect(
        service.serviceClientBootstrapTokenIssue({
          internalToken: 'test-internal-token',
          tenantId: 'demo',
          actorId: 'admin-user',
          body: {
            clientId: 'new-client',
          },
        } as any),
      ).rejects.toThrow(
        new NotFoundException('register the client first in /setup/service-clients'),
      );

      expect(registryModel.create).not.toHaveBeenCalled();
      expect(serviceClients.issueBootstrapToken).not.toHaveBeenCalled();
    });

    it('rejects immutable service-client ids on update', async () => {
      const existingRow = {
        tenantId: 'demo',
        clientId: 'vendor-face-ai-prod',
        displayName: 'Vendor Face AI Prod',
        requestedPurposes: [],
        adminStatus: 'active',
        createdAt: new Date('2026-04-16T10:30:00.000Z'),
        updatedAt: new Date('2026-04-16T10:30:00.000Z'),
      };
      const { service } = buildService({
        registryFindOne: jest.fn().mockImplementation(() => createQueryResult(existingRow)),
      });

      await expect(
        service.serviceClientRegistryUpdate({
          internalToken: 'test-internal-token',
          tenantId: 'demo',
          clientId: 'vendor-face-ai-prod',
          body: {
            clientId: 'vendor-face-ai-prod-renamed',
            displayName: 'Renamed',
          },
        } as any),
      ).rejects.toThrow(new BadRequestException('clientId is immutable'));
    });

    it('updates existing registry rows without insert-path conflicts', async () => {
      const existingRow = {
        tenantId: 'demo',
        clientId: 'vendor-face-ai-prod',
        displayName: 'Vendor Face AI Prod',
        requestedPurposes: [],
        permissionModel: 'scoped_runtime_bundle_v2',
        adminStatus: 'active',
        createdAt: new Date('2026-04-16T10:30:00.000Z'),
        updatedAt: new Date('2026-04-16T10:30:00.000Z'),
      };
      const updatedRow = {
        ...existingRow,
        displayName: 'Vendor Face AI Prod Alerts',
        requestedPurposes: ['alerts_ingest'],
        updatedBy: 'admin-user',
        updatedAt: new Date('2026-04-17T08:45:00.000Z'),
      };
      const registryFindOneAndUpdate = jest
        .fn()
        .mockImplementation(
          (
            query: Record<string, unknown>,
            update: Record<string, unknown>,
            options: Record<string, unknown>,
          ) => {
            expect(query).toEqual({
              tenantId: 'demo',
              clientId: 'vendor-face-ai-prod',
            });
            expect(update).toEqual({
              $set: expect.objectContaining({
                displayName: 'Vendor Face AI Prod Alerts',
                requestedPurposes: ['alerts_ingest'],
                updatedBy: 'admin-user',
              }),
            });
            expect(options).toEqual({ new: true });
            return createQueryResult(updatedRow);
          },
        );
      const { service } = buildService({
        registryFindOne: jest.fn().mockImplementation(() => createQueryResult(existingRow)),
        registryFindOneAndUpdate,
      });

      const result = await service.serviceClientRegistryUpdate({
        internalToken: 'test-internal-token',
        tenantId: 'demo',
        clientId: 'vendor-face-ai-prod',
        actorId: 'admin-user',
        body: {
          displayName: 'Vendor Face AI Prod Alerts',
          requestedPurposes: ['alerts_ingest'],
        },
      } as any);

      expect(result.data).toEqual(
        expect.objectContaining({
          clientId: 'vendor-face-ai-prod',
          displayName: 'Vendor Face AI Prod Alerts',
          requestedPurposes: ['alerts_ingest'],
          requestedCapabilities: ['alerts.ingest.write'],
          grantedRuntimePermissions: ['alerts.ingest.write'],
          effectiveRuntimePermissions: ['alerts.ingest.write'],
          permissionModel: 'scoped_runtime_bundle_v2',
        }),
      );
    });

    it('returns 404 when revoking a missing active certificate', async () => {
      const existingRow = {
        tenantId: 'demo',
        clientId: 'vendor-face-ai-prod',
        displayName: 'Vendor Face AI Prod',
        requestedPurposes: [],
        adminStatus: 'active',
        createdAt: new Date('2026-04-16T10:30:00.000Z'),
        updatedAt: new Date('2026-04-16T10:30:00.000Z'),
      };
      const { service } = buildService({
        registryFindOne: jest.fn().mockImplementation(() => createQueryResult(existingRow)),
        certificateFindOne: jest.fn().mockImplementation((query: Record<string, unknown>) => {
          if ('revokedAt' in query) {
            return createQueryResult(null);
          }
          return createQueryResult(null);
        }),
      });

      await expect(
        service.serviceClientCertificateRevokeActive({
          internalToken: 'test-internal-token',
          tenantId: 'demo',
          clientId: 'vendor-face-ai-prod',
          actorId: 'admin-user',
        } as any),
      ).rejects.toThrow(new NotFoundException('active certificate not found'));
    });
  });
});
