import { RpcException } from '@nestjs/microservices';
import type {
  MobileAlertsRequest,
  MobileBaseRequest,
  MobileListRequest,
  MobilePrincipal,
} from './contracts';
import { MobileOwnerClients } from './internal-tcp-client';
import { MobileExperienceService } from './mobile-experience.service';
import { MobileExperienceController } from './mobile-experience.controller';
import { MobileExperiencePolicy } from './policy.service';

const ENV_KEYS = [
  'MOBILE_API_V1_ENABLED',
  'MOBILE_API_V1_ALLOWED_TENANTS',
  'MOBILE_STREAM_TOKEN_ENABLED',
  'MOBILE_RECORDING_EXPORT_ENABLED',
  'MOBILE_LNPR_ENABLED',
  'MOBILE_PUSH_ENABLED',
] as const;

describe('MobileExperiencePolicy', () => {
  const original = snapshotEnv();
  const policy = new MobileExperiencePolicy({ send: jest.fn().mockRejectedValue(new Error('catalog unavailable')) } as unknown as MobileOwnerClients);

  beforeEach(clearPolicyEnv);
  afterAll(() => restoreEnv(original));

  it('is disabled by default', async () => {
    await expectRpcError(() => policy.assertAvailable('tenant-a', principal()), 404);
  });

  it('denies an unpublished tenant outside the static fallback', async () => {
    process.env.MOBILE_API_V1_ENABLED = 'true';
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'tenant-b';
    await expectRpcError(() => policy.assertAvailable('tenant-a', principal()), 404);
  });

  it('denies a principal whose tenant does not match the request tenant', async () => {
    enableBase();
    await expectRpcError(
      () => policy.assertAvailable('tenant-a', principal({ tenantId: 'tenant-b' })),
      403,
    );
  });

  it('denies empty principal identity scope', async () => {
    enableBase();
    await expectRpcError(() => policy.assertAvailable('tenant-a', principal({ principalIds: [] })), 403);
  });

  it.each([
    ['streamToken', 'MOBILE_STREAM_TOKEN_ENABLED'],
    ['recordingExport', 'MOBILE_RECORDING_EXPORT_ENABLED'],
    ['lnpr', 'MOBILE_LNPR_ENABLED'],
    ['push', 'MOBILE_PUSH_ENABLED'],
  ] as const)('gates %s behind %s', async (capability, flag) => {
    enableBase();
    await expectRpcError(() => policy.assertCapability('tenant-a', principal(), capability), 404);
    process.env[flag] = 'true';
    await expect(policy.assertCapability('tenant-a', principal(), capability)).resolves.toBeUndefined();
  });
});

describe('MobileExperienceService tenant-safe composition', () => {
  const original = snapshotEnv();

  beforeEach(() => {
    clearPolicyEnv();
    enableBase();
  });
  afterAll(() => restoreEnv(original));

  it('returns an empty camera projection without owner calls for empty camera scope', async () => {
    const { service, send } = createService();
    const result = await service.cameras(listRequest(principal({ allowedCameraIds: [] })));
    expect(result).toEqual({
      rows: [],
      meta: {
        page: 1,
        limit: 20,
        total: 0,
        contractVersion: 'mobile.v1.p0',
        p0: [],
        p0State: {
          availability: 'empty',
          completeness: 'complete',
          sourceCount: 0,
          projectedCount: 0,
          rejectedCount: 0,
        },
      },
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('marks a camera P0 row unavailable when canonical presentation fields are absent', async () => {
    const { service } = createService(async (owner, command) => {
      if (owner === 'topology' && command === 'cameras.registry') {
        return {
          tenantId: 'tenant-a',
          items: [
            { tenantId: 'tenant-a', id: 'camera-a', cameraId: 'transport-a', status: 'online' },
          ],
        };
      }
      throw new Error(`unexpected ${owner}:${command}`);
    });

    const result = await service.cameras(
      listRequest(principal({ allowedCameraIds: ['camera-a', 'transport-a'] })),
    );

    expect(result.rows).toHaveLength(1);
    expect(result.meta.p0).toEqual([]);
    expect(result.meta.p0State).toEqual(
      expect.objectContaining({
        availability: 'unavailable',
        completeness: 'unavailable',
        rejectedCount: 1,
        reasonCode: 'owner_contract_incomplete',
      }),
    );
  });

  it('does not treat an out-of-scope requested camera as unrestricted', async () => {
    const { service, send } = createService();
    const result = await service.alerts({
      ...listRequest(),
      query: { page: 1, limit: 20, cameraId: 'camera-b', order: 'occurredAt_desc' },
    });
    expect(result.rows).toEqual([]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      'topology',
      'cameras.registry',
      expect.objectContaining({ tenantId: 'tenant-a' }),
    );
  });

  it('maps a short Alerts cameraId to its authorized canonical Topology resource', async () => {
    const { service } = createService(async (owner, command) => {
      if (owner === 'topology' && command === 'cameras.registry') {
        return {
          tenantId: 'tenant-a',
          items: [
            {
              id: 'camera-a',
              cameraId: 'transport-a',
              name: 'Front Door',
              siteName: 'Head Office',
              tenantId: 'tenant-a',
            },
          ],
        };
      }
      if (owner === 'alerts' && command === 'alerts.list') {
        return {
          data: [
            {
              id: 'alert-1',
              tenantId: 'tenant-a',
              cameraId: 'transport-a',
              severity: 'high',
              status: 'open',
              ts: 1780000000000,
            },
          ],
          meta: { page: 1, limit: 20, total: 1 },
        };
      }
      throw new Error(`unexpected ${owner}:${command}`);
    });

    const result = await service.alerts(
      listRequest(principal({ allowedCameraIds: ['camera-a', 'transport-a'] })),
    );

    expect(result.rows).toHaveLength(1);
    expect(result.meta).toEqual(
      expect.objectContaining({
        p0: [
          expect.objectContaining({
            camera: expect.objectContaining({ resourceId: 'camera-a', cameraId: 'transport-a' }),
            location: expect.objectContaining({
              cameraName: 'Front Door',
              siteName: 'Head Office',
            }),
          }),
        ],
        p0State: expect.objectContaining({
          availability: 'available',
          completeness: 'complete',
          sourceCount: 1,
          projectedCount: 1,
          rejectedCount: 0,
        }),
      }),
    );
  });
  it('rejects owner rows carrying a conflicting tenant', async () => {
    const { service } = createService(async () => ({
      data: [
        {
          id: 'alert-1',
          tenantId: 'tenant-b',
          cameraId: 'camera-a',
          severity: 'high',
          status: 'open',
        },
      ],
      meta: { page: 1, limit: 20, total: 1 },
    }));
    await expect(service.alerts(listRequest())).rejects.toMatchObject({
      error: { statusCode: 502, message: 'mobile_owner_tenant_mismatch' },
    });
  });

  it('accepts authoritative Alerts list/detail/ack responses and preserves lifecycle after refresh', async () => {
    const occurredAt = new Date(1780000000000).toISOString();
    const acknowledgedAt = new Date('2026-07-17T08:30:00.000Z');
    let status = 'new';
    let acknowledgement: Record<string, unknown> | undefined;
    const ownerRow = () => ({
      id: 'alert-1',
      tenantId: 'tenant-a',
      cameraId: 'camera-a',
      cameraName: 'Front Door',
      siteId: 'site-a',
      agentId: 'agent-a',
      ts: 1780000000000,
      type: 'intrusion',
      severity: 'high',
      status,
      acknowledgement,
    });
    const { service } = createService(async (owner, command) => {
      expect(owner).toBe('alerts');
      if (command === 'alerts.list') {
        return { data: [ownerRow()], meta: { page: 1, limit: 20, total: 1 } };
      }
      if (command === 'alerts.detail') return ownerRow();
      if (command === 'alerts.acknowledge') {
        status = 'ack';
        acknowledgement = {
          idempotencyKey: 'mobile-ack-contract',
          actorId: 'user-1',
          acknowledgedAt,
        };
        return ownerRow();
      }
      throw new Error(`unexpected ${owner}:${command}`);
    });

    const initial = await service.alerts(listRequest());
    expect(initial.rows).toEqual([
      expect.objectContaining({
        id: 'alert-1',
        status: 'new',
        occurredAt,
      }),
    ]);
    await expect(service.alertDetail({ ...baseRequest(), id: 'alert-1' })).resolves.toEqual(
      expect.objectContaining({
        alert: expect.objectContaining({ status: 'new', occurredAt }),
      }),
    );
    await expect(
      service.acknowledgeAlert({
        ...baseRequest(),
        id: 'alert-1',
        idempotencyKey: 'mobile-ack-contract',
      }),
    ).resolves.toEqual({
      id: 'alert-1',
      status: 'ack',
      acknowledgedAt: acknowledgedAt.toISOString(),
    });

    const refreshed = await service.alerts(listRequest());
    expect(refreshed.rows).toEqual([
      expect.objectContaining({
        id: 'alert-1',
        status: 'ack',
        occurredAt,
        acknowledgedAt: acknowledgedAt.toISOString(),
      }),
    ]);
  });

  it('applies combined Alerts filters to the exact selected-site permission scope', async () => {
    const cameras = [
      {
        id: 'camera-a',
        cameraId: 'camera-a',
        tenantId: 'tenant-a',
        site: 'site-a',
        floorId: 'floor-a',
        zoneId: 'zone-a',
      },
      { id: 'camera-b', cameraId: 'camera-b', tenantId: 'tenant-a', site: 'site-b' },
    ];
    const { service, send } = createService(
      async (owner, command, payload) => {
        if (owner === 'topology' && command === 'cameras.registry') {
          return { tenantId: 'tenant-a', items: cameras };
        }
        if (owner === 'alerts' && command === 'alerts.list') {
          const query = payload.query as Record<string, unknown>;
          return {
            data: [
              {
                id: 'alert-1',
                tenantId: 'tenant-a',
                cameraId: 'camera-a',
                severity: 'critical',
                status: 'open',
                ts: 100,
              },
            ],
            meta: { page: query.page, limit: query.limit, total: 101 },
          };
        }
        throw new Error(`unexpected ${owner}:${command}`);
      },
      async (payload) => ({
        ...aggregateResponse(payload),
        total: 101,
        byStatus: [{ status: 'open', count: 101 }],
        bySeverity: [{ severity: 'critical', count: 101 }],
        byCategory: [{ category: 'security', count: 101 }],
      }),
    );
    const requestPrincipal = principal({
      allowedCameraIds: ['camera-a', 'camera-b'],
      permissionCameraIds: { 'alerts.alerts.read': ['camera-a', 'camera-b'] },
    });
    const query = {
      page: 3,
      limit: 50,
      siteId: 'site-a',
      floorId: 'floor-a',
      zoneId: 'zone-a',
      cameraId: 'camera-a',
      severity: 'critical,high',
      status: 'open,ack',
      type: 'intrusion',
      category: 'security',
      search: 'front door',
      searchTypeAliases: ['intrusion' as const],
      from: 10,
      to: 200,
      order: 'occurredAt_desc' as const,
    };

    const result = await service.alerts({ ...baseRequest(requestPrincipal), query });

    expect(result.meta).toEqual(
      expect.objectContaining({
        page: 3,
        limit: 50,
        total: 101,
        aggregate: expect.objectContaining({ total: 101, completeness: 'complete' }),
      }),
    );
    expect(send).toHaveBeenCalledWith(
      'alerts',
      'alerts.list',
      expect.objectContaining({
        tenantId: 'tenant-a',
        query: expect.objectContaining({
          cameraIds: ['camera-a'],
          severity: 'critical,high',
          status: 'open,ack',
          type: 'intrusion',
          category: 'security',
          query: 'front door',
          searchTypeAliases: ['intrusion'],
          from: 10,
          to: 200,
          order: 'occurredAt_desc',
        }),
      }),
    );
    expect(send).toHaveBeenCalledWith(
      'alerts',
      'alerts.stats',
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraIds: ['camera-a'],
        severity: 'all',
        status: 'open,ack',
        query: 'front door',
        searchTypeAliases: ['intrusion'],
      }),
    );
  });

  it('authenticates and validates aggregate RPC payloads before service dispatch', async () => {
    const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    try {
      const alertAggregate = jest.fn().mockResolvedValue({ total: 71658 });
      const controller = new MobileExperienceController({ alertAggregate } as never, {} as never, {} as never);
      const request = listRequest();
      await expect(controller.alertAggregate(request)).resolves.toEqual({ total: 71658 });
      expect(alertAggregate).toHaveBeenCalledWith(request);
      alertAggregate.mockClear();
      const groupedRequest = { ...request, query: { ...request.query, view: 'incidents', from: 0, to: 3000 } };
      await expect(controller.alertAggregate(groupedRequest)).resolves.toEqual({ total: 71658 });
      expect(alertAggregate).toHaveBeenCalledWith(groupedRequest);
      alertAggregate.mockClear();
      expect(() => controller.alerts(groupedRequest)).toThrow();
      expect(() => controller.alertAggregate({ ...request, internalToken: 'wrong-token' })).toThrow();
      expect(() => controller.alertAggregate({ ...request, query: { ...request.query, from: -1 } })).toThrow();
      expect(alertAggregate).not.toHaveBeenCalled();
    } finally {
      if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
      else process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    }
  });

  it('returns uncapped all-time Home counts without list or presentation reads or a zero comparison', async () => {
    const { service, send } = createService(undefined, async (payload) => ({
      ...aggregateResponse(payload), from: 0, to: 3000, total: 71658,
      byStatus: [{ status: 'new', count: 71000 }, { status: 'ack', count: 658 }],
      bySeverity: [{ severity: 'critical', count: 70831 }, { severity: 'high', count: 827 }],
    }));
    const result = await service.alertAggregate({
      ...listRequest(), query: { page: 3, limit: 1, status: 'new,ack', from: 2000, to: 3000, order: 'occurredAt_desc' },
    });
    expect(result.total).toBe(71658);
    expect(result.bySeverity).toEqual([
      { severity: 'critical', count: 70831 }, { severity: 'high', count: 827 },
    ]);
    expect(result.byStatus).toEqual([{ status: 'new', count: 71000 }, { status: 'ack', count: 658 }]);
    expect(result).not.toHaveProperty('previousWindow');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('alerts', 'alerts.stats', expect.objectContaining({
      tenantId: 'tenant-a', cameraIds: ['camera-a'], severity: 'all', status: 'new,ack',
    }));
  });

  it('keeps aggregate site, camera, status and time filters in both nonzero windows', async () => {
    const { service, send } = createService(async (owner, command) => {
      if (owner !== 'topology' || command !== 'cameras.registry') throw new Error('unexpected list read');
      return { tenantId: 'tenant-a', items: [
        { id: 'camera-a', cameraId: 'camera-a', tenantId: 'tenant-a', site: 'site-a', floorId: 'floor-a', zoneId: 'zone-a' },
        { id: 'camera-b', cameraId: 'camera-b', tenantId: 'tenant-a', site: 'site-b' },
      ] };
    }, async (payload) => ({ ...aggregateResponse(payload), total: payload.from === 1000 ? 4 : 9 }));
    const result = await service.alertAggregate({
      ...listRequest(principal({ allowedCameraIds: ['camera-a', 'camera-b'] })),
      query: { page: 1, limit: 20, siteId: 'site-a', cameraId: 'camera-a', floorId: 'floor-a',
        zoneId: 'zone-a', severity: 'critical', status: 'new,ack', type: 'intrusion',
        category: 'security', search: 'front door', from: 2000, to: 3000, order: 'occurredAt_desc' },
    });
    expect(result.total).toBe(9);
    expect(result.previousWindow).toEqual({ from: 1000, to: 2000, total: 4 });
    const statsCalls = send.mock.calls.filter(([, command]) => command === 'alerts.stats');
    expect(statsCalls.map(([, , payload]) => payload)).toEqual([
      { tenantId: 'tenant-a', cameraIds: ['camera-a'], severity: 'all', status: 'new,ack',
        type: 'intrusion', category: 'security', floorId: 'floor-a', zoneId: 'zone-a', query: 'front door', from: 2000, to: 3000 },
      { tenantId: 'tenant-a', cameraIds: ['camera-a'], severity: 'all', status: 'new,ack',
        type: 'intrusion', category: 'security', floorId: 'floor-a', zoneId: 'zone-a', query: 'front door', from: 1000, to: 2000 },
    ]);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('passes explicit incidents view to owner stats and preserves certified grouped counts', async () => {
    const { service, send } = createService(undefined, async (payload) => ({
      tenantId: 'tenant-a',
      total: 2,
      metric: 'grouped_incidents',
      timeBasis: 'detection_event_time',
      detectionTotal: 5,
      openTotal: 1,
      from: payload.from,
      to: payload.to,
      generatedAt: '2026-10-13T10:00:00.000Z',
      completeness: 'complete',
    }));
    const result = await service.alertAggregate({
      ...listRequest(),
      query: { page: 1, limit: 1, from: 1000, to: 3000, view: 'incidents', severity: 'high,critical', order: 'occurredAt_desc' },
    });
    expect(result).toMatchObject({
      total: 2, metric: 'grouped_incidents', timeBasis: 'detection_event_time',
      detectionTotal: 5, openTotal: 1, from: 1000, to: 3000,
    });
    expect(result).not.toHaveProperty('bySeverity');
    expect(result).not.toHaveProperty('byStatus');
    expect(send).toHaveBeenCalledWith('alerts', 'alerts.stats',
      expect.objectContaining({ view: 'incidents', severity: 'high,critical', cameraIds: ['camera-a'], from: 1000, to: 3000 }));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('rejects raw owner totals for an explicit incidents view', async () => {
    const { service } = createService(undefined, async (payload) => aggregateResponse(payload));
    await expect(service.alertAggregate({
      ...listRequest(),
      query: { page: 1, limit: 1, from: 1000, to: 3000, view: 'incidents', order: 'occurredAt_desc' },
    })).rejects.toThrow();
  });

  it.each([
    { from: 999 }, { to: 3001 }, { metric: 'raw_detections' },
    { timeBasis: 'latest_alert_time' }, { tenantId: 'tenant-b' },
  ])('rejects grouped owner certification for the wrong window, metric or tenant: %j', async (patch) => {
    const { service } = createService(undefined, async () => ({
      tenantId: 'tenant-a', total: 2, metric: 'grouped_incidents', timeBasis: 'detection_event_time',
      from: 1000, to: 3000, generatedAt: '2026-10-13T10:00:00.000Z', completeness: 'complete', ...patch,
    }));
    await expect(service.alertAggregate({ ...listRequest(),
      query: { page: 1, limit: 20, view: 'incidents', from: 1000, to: 3000, order: 'occurredAt_desc' },
    })).rejects.toThrow();
  });

  it('retains explicit detection severity while default aggregate overview remains all', async () => {
    const { service, send } = createService(undefined, async (payload) => ({ ...aggregateResponse(payload), total: 5 }));
    const query = { page: 1, limit: 20, severity: 'high,critical', status: 'new,ack', from: 0, to: 3000, order: 'occurredAt_desc' as const };
    const explicit = await service.alertAggregate({ ...listRequest(), query: { ...query, view: 'detections' } });
    const overview = await service.alertAggregate({ ...listRequest(), query });
    expect(explicit.total).toBe(5);
    expect(overview.total).toBe(5);
    expect(send).toHaveBeenNthCalledWith(1, 'alerts', 'alerts.stats', expect.objectContaining({
      severity: 'high,critical', view: 'detections', status: 'new,ack', from: 0, to: 3000,
    }));
    expect(send).toHaveBeenNthCalledWith(2, 'alerts', 'alerts.stats', expect.objectContaining({ severity: 'all' }));
    expect(send.mock.calls[1][2]).not.toHaveProperty('view');
  });

  it('returns tagged unavailable grouped counts for an empty authorized scope', async () => {
    const { service, send } = createService();
    const result = await service.alertAggregate({ ...listRequest(principal({ allowedCameraIds: [] })),
      query: { page: 1, limit: 20, view: 'incidents', from: 0, to: 3000, order: 'occurredAt_desc' },
    });
    expect(result).toEqual({ total: 0, metric: 'grouped_incidents', timeBasis: 'detection_event_time',
      from: 0, to: 3000, generatedAt: expect.any(String), completeness: 'unavailable' });
    expect(result).not.toHaveProperty('openTotal');
    expect(result).not.toHaveProperty('bySeverity');
    expect(send).not.toHaveBeenCalled();
  });

  it('preserves exact grouped camera scope and partial completeness without enriching presentation', async () => {
    const { service, send } = createService(async (owner, command) => {
      if (owner !== 'topology' || command !== 'cameras.registry') throw new Error('unexpected list read');
      return { tenantId: 'tenant-a', items: [
        { id: 'camera-a', cameraId: 'camera-a', tenantId: 'tenant-a', site: 'site-a' },
        { id: 'camera-b', cameraId: 'camera-b', tenantId: 'tenant-a', site: 'site-b' },
      ] };
    }, async (payload) => ({ tenantId: 'tenant-a', total: 2, metric: 'grouped_incidents',
      timeBasis: 'detection_event_time', from: payload.from, to: payload.to,
      generatedAt: '2026-10-13T10:00:00.000Z', completeness: 'partial' }));
    const result = await service.alertAggregate({ ...listRequest(principal({ allowedCameraIds: ['camera-a', 'camera-b'] })),
      query: { page: 1, limit: 20, siteId: 'site-a', view: 'incidents', from: 0, to: 3000, order: 'occurredAt_desc' },
    });
    expect(result.completeness).toBe('partial');
    expect(send).toHaveBeenLastCalledWith('alerts', 'alerts.stats', expect.objectContaining({ cameraIds: ['camera-a'] }));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('keeps an empty aggregate scope unavailable without owner calls', async () => {
    const { service, send } = createService();
    const result = await service.alertAggregate(listRequest(principal({ allowedCameraIds: [] })));
    expect(result).toMatchObject({ completeness: 'unavailable', byStatus: [], bySeverity: [], byCategory: [] });
    expect(result).not.toHaveProperty('metric');
    expect(send).not.toHaveBeenCalled();
  });

  it('propagates primary aggregate failures and rejects conflicting owner tenants', async () => {
    const failed = createService(undefined, async () => { throw new Error('owner unavailable'); });
    await expect(failed.service.alertAggregate(listRequest())).rejects.toThrow('owner unavailable');
    const conflicting = createService(undefined, async (payload) => ({ ...aggregateResponse(payload), tenantId: 'tenant-b' }));
    await expect(conflicting.service.alertAggregate(listRequest())).rejects.toMatchObject({
      error: { statusCode: 502, message: 'mobile_owner_tenant_mismatch' },
    });
    const denied = createService();
    await expect(denied.service.alertAggregate(listRequest(principal({ tenantId: 'tenant-b' }))))
      .rejects.toBeInstanceOf(RpcException);
    expect(denied.send).not.toHaveBeenCalled();
  });

  it('retains the current aggregate if the optional previous owner window fails', async () => {
    const { service, send } = createService(undefined, async (payload) => {
      if (payload.from === 1000) throw new Error('previous unavailable');
      return { ...aggregateResponse(payload), total: 9 };
    });
    const result = await service.alertAggregate({
      ...listRequest(), query: { page: 1, limit: 20, from: 2000, to: 3000, order: 'occurredAt_desc' },
    });
    expect(result.total).toBe(9);
    expect(result).not.toHaveProperty('previousWindow');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('shares concurrent page statistics without caching settled results or merging scopes', async () => {
    let releaseStats!: () => void;
    let allListsStarted!: () => void;
    const blocked = new Promise<void>((resolve) => { releaseStats = resolve; });
    const listsStarted = new Promise<void>((resolve) => { allListsStarted = resolve; });
    let lists = 0;
    const stats = jest.fn(async (payload: Record<string, unknown>) => {
      await blocked;
      return { ...aggregateResponse(payload), total: 69887 };
    });
    const { service } = createService(async (_owner, command, payload) => {
      if (command !== 'alerts.list') throw new Error(`unexpected ${command}`);
      if (++lists === 4) allListsStarted();
      return { data: [], meta: { ...(payload.query as object), total: 69887 } };
    }, stats);
    const pages = [1, 2, 3, 4].map((page) => service.alerts({
      ...listRequest(), query: { ...listRequest().query, page, limit: 50, status: 'new,ack', from: 100, to: 200 },
    }));
    await listsStarted;
    expect(stats).toHaveBeenCalledTimes(1);
    releaseStats();
    const responses = await Promise.all(pages);
    expect(responses.map((response) => response.meta.page)).toEqual([1, 2, 3, 4]);
    expect(responses.every((response) => response.meta.aggregate.total === 69887)).toBe(true);
    expect(stats).toHaveBeenCalledTimes(2);
    expect(responses.every((response) => response.meta.aggregate.previousWindow?.total === 69887)).toBe(true);
    await service.alerts({ ...listRequest(), query: { ...listRequest().query, page: 2, limit: 50, status: 'new,ack', from: 100, to: 200 } });
    expect(stats).toHaveBeenCalledTimes(4);
    await Promise.all([
      service.alerts({ ...listRequest(), query: { ...listRequest().query, page: 1, limit: 50, status: 'new', from: 100, to: 200 } }),
      service.alerts({ ...listRequest(), query: { ...listRequest().query, page: 1, limit: 50, status: 'ack', from: 100, to: 200 } }),
    ]);
    expect(stats).toHaveBeenCalledTimes(8);
  });

  it('keeps concurrent tenant, camera and time scopes independent', async () => {
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'tenant-a,tenant-b';
    let releaseStats!: () => void;
    let allListsStarted!: () => void;
    const blocked = new Promise<void>((resolve) => { releaseStats = resolve; });
    const listsStarted = new Promise<void>((resolve) => { allListsStarted = resolve; });
    let lists = 0;
    const stats = jest.fn(async (payload: Record<string, unknown>) => {
      await blocked;
      const total = payload.tenantId === 'tenant-b' ? 2
        : (payload.cameraIds as string[])[0] === 'camera-b' ? 3
        : payload.to === 1 ? 4 : 1;
      return { ...aggregateResponse(payload), from: 0, to: 0, total };
    });
    const { service } = createService(async (_owner, command, payload) => {
      if (command !== 'alerts.list') throw new Error(`unexpected ${command}`);
      if (++lists === 4) allListsStarted();
      return { data: [], meta: { ...(payload.query as object), total: 0 } };
    }, stats);
    const request = { ...listRequest(), query: { ...listRequest().query, page: 1, limit: 50, status: 'new,ack', from: 0, to: 0 } };
    const requests = [
      request,
      { ...request, tenantId: 'tenant-b', principal: principal({ tenantId: 'tenant-b' }) },
      { ...request, principal: principal({ allowedCameraIds: ['camera-b'] }) },
      { ...request, query: { ...request.query, to: 1 } },
    ];
    const responses = requests.map((item) => service.alerts(item));
    await listsStarted;
    expect(stats).toHaveBeenCalledTimes(4);
    releaseStats();
    expect((await Promise.all(responses)).map((response) => response.meta.aggregate.total)).toEqual([1, 2, 3, 4]);
  });

  it('retries an owner statistics failure on the next read', async () => {
    const stats = jest.fn()
      .mockRejectedValueOnce(new Error('owner unavailable'))
      .mockImplementation(async (payload) => ({ ...aggregateResponse(payload), from: 0, to: 0 }));
    const { service } = createService(async (_owner, command, payload) => {
      if (command !== 'alerts.list') throw new Error(`unexpected ${command}`);
      return { data: [], meta: { ...(payload.query as object), total: 0 } };
    }, stats);
    await expect(service.alerts(listRequest())).rejects.toThrow('owner unavailable');
    await expect(service.alerts(listRequest())).resolves.toMatchObject({ meta: { total: 0 } });
    expect(stats).toHaveBeenCalledTimes(2);
  });

  it('keeps authoritative aggregate totals invariant while list pages load', async () => {
    const { service } = createService(
      async (_owner, command, payload) => {
        if (command !== 'alerts.list') throw new Error(`unexpected ${command}`);
        const query = payload.query as { page: number; limit: number };
        return {
          data: [],
          meta: { page: query.page, limit: query.limit, total: 101 },
        };
      },
      async (payload) => ({ ...aggregateResponse(payload), total: 101 }),
    );

    const first = await service.alerts(listRequest());
    const third = await service.alerts({
      ...listRequest(),
      query: { page: 3, limit: 50, order: 'occurredAt_desc' },
    });

    const { generatedAt: _firstGeneratedAt, to: _firstTo, ...firstStable } = first.meta.aggregate;
    const { generatedAt: _thirdGeneratedAt, to: _thirdTo, ...thirdStable } = third.meta.aggregate;
    expect(firstStable).toEqual(thirdStable);
    expect(first.meta.aggregate).toEqual(expect.objectContaining({ total: 101 }));
    expect(first.meta.total).toBe(101);
    expect(third.meta.total).toBe(101);
  });

  it('carries the type breakdown and compares against the window before this one', async () => {
    const statsWindows: Array<{ from?: number; to?: number }> = [];
    const { service, send } = createService(
      async (_owner, command, payload) => {
        if (command !== 'alerts.list') throw new Error(`unexpected ${command}`);
        const query = payload.query as { page: number; limit: number };
        return { data: [], meta: { ...query, total: 0 } };
      },
      async (payload) => {
        statsWindows.push({ from: payload.from as number, to: payload.to as number });
        return {
          ...aggregateResponse(payload),
          total: payload.from === 1000 ? 4 : 9,
          byType: [
            { type: 'intrusion', count: 6 },
            { type: 'door_held_open', count: 3 },
          ],
        };
      },
    );

    const result = await service.alerts({
      ...listRequest(),
      query: { page: 1, limit: 20, from: 2000, to: 3000, order: 'occurredAt_desc' },
    });

    expect(result.meta.aggregate.byType).toEqual([
      { type: 'intrusion', count: 6 },
      { type: 'door_held_open', count: 3 },
    ]);
    // The previous window is the same length, immediately before, and its total
    // is the owner's answer for it — not the current total reused.
    expect(result.meta.aggregate.previousWindow).toEqual({ from: 1000, to: 2000, total: 4 });
    expect(statsWindows).toEqual([
      { from: 2000, to: 3000 },
      { from: 1000, to: 2000 },
    ]);
    // Same scope and same filters, or the two totals are not comparable.
    expect(send).toHaveBeenLastCalledWith(
      'alerts',
      'alerts.stats',
      expect.objectContaining({ tenantId: 'tenant-a', cameraIds: ['camera-a'], severity: 'all' }),
    );
  });

  it('omits the breakdown and the comparison rather than inventing either', async () => {
    let statsCalls = 0;
    const { service } = createService(
      async (_owner, command, payload) => {
        if (command !== 'alerts.list') throw new Error(`unexpected ${command}`);
        const query = payload.query as { page: number; limit: number };
        return { data: [], meta: { ...query, total: 0 } };
      },
      async (payload) => {
        statsCalls += 1;
        if (statsCalls > 1) throw new Error('owner down');
        return { ...aggregateResponse(payload), total: 9 };
      },
    );

    const result = await service.alerts({
      ...listRequest(),
      query: { page: 1, limit: 20, from: 2000, to: 3000, order: 'occurredAt_desc' },
    });

    expect(result.meta.aggregate.total).toBe(9);
    expect(result.meta.aggregate).not.toHaveProperty('byType');
    expect(result.meta.aggregate).not.toHaveProperty('previousWindow');
  });

  it('fails closed when the Alerts aggregate carries another tenant', async () => {
    const { service } = createService(
      async (_owner, command, payload) => {
        if (command !== 'alerts.list') throw new Error(`unexpected ${command}`);
        const query = payload.query as { page: number; limit: number };
        return { data: [], meta: { ...query, total: 0 } };
      },
      async (payload) => ({ ...aggregateResponse(payload), tenantId: 'tenant-b' }),
    );

    await expect(service.alerts(listRequest())).rejects.toMatchObject({
      error: { statusCode: 502, message: 'mobile_owner_tenant_mismatch' },
    });
  });

  it.each([
    ['list', undefined],
    ['list', 'tenant-b'],
    ['detail', undefined],
    ['detail', 'tenant-b'],
    ['acknowledge', undefined],
    ['acknowledge', 'tenant-b'],
  ] as const)(
    'fails closed when Alerts %s omits or conflicts on tenant (%s)',
    async (kind, ownerTenant) => {
      const row = {
        id: 'alert-1',
        ...(ownerTenant ? { tenantId: ownerTenant } : {}),
        cameraId: 'camera-a',
        severity: 'high',
        status: 'new',
        ts: 1780000000000,
      };
      const { service } = createService(async (_owner, command) =>
        command === 'alerts.list' ? { data: [row], meta: { page: 1, limit: 20, total: 1 } } : row,
      );
      const action =
        kind === 'list'
          ? service.alerts(listRequest())
          : kind === 'detail'
            ? service.alertDetail({ ...baseRequest(), id: 'alert-1' })
            : service.acknowledgeAlert({
                ...baseRequest(),
                id: 'alert-1',
                idempotencyKey: 'mobile-ack-contract',
              });

      await expect(action).rejects.toMatchObject({
        error: { statusCode: 502, message: 'mobile_owner_tenant_mismatch' },
      });
    },
  );

  it('passes explicit tenant and camera scope to the durable recordings owner', async () => {
    const { service, send } = createService(async () => ({
      data: [
        {
          id: 'rec-1',
          tenantId: 'tenant-a',
          cameraId: 'camera-a',
          cameraName: 'Camera A',
          tStart: 1780000000000,
          tEnd: 1780000060000,
          hasMedia: true,
        },
      ],
      meta: { page: 1, limit: 20, total: 1 },
    }));
    const result = await service.recordings({
      ...listRequest(),
      query: { page: 1, limit: 20, order: 'startedAt_desc' },
    });
    expect(result.rows).toEqual([
      expect.objectContaining({
        recordingId: 'rec-1',
        camera: expect.objectContaining({ resourceId: 'camera-a' }),
      }),
    ]);
    expect(send).toHaveBeenCalledWith(
      'recordings',
      'recordings.list',
      expect.objectContaining({
        tenantId: 'tenant-a',
        query: expect.objectContaining({ cameraIds: ['camera-a'] }),
      }),
    );
  });

  it('reads one recording through the owner with exact tenant and camera scope', async () => {
    const { service, send } = createService(async () => ({
      id: 'rec-51',
      tenantId: 'tenant-a',
      cameraId: 'camera-a',
      cameraName: 'Camera A',
      tStart: 1780000000000,
      tEnd: 1780000060000,
      hasMedia: true,
      status: 'ready',
    }));

    await expect(service.recordingDetail({ ...baseRequest(), id: 'rec-51' })).resolves.toEqual(
      expect.objectContaining({ id: 'rec-51', cameraId: 'camera-a' }),
    );
    expect(send).toHaveBeenCalledWith('recordings', 'recordings.get', {
      tenantId: 'tenant-a',
      id: 'rec-51',
      allowedCameraIds: ['camera-a'],
    });
  });

  it('keeps a partially available dashboard useful and emits owner warnings', async () => {
    process.env.MOBILE_LNPR_ENABLED = 'true';
    const { service } = createService(async (owner, command) => {
      if (owner === 'analytics') throw new Error('snapshot down');
      if (owner === 'alerts') throw new Error('alerts down');
      if (owner === 'lpr') throw new Error('lpr down');
      if (owner === 'topology' && command === 'cameras.registry') {
        return {
          tenantId: 'tenant-a',
          items: [
            {
              id: 'camera-a',
              cameraId: 'camera-a',
              tenantId: 'tenant-a',
              name: 'Gate',
              site: 'site-a',
              status: 'online',
            },
          ],
        };
      }
      if (owner === 'recordings') {
        return {
          data: [
            {
              id: 'rec-1',
              tenantId: 'tenant-a',
              cameraId: 'camera-a',
              cameraName: 'Camera A',
              tStart: 1780000000000,
              tEnd: 1780000060000,
              hasMedia: true,
              status: 'ready',
            },
          ],
          meta: { page: 1, limit: 5, total: 1 },
        };
      }
      throw new Error(`unexpected ${owner}:${command}`);
    });

    const result = await service.dashboard(listRequest());
    expect(result.cameras).toEqual({
      total: 1,
      online: 1,
      offline: 0,
      needsAttention: 0,
    });
    expect(result.p0.onlineCameras).toEqual(
      expect.objectContaining({
        completeness: 'unavailable',
        freshness: expect.objectContaining({ reasonCode: 'owner_unavailable' }),
      }),
    );
    expect(result.p0.needsAttention).toEqual(
      expect.objectContaining({
        completeness: 'unavailable',
        freshness: expect.objectContaining({ reasonCode: 'owner_unavailable' }),
      }),
    );
    expect(result.p0.incidents).toEqual(
      expect.objectContaining({
        completeness: 'unavailable',
        freshness: expect.objectContaining({ reasonCode: 'owner_unavailable' }),
      }),
    );
    expect(result.recentRecordings).toHaveLength(1);
    expect(result.ownerSnapshot).toBeNull();
    expect(result.lprSummary).toBeNull();
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        'dashboard_snapshot_unavailable',
        'alerts_unavailable',
        'lpr_summary_unavailable',
      ]),
    );
    expect(result.warnings).not.toContain('cameras_unavailable');
    expect(result.warnings).not.toContain('recordings_unavailable');
  });

  it('uses authorized live telemetry instead of stale topology health on the dashboard', async () => {
    const { service, send } = createService(async (owner, command) => {
      if (owner === 'topology' && command === 'cameras.registry') {
        return {
          tenantId: 'tenant-a',
          items: [
            {
              id: 'registry-a',
              cameraId: 'camera-a',
              tenantId: 'tenant-a',
              name: 'Gate',
              site: 'site-a',
              status: 'degraded',
            },
          ],
        };
      }
      if (owner === 'analytics' && command === 'live.cameras') {
        return {
          tenantId: 'tenant-a',
          items: [
            {
              id: 'live-a',
              cameraId: 'camera-a',
              tenantId: 'tenant-a',
              name: 'Gate',
              siteId: 'site-a',
              status: 'online',
            },
            {
              id: 'live-b',
              cameraId: 'camera-b',
              tenantId: 'tenant-a',
              name: 'Unauthorized',
              status: 'online',
            },
          ],
        };
      }
      if (owner === 'analytics' && command === 'dashboard.snapshot')
        return { tenantId: 'tenant-a' };
      if (owner === 'alerts') return { data: [], meta: { page: 1, limit: 20, total: 0 } };
      if (owner === 'recordings') return { data: [], meta: { page: 1, limit: 5, total: 0 } };
      throw new Error(`unexpected ${owner}:${command}`);
    });

    const result = await service.dashboard(listRequest());

    expect(result.cameras).toEqual({ total: 1, online: 1, offline: 0, needsAttention: 0 });
    expect(result.p0.onlineCameras).toEqual(expect.objectContaining({ total: 1 }));
    expect(result.p0.needsAttention).toEqual(expect.objectContaining({ total: 0 }));
    expect(result.p0.incidents).toEqual(expect.objectContaining({ total: 0 }));
    expect(result.quickLive).toEqual([
      expect.objectContaining({ id: 'live-a', name: 'Gate', status: 'online' }),
    ]);
    expect(send).toHaveBeenCalledWith(
      'analytics',
      'live.cameras',
      expect.objectContaining({ tenantId: 'tenant-a' }),
    );
  });

  it('intersects every dashboard owner with the selected site and preserves camera aliases', async () => {
    process.env.MOBILE_LNPR_ENABLED = 'true';
    const { service, send } = createService(async (owner, command) => {
      if (owner === 'topology' && command === 'cameras.registry') {
        return {
          tenantId: 'tenant-a',
          items: [
            {
              id: 'registry-site-a',
              cameraId: 'transport-site-a',
              tenantId: 'tenant-a',
              name: 'Site A Gate',
              siteId: 'site-a',
              agentId: 'floor-a',
              zoneId: 'zone-a',
              status: 'online',
            },
            {
              id: 'registry-site-a-other-floor',
              cameraId: 'transport-site-a-other-floor',
              tenantId: 'tenant-a',
              name: 'Site A Upper Floor',
              siteId: 'site-a',
              agentId: 'floor-b',
              zoneId: 'zone-b',
              status: 'online',
            },
            {
              id: 'registry-site-b',
              cameraId: 'transport-site-b',
              tenantId: 'tenant-a',
              name: 'Site B Gate',
              siteId: 'site-b',
              agentId: 'floor-b',
              zoneId: 'zone-b',
              status: 'online',
            },
          ],
        };
      }
      if (owner === 'analytics' && command === 'dashboard.snapshot') {
        return {
          tenantId: 'tenant-a',
          generatedAt: '2030-01-01T00:00:00.000Z',
          activeAlerts: 99,
        };
      }
      if (owner === 'analytics' && command === 'live.cameras') {
        return {
          tenantId: 'tenant-a',
          items: [
            {
              id: 'live-site-a',
              cameraId: 'transport-site-a',
              tenantId: 'tenant-a',
              name: 'Site A Gate',
              status: 'online',
            },
            {
              id: 'live-site-b',
              cameraId: 'transport-site-b',
              tenantId: 'tenant-a',
              name: 'Site B Gate',
              status: 'online',
            },
          ],
        };
      }
      if (owner === 'alerts') {
        return {
          data: [
            {
              id: 'alert-site-a',
              tenantId: 'tenant-a',
              cameraId: 'transport-site-a',
              severity: 'critical',
              status: 'open',
            },
            {
              id: 'alert-site-b',
              tenantId: 'tenant-a',
              cameraId: 'transport-site-b',
              severity: 'critical',
              status: 'open',
            },
          ],
          meta: { page: 1, limit: 20, total: 2 },
        };
      }
      if (owner === 'recordings') {
        return {
          data: [
            {
              id: 'recording-site-a',
              tenantId: 'tenant-a',
              cameraId: 'transport-site-a',
              cameraName: 'Site A Camera',
              tStart: 1780000000000,
              tEnd: 1780000060000,
              hasMedia: true,
            },
            {
              id: 'recording-site-b',
              tenantId: 'tenant-a',
              cameraId: 'transport-site-b',
              cameraName: 'Site B Camera',
              tStart: 1780000000000,
              tEnd: 1780000060000,
              hasMedia: true,
            },
          ],
          meta: { page: 1, limit: 5, total: 2 },
        };
      }
      if (owner === 'lpr') {
        return { tenantId: 'tenant-a', totalVisits: 1, uniqueVehicles: 1 };
      }
      throw new Error(`unexpected ${owner}:${command}`);
    });
    const requestPrincipal = principal({
      permissions: ['dashboard.snapshots.read'],
      scopedPermissions: ['alerts.alerts.read', 'recording.files.read', 'analytics.lnpr.read'],
      allowedCameraIds: [
        'registry-site-a',
        'transport-site-a',
        'registry-site-a-other-floor',
        'transport-site-a-other-floor',
        'registry-site-b',
        'transport-site-b',
      ],
      permissionCameraIds: {
        'dashboard.snapshots.read': [
          'registry-site-a',
          'registry-site-a-other-floor',
          'registry-site-b',
        ],
        'alerts.alerts.read': [
          'transport-site-a',
          'transport-site-a-other-floor',
          'transport-site-b',
        ],
        'recording.files.read': [
          'registry-site-a',
          'registry-site-a-other-floor',
          'registry-site-b',
        ],
        'analytics.lnpr.read': [
          'transport-site-a',
          'transport-site-a-other-floor',
          'transport-site-b',
        ],
      },
    });

    const result = await service.dashboard({
      ...listRequest(requestPrincipal),
      query: {
        page: 1,
        limit: 20,
        siteId: 'site-a',
        floorId: 'floor-a',
        zoneId: 'zone-a',
      },
    });

    const selectedAliases = ['registry-site-a', 'transport-site-a'];
    expect(send).toHaveBeenCalledWith(
      'analytics',
      'dashboard.snapshot',
      expect.objectContaining({
        tenantId: 'tenant-a',
        siteId: 'site-a',
        floorId: 'floor-a',
        zoneId: 'zone-a',
        allowedCameraIds: selectedAliases,
      }),
    );
    expect(send).toHaveBeenCalledWith(
      'alerts',
      'alerts.list',
      expect.objectContaining({
        query: expect.objectContaining({ cameraIds: selectedAliases }),
      }),
    );
    expect(send).toHaveBeenCalledWith(
      'recordings',
      'recordings.list',
      expect.objectContaining({
        query: expect.objectContaining({ cameraIds: selectedAliases }),
      }),
    );
    expect(send).toHaveBeenCalledWith(
      'lpr',
      'lpr.visit_summary',
      expect.objectContaining({ allowedCameraIds: selectedAliases }),
    );
    expect(result.activeAlerts).toBe(1);
    expect(result.ownerSnapshot).not.toHaveProperty('activeAlerts');
    expect(result.criticalEvents).toEqual([
      expect.objectContaining({ id: 'alert-site-a', cameraId: 'transport-site-a' }),
    ]);
    expect(result.recentIncidents).toEqual([
      expect.objectContaining({ id: 'alert-site-a', cameraId: 'transport-site-a' }),
    ]);
    expect(result.recentRecordings).toEqual([
      expect.objectContaining({ id: 'recording-site-a', cameraId: 'transport-site-a' }),
    ]);
    expect(result.quickLive).toEqual([
      expect.objectContaining({ id: 'live-site-a', name: 'Site A Gate' }),
    ]);
    expect(JSON.stringify(result)).not.toContain('site-b');
    expect(JSON.stringify(send.mock.calls)).not.toContain('registry-site-a-other-floor');
  });

  it('omits dashboard domains that the principal cannot read', async () => {
    process.env.MOBILE_LNPR_ENABLED = 'true';
    const { service, send } = createService(async (owner, command) => {
      if (owner === 'topology' && command === 'cameras.registry') {
        return {
          tenantId: 'tenant-a',
          items: [{ id: 'camera-a', tenantId: 'tenant-a', status: 'online' }],
        };
      }
      if (owner === 'analytics' && command === 'dashboard.snapshot')
        return { tenantId: 'tenant-a' };
      if (owner === 'analytics' && command === 'live.cameras') {
        return {
          tenantId: 'tenant-a',
          items: [{ id: 'camera-a', tenantId: 'tenant-a', status: 'online' }],
        };
      }
      throw new Error(`unauthorized owner call ${owner}:${command}`);
    });

    const result = await service.dashboard(
      listRequest(principal({ permissions: ['dashboard.snapshots.read'] })),
    );

    expect(result.sections).toEqual(
      expect.objectContaining({ alerts: 'forbidden', recordings: 'forbidden', lpr: 'forbidden' }),
    );
    expect(result.criticalEvents).toEqual([]);
    expect(result.recentRecordings).toEqual([]);
    expect(result.lprSummary).toBeNull();
    expect(result.warnings).toEqual(
      expect.arrayContaining(['alerts_forbidden', 'recordings_forbidden', 'lpr_forbidden']),
    );
    expect(
      send.mock.calls.some(
        ([owner]) => owner === 'alerts' || owner === 'recordings' || owner === 'lpr',
      ),
    ).toBe(false);
  });

  it('composes bounded analytics from owners within the selected camera scope', async () => {
    process.env.MOBILE_LNPR_ENABLED = 'true';
    const { service, send } = createService(async (owner, command) => {
      if (owner === 'topology' && command === 'cameras.registry') {
        return {
          data: [
            { tenantId: 'tenant-a', id: 'camera-a', siteId: 'site-a', status: 'online' },
            { tenantId: 'tenant-a', id: 'camera-b', siteId: 'site-b', status: 'online' },
          ],
        };
      }
      if (owner === 'analytics' && command === 'analytics.kpis') {
        return { totalVisitors: 12, currentOccupancy: 4, avgDwellMinutes: 8, activeZones: 2 };
      }
      if (owner === 'analytics' && command === 'analytics.trends') {
        return { range: 'week', data: [{ _id: '2026-07-18', entries: 7, exits: 3 }] };
      }
      if (owner === 'analytics' && command === 'analytics.floor_traffic') {
        return { data: [{ _id: 'floor-a', totalIn: 9 }] };
      }
      if (owner === 'analytics' && command === 'live.cameras') {
        // Match the Analytics owner's canonical live-camera row shape: the
        // tenant is bound by the internal request and is not repeated per row.
        return { data: [{ id: 'camera-a', status: 'online' }] };
      }
      if (owner === 'lpr' && command === 'lpr.visit_summary') {
        return {
          tenantId: 'tenant-a',
          totalVisits: 5,
          uniqueVehicles: 4,
          monitoredHits: 1,
          restrictedHits: 0,
          averageDwellMinutes: 3,
        };
      }
      return { data: [] };
    });
    const analyticsPrincipal = principal({
      permissions: ['analytics.kpis.read', 'alerts.alerts.read', 'analytics.lnpr.read'],
      allowedCameraIds: ['camera-a', 'camera-b'],
      permissionCameraIds: {
        'analytics.kpis.read': ['camera-a', 'camera-b'],
        'alerts.alerts.read': ['camera-a', 'camera-b'],
        'analytics.lnpr.read': ['camera-a', 'camera-b'],
      },
    });

    const result = await service.analytics({
      ...baseRequest(analyticsPrincipal),
      query: { siteId: 'site-a', window: '7d' },
    });

    expect(Object.keys(result).sort()).toEqual(['generatedAt', 'scope', 'sections']);
    expect(result.scope.cameraIds).toEqual(['camera-a']);
    expect(result.sections.overview).toMatchObject({
      status: 'available',
      metrics: expect.arrayContaining([{ key: 'totalVisitors', value: 12 }]),
    });
    expect(result.sections.overview.metrics).not.toContainEqual(
      expect.objectContaining({ key: 'currentOccupancy' }),
    );
    expect(result.sections.occupancy.metrics).toEqual([
      { key: 'avgDwellMinutes', value: 8 },
      { key: 'activeZones', value: 2 },
    ]);
    expect(result.sections.occupancy.buckets).toEqual([
      { key: 'floor-a', value: 9, category: 'floor' },
    ]);
    expect(result.sections.cameras.cameras).toHaveLength(1);
    expect(result.sections.lpr.metrics).toContainEqual({ key: 'totalVisits', value: 5 });
    expect(send).toHaveBeenCalledWith(
      'analytics',
      'analytics.kpis',
      expect.objectContaining({ allowedCameraIds: ['camera-a'] }),
    );
  });

  it.each([
    ['alerts', 'alerts', 'alerts.list'],
    ['recordings', 'recordings', 'recordings.list'],
    ['lprVisits', 'lpr', 'lpr.visit_sessions'],
  ] as const)(
    'applies the complete selected-site camera scope before %s owner pagination',
    async (method, ownerName, commandName) => {
      process.env.MOBILE_LNPR_ENABLED = 'true';
      const cameras = Array.from({ length: 75 }, (_, index) => ({
        id: `camera-${index + 1}`,
        cameraId: `camera-${index + 1}`,
        tenantId: 'tenant-a',
        site: index < 60 ? 'site-a' : 'site-b',
      }));
      const requestedPage = { page: 2, limit: 20, siteId: 'site-a' };
      const { service, send } = createService(async (owner, command) => {
        if (owner === 'topology' && command === 'cameras.registry') {
          return { tenantId: 'tenant-a', items: cameras };
        }
        if (owner === ownerName && command === commandName) {
          return {
            data: [],
            meta: {
              page: 2,
              limit: 20,
              total: 60,
              ...(ownerName === 'lpr'
                ? {
                    aggregate: {
                      total: 60,
                      byDisposition: [],
                      generatedAt: '2026-07-17T00:00:00.000Z',
                      completeness: 'complete',
                    },
                  }
                : {}),
            },
          };
        }
        throw new Error(`unexpected ${owner}:${command}`);
      });
      const request = {
        ...listRequest(principal({ allowedCameraIds: cameras.map((camera) => camera.id) })),
        query: requestedPage,
      };

      const result = await service[method](request as never);

      expect(result.meta).toEqual(expect.objectContaining({ page: 2, limit: 20, total: 60 }));
      if (method === 'alerts') {
        expect(result.meta).toEqual(
          expect.objectContaining({
            aggregate: expect.objectContaining({ completeness: 'complete' }),
          }),
        );
      }
      const ownerCall = send.mock.calls.find(
        ([owner, command]) => owner === ownerName && command === commandName,
      );
      expect(ownerCall).toBeDefined();
      const payload = ownerCall?.[2] as Record<string, unknown>;
      const cameraIds =
        ownerName === 'lpr'
          ? payload.allowedCameraIds
          : (payload.query as Record<string, unknown>).cameraIds;
      expect(cameraIds).toEqual(cameras.slice(0, 60).map((camera) => camera.id));
      expect(JSON.stringify(payload)).not.toContain('camera-61');
    },
  );

  it('fails closed when authoritative site context carries another tenant', async () => {
    const { service, send } = createService(async () => ({
      tenantId: 'tenant-a',
      items: [{ id: 'camera-a', cameraId: 'camera-a', tenantId: 'tenant-b', site: 'site-a' }],
    }));

    await expect(
      service.alerts({
        ...listRequest(),
        query: { page: 1, limit: 20, siteId: 'site-a', order: 'occurredAt_desc' },
      }),
    ).rejects.toMatchObject({
      error: { statusCode: 502, message: 'mobile_owner_tenant_mismatch' },
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('marks the alert aggregate unavailable instead of claiming zero when no camera scope resolves', async () => {
    const { service, send } = createService();
    const result = await service.alerts(listRequest(principal({ allowedCameraIds: [] })));
    expect(send).not.toHaveBeenCalled();
    const aggregate = (result.meta as { aggregate?: { completeness?: string } }).aggregate;
    expect(aggregate?.completeness).toBe('unavailable');
  });

  it('marks an empty recordings page unavailable instead of claiming the site has no footage', async () => {
    const { service, send } = createService();
    const result = await service.recordings({
      ...listRequest(principal({ allowedCameraIds: [] })),
      query: { page: 1, limit: 20, order: 'startedAt_desc' },
    });
    expect(send).not.toHaveBeenCalled();
    expect(result.rows).toEqual([]);
    const meta = result.meta as { total: number; p0State?: Record<string, unknown> };
    expect(meta.total).toBe(0);
    expect(meta.p0State).toEqual(
      expect.objectContaining({ availability: 'unavailable', completeness: 'unavailable' }),
    );
  });

  it('fails closed when a paged owner omits stable paging metadata', async () => {
    const { service } = createService(async () => ({ data: [], meta: { total: 0 } }));
    await expect(service.alerts(listRequest())).rejects.toMatchObject({
      error: { statusCode: 502, message: 'mobile_owner_page_contract_invalid' },
    });
  });

  it.each([
    ['kgf-studio', 'kgf-registry-gate', 'kgf-transport-gate', 'KA01AB1234'],
    ['pukalakkatt-builders', 'puka-registry-entry', 'puka-transport-entry', 'KL07CD5678'],
  ])(
    'keeps %s LNPR identity, aliases, plate masking, and aggregate isolated',
    async (tenantId, registryId, transportId, plateText) => {
      process.env.MOBILE_LNPR_ENABLED = 'true';
      process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'kgf-studio,pukalakkatt-builders';
      const { service, send } = createService(async (owner, command, payload) => {
        expect(payload.tenantId).toBe(tenantId);
        if (owner === 'topology' && command === 'cameras.registry') {
          return {
            tenantId,
            items: [
              {
                id: registryId,
                cameraId: transportId,
                tenantId,
                siteId: `${tenantId}-site`,
                floorId: `${tenantId}-floor`,
                zoneId: `${tenantId}-zone`,
              },
            ],
          };
        }
        if (owner === 'lpr' && command === 'lpr.visit_sessions') {
          return {
            data: [
              {
                tenantId,
                id: `${tenantId}-visit`,
                cameraId: transportId,
                siteId: `${tenantId}-site`,
                floorId: `${tenantId}-floor`,
                zoneId: `${tenantId}-zone`,
                plateText,
                occurredAt: '2026-07-17T01:02:03.000Z',
                relationRefs: {
                  alertRef: `${tenantId}:alert:1`,
                  recordingRef: 'gs://forbidden-bucket/object',
                  evidenceRef: 'https://forbidden.example/evidence',
                },
              },
            ],
            meta: {
              page: 1,
              limit: 20,
              total: 1,
              aggregate: {
                total: 1,
                byDisposition: [{ disposition: 'unreviewed', count: 1 }],
                generatedAt: '2026-07-17T01:02:04.000Z',
                completeness: 'complete',
              },
            },
          };
        }
        throw new Error(`unexpected ${owner}:${command}`);
      });
      const requestPrincipal = principal({
        tenantId,
        permissions: ['analytics.lnpr.read'],
        scopedPermissions: [],
        allowedCameraIds: [registryId],
        permissionCameraIds: { 'analytics.lnpr.read': [registryId] },
      });
      const result = await service.lprVisits({
        internalToken: 'test-token',
        tenantId,
        principal: requestPrincipal,
        sourceIp: '127.0.0.1',
        query: {
          page: 1,
          limit: 20,
          siteId: `${tenantId}-site`,
          floorId: `${tenantId}-floor`,
          order: 'occurredAt_desc',
        },
      });

      expect(result.rows).toEqual([
        expect.objectContaining({
          id: `${tenantId}-visit`,
          cameraId: transportId,
          plateText: `****${plateText.slice(-4)}`,
        }),
      ]);
      expect(result.rows[0]).not.toHaveProperty('relationRefs');
      expect((result.meta as { aggregate?: unknown }).aggregate).toEqual(
        expect.objectContaining({ total: 1, completeness: 'complete' }),
      );
      const ownerPayload = send.mock.calls.find(
        ([owner, command]) => owner === 'lpr' && command === 'lpr.visit_sessions',
      )?.[2];
      expect(ownerPayload).toBeDefined();
      expect(ownerPayload?.allowedCameraIds).toEqual([registryId, transportId]);
      expect(JSON.stringify(result)).not.toContain('gs://');
      expect(JSON.stringify(result)).not.toContain('https://forbidden');
    },
  );

  it('unmasks plates only for the exact scoped full-plate camera alias', async () => {
    process.env.MOBILE_LNPR_ENABLED = 'true';
    const { service } = createService(async (owner, command) => {
      if (owner === 'topology' && command === 'cameras.registry') {
        return {
          tenantId: 'tenant-a',
          items: [
            { id: 'registry-a', cameraId: 'transport-a', tenantId: 'tenant-a', siteId: 'site-a' },
          ],
        };
      }
      return {
        data: [
          { id: 'visit-a', tenantId: 'tenant-a', cameraId: 'transport-a', plateText: 'KA01AB1234' },
        ],
        meta: {
          page: 1,
          limit: 20,
          total: 1,
          aggregate: {
            total: 1,
            byDisposition: [],
            generatedAt: '2026-07-17T01:02:04.000Z',
            completeness: 'complete',
          },
        },
      };
    });
    const result = await service.lprVisits({
      ...listRequest(
        principal({
          permissions: ['analytics.lnpr.read'],
          scopedPermissions: ['analytics.lnpr.full_plate.read'],
          allowedCameraIds: ['registry-a'],
          permissionCameraIds: {
            'analytics.lnpr.read': ['registry-a'],
            'analytics.lnpr.full_plate.read': ['transport-a'],
          },
        }),
      ),
      query: { page: 1, limit: 20, siteId: 'site-a', order: 'occurredAt_desc' },
    });
    expect(result.rows[0].plateText).toBe('KA01AB1234');
  });

  it('resolves registry camera aliases for an unfiltered plates list', async () => {
    process.env.MOBILE_LNPR_ENABLED = 'true';
    const { service, send } = createService(async (owner, command) => {
      if (owner === 'topology' && command === 'cameras.registry') {
        return {
          tenantId: 'tenant-a',
          items: [
            { id: 'registry-a', cameraId: 'transport-a', tenantId: 'tenant-a', siteId: 'site-a' },
          ],
        };
      }
      return {
        data: [
          { id: 'visit-a', tenantId: 'tenant-a', cameraId: 'transport-a', plateText: 'KA01AB1234' },
        ],
        meta: {
          page: 1,
          limit: 20,
          total: 1,
          aggregate: {
            total: 1,
            byDisposition: [],
            generatedAt: '2026-07-17T01:02:04.000Z',
            completeness: 'complete',
          },
        },
      };
    });
    const result = await service.lprVisits(
      listRequest(
        principal({
          permissions: ['analytics.lnpr.read'],
          scopedPermissions: [],
          allowedCameraIds: ['registry-a'],
          permissionCameraIds: { 'analytics.lnpr.read': ['registry-a'] },
        }),
      ),
    );
    const ownerPayload = send.mock.calls.find(
      ([owner, command]) => owner === 'lpr' && command === 'lpr.visit_sessions',
    )?.[2];
    expect(ownerPayload?.allowedCameraIds).toEqual(['registry-a', 'transport-a']);
    expect(result.rows).toHaveLength(1);
  });

  it('projects detail correlations as opaque refs and removes actor/contact/media internals', async () => {
    process.env.MOBILE_LNPR_ENABLED = 'true';
    const { service } = createService(async (owner, command) => {
      if (owner === 'topology' && command === 'cameras.registry') {
        return {
          tenantId: 'tenant-a',
          items: [{ id: 'registry-a', cameraId: 'transport-a', tenantId: 'tenant-a' }],
        };
      }
      if (owner === 'lpr' && command === 'lpr.visit_session') {
        return {
          tenantId: 'tenant-a',
          id: 'visit-a',
          cameraId: 'transport-a',
          plateText: 'KA01AB1234',
          relationRefs: {
            alertRef: 'alert:opaque:1',
            recordingRef: 'gs://private/recording',
            evidenceRef: 'evidence-opaque-1',
          },
          entrySnapshot: {
            tag: 'entry',
            ts: '2026-07-17T01:02:03.000Z',
            imageUrl: 'https://private.example/entry.jpg',
            relationRefs: {
              alertRef: 'alert:opaque:1',
              evidenceRef: 'evidence-opaque-1',
            },
            media: {
              state: 'available',
              owner: 'alerts',
              ref: 'alert:opaque:1',
            },
          },
          exitSnapshot: {
            tag: 'exit',
            ts: '2026-07-17T01:07:03.000Z',
            imageUrl: 'gs://private/exit.jpg',
            relationRefs: { evidenceRef: 'evidence-opaque-2' },
            media: {
              state: 'processing',
              owner: 'alerts',
              ref: 'evidence-opaque-2',
              reason: 'owner_temporarily_unavailable',
            },
          },
          visitorLog: [
            {
              status: 'arrived',
              occurredAt: '2026-07-17T01:02:03.000Z',
              actorId: 'principal-internal-1',
              contactPhone: '+910000000000',
            },
          ],
        };
      }
      throw new Error(`unexpected ${owner}:${command}`);
    });
    const result = await service.lprVisit({
      ...baseRequest(
        principal({
          permissions: ['analytics.lnpr.read'],
          allowedCameraIds: ['registry-a'],
          permissionCameraIds: { 'analytics.lnpr.read': ['registry-a'] },
        }),
      ),
      id: 'visit-a',
    });
    expect(result).toEqual(
      expect.objectContaining({
        id: 'visit-a',
        plateText: '****1234',
        relationRefs: expect.objectContaining({
          alertRef: 'alert:opaque:1',
          recordingRef: undefined,
          evidenceRef: 'evidence-opaque-1',
          evidence: {
            state: 'available',
            alertRef: 'alert:opaque:1',
            evidenceRef: 'evidence-opaque-1',
          },
        }),
        entrySnapshot: {
          tag: 'entry',
          occurredAt: '2026-07-17T01:02:03.000Z',
          relationRefs: {
            alertRef: 'alert:opaque:1',
            recordingRef: undefined,
            evidenceRef: 'evidence-opaque-1',
          },
          media: {
            state: 'available',
            owner: 'alerts',
            ref: 'alert:opaque:1',
          },
        },
        exitSnapshot: {
          tag: 'exit',
          occurredAt: '2026-07-17T01:07:03.000Z',
          relationRefs: {
            alertRef: undefined,
            recordingRef: undefined,
            evidenceRef: 'evidence-opaque-2',
          },
          media: {
            state: 'processing',
            owner: 'alerts',
            ref: 'evidence-opaque-2',
            reason: 'owner_temporarily_unavailable',
          },
        },
      }),
    );
    expect(JSON.stringify(result)).not.toContain('principal-internal-1');
    expect(JSON.stringify(result)).not.toContain('+910000000000');
    expect(JSON.stringify(result)).not.toContain('gs://');
    expect(JSON.stringify(result)).not.toContain('https://private.example');
  });

  it('records tenant- and camera-scoped triage and returns only the minimal replay receipt', async () => {
    process.env.MOBILE_LNPR_ENABLED = 'true';
    const { service, send } = createService(async (owner, command) => {
      if (owner === 'topology' && command === 'cameras.registry') {
        return {
          tenantId: 'tenant-a',
          items: [{ id: 'registry-a', cameraId: 'transport-a', tenantId: 'tenant-a' }],
        };
      }
      if (owner === 'lpr' && command === 'lpr.visit_sessions.decision') {
        return {
          tenantId: 'tenant-a',
          visitId: 'visit-a',
          actionId: 'internal-action-must-not-leak',
          status: 'recorded',
          replayed: true,
          occurredAt: '2026-07-17T01:02:03.000Z',
        };
      }
      throw new Error(`unexpected ${owner}:${command}`);
    });
    const result = await service.lprTriage({
      ...baseRequest(
        principal({
          permissions: ['lpr.visits.annotate'],
          allowedCameraIds: ['registry-a'],
          permissionCameraIds: { 'lpr.visits.annotate': ['registry-a'] },
        }),
      ),
      id: 'visit-a',
      decision: 'escalated',
      note: 'Review required',
      idempotencyKey: 'mobile-lpr-key-0001',
    });
    expect(result).toEqual({
      visitId: 'visit-a',
      status: 'recorded',
      replayed: true,
      occurredAt: '2026-07-17T01:02:03.000Z',
    });
    expect(result).not.toHaveProperty('actionId');
    expect(send).toHaveBeenCalledWith(
      'lpr',
      'lpr.visit_sessions.decision',
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalId: 'user-1',
        visitId: 'visit-a',
        idempotencyKey: 'mobile-lpr-key-0001',
        allowedCameraIds: ['registry-a', 'transport-a'],
      }),
    );
  });

  it('never calls LPR when the capability is disabled', async () => {
    const { service, send } = createService();
    await expect(
      service.lprVisits({
        ...listRequest(),
        query: { page: 1, limit: 20, order: 'occurredAt_desc' },
      }),
    ).rejects.toMatchObject({
      error: { statusCode: 404, message: 'mobile_api_unavailable' },
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('registers push only with tenant, principal, camera scope, and session expiry', async () => {
    process.env.MOBILE_PUSH_ENABLED = 'true';
    const { service, send, pushDevices } = createService(async () => ({
      enabled: true,
    }));
    const request = {
      ...baseRequest(
        principal({
          permissions: ['alerts.alerts.read'],
          sessionId: 'session-1',
          sessionExpiresAt: '2030-01-01T00:00:00.000Z',
        }),
      ),
      device: {
        deviceId: 'device-1234567890123456',
        platform: 'android' as const,
        appVersion: '1.0.0',
        pushToken: 'ExponentPushToken[abcdefghijklmnop]',
      },
    };

    await service.registerPushDevice(request);

    expect(pushDevices.register).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        principalId: 'user-1',
        allowedCameraIds: ['camera-a'],
        sessionId: 'session-1',
        sessionExpiresAt: '2030-01-01T00:00:00.000Z',
      }),
    );
    expect(send).not.toHaveBeenCalledWith(
      'alerts',
      'mobile.push-devices.register',
      expect.anything(),
    );
  });

  it('denies push registration when alert-read permission is absent', async () => {
    process.env.MOBILE_PUSH_ENABLED = 'true';
    const { service, send } = createService();
    await expect(
      service.registerPushDevice({
        ...baseRequest(principal({ permissions: ['mobile.read'] })),
        device: {
          deviceId: 'device-1234567890123456',
          platform: 'android',
          appVersion: '1.0.0',
          pushToken: 'ExponentPushToken[abcdefghijklmnop]',
        },
      }),
    ).rejects.toMatchObject({
      error: { statusCode: 403, message: 'mobile_push_permission_required' },
    });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('dashboard totals', () => {
  const original = snapshotEnv();

  beforeEach(() => {
    clearPolicyEnv();
    enableBase();
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.setSystemTime(new Date('2026-07-26T02:00:00.000Z'));
  });
  afterEach(() => jest.useRealTimers());
  afterAll(() => restoreEnv(original));

  // The dashboard walks topology, analytics, alerts and recordings. These
  // helpers stand in for the owners so a test can say only what it cares about.
  function stubOwnerClients(options: {
    sites?: Record<string, unknown>[];
    alertStats?: (payload: Record<string, unknown>) => Record<string, unknown>;
    alerts?: (query: Record<string, unknown>) => Record<string, unknown>[];
    recordings?: { rows: Record<string, unknown>[]; total: number };
    recordingsFails?: boolean;
    sitesFail?: boolean;
  }) {
    const alertListQueries: Array<Record<string, unknown>> = [];
    const statsPayloads: Array<Record<string, unknown>> = [];
    const { service, send } = createService(
      async (owner, command, payload) => {
        if (owner === 'topology' && command === 'sites.list') {
          if (options.sitesFail) throw new Error('topology down');
          // The topology owner stamps every row with its tenant; rows without it
          // are rejected before projection, so the stub must stamp them too.
          return {
            tenantId: 'tenant-a',
            data: (options.sites ?? []).map((site) => ({ tenantId: 'tenant-a', ...site })),
          };
        }
        if (owner === 'topology' && command === 'cameras.registry') {
          return {
            tenantId: 'tenant-a',
            items: [
              {
                id: 'camera-a',
                cameraId: 'camera-a',
                tenantId: 'tenant-a',
                name: 'Gate',
                site: 'site-a',
                siteId: 'site-a',
                status: 'online',
              },
            ],
          };
        }
        if (owner === 'analytics') return { tenantId: 'tenant-a' };
        if (owner === 'alerts' && command === 'alerts.list') {
          const query = (payload.query ?? {}) as Record<string, unknown>;
          alertListQueries.push(query);
          const rows = options.alerts ? options.alerts(query) : [];
          return { data: rows, meta: { page: 1, limit: 20, total: rows.length } };
        }
        if (owner === 'recordings' && command === 'recordings.list') {
          if (options.recordingsFails) throw new Error('recordings down');
          const recordings = options.recordings ?? { rows: [], total: 0 };
          return {
            data: recordings.rows,
            meta: { page: 1, limit: 5, total: recordings.total },
          };
        }
        throw new Error(`unexpected ${owner}:${command}`);
      },
      async (payload) => {
        statsPayloads.push(payload);
        return { ...aggregateResponse(payload), ...(options.alertStats?.(payload) ?? {}) };
      },
    );
    return { service, send, alertListQueries, statsPayloads };
  }

  function dashboardRequest(
    query: Partial<MobileListRequest['query']> = {},
    requestPrincipal: MobilePrincipal = principal(),
  ): MobileListRequest {
    return {
      ...baseRequest(requestPrincipal),
      query: { page: 1, limit: 20, siteId: 'site-a', ...query },
    };
  }

  function alertRow(id: string) {
    return {
      tenantId: 'tenant-a',
      id,
      cameraId: 'camera-a',
      type: 'intrusion',
      severity: 'high',
      status: 'open',
      ts: 1780000000000,
    };
  }

  function recordingRow(id: string) {
    return {
      id,
      tenantId: 'tenant-a',
      cameraId: 'camera-a',
      cameraName: 'Camera A',
      tStart: 1780000000000,
      tEnd: 1780000060000,
      hasMedia: true,
      status: 'ready',
    };
  }

  it('counts every alert raised today at the site, not just the ones it lists', async () => {
    const { service } = stubOwnerClients({
      sites: [{ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' }],
      alertStats: () => ({ total: 40 }),
      alerts: () => [alertRow('alert-1'), alertRow('alert-2')],
    });

    const result = await service.dashboard(dashboardRequest());

    expect(result.p0.alerts.total).toBe(40);
    expect(result.p0.alerts.availability).toBe('available');
    expect(result.p0.alerts.completeness).toBe('complete');
  });

  it('reports a quiet day as zero, not as unavailable', async () => {
    const { service } = stubOwnerClients({
      sites: [{ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' }],
      alertStats: () => ({ total: 0 }),
    });

    const result = await service.dashboard(dashboardRequest());

    expect(result.p0.alerts.total).toBe(0);
    expect(result.p0.alerts.availability).toBe('empty');
    expect(result.p0.alerts.completeness).toBe('complete');
  });

  it('does not buy a previous-window comparison the dashboard throws away', async () => {
    const { service, statsPayloads } = stubOwnerClients({
      sites: [{ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' }],
      alertStats: () => ({ total: 3 }),
      alerts: () => [alertRow('alert-1')],
    });

    await service.dashboard(dashboardRequest());

    // Exactly two: the alert-list aggregate and the today count. The dashboard
    // reads only rows off the alert list, so a third round-trip for a comparison
    // it discards is spend for nothing.
    expect(statsPayloads).toHaveLength(2);
  });

  it('anchors the window to the site timezone, not to UTC', async () => {
    const { service, statsPayloads } = stubOwnerClients({
      sites: [{ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' }],
      alertStats: () => ({ total: 3 }),
    });

    await service.dashboard(dashboardRequest());

    const windowed = statsPayloads.find((payload) => payload.from !== undefined);
    expect(windowed?.from).toBe(Date.parse('2026-07-25T18:30:00.000Z'));
    expect(windowed?.to).toBe(Date.parse('2026-07-26T02:00:00.000Z'));
  });

  // The fallback itself is correct - the dashboard should not die because topology is
  // down. What was wrong was doing it in silence: the "today" count was computed against
  // a different day from the one the site is living in, and nothing on the response said
  // so, so an alert count for the wrong day read as fact.
  it('says so when it could not learn the site timezone, instead of quietly using the device one', async () => {
    const { service, statsPayloads } = stubOwnerClients({
      sitesFail: true,
      alertStats: () => ({ total: 3 }),
    });

    const result = await service.dashboard(dashboardRequest({ timezone: 'Asia/Kolkata' }));

    expect(result.warnings).toContain('site_timezone_unavailable');
    // Still degrades rather than failing the whole dashboard.
    expect(statsPayloads.find((payload) => payload.from !== undefined)?.from).toBe(
      Date.parse('2026-07-25T18:30:00.000Z'),
    );
  });

  it('does not warn about the site timezone when topology answered', async () => {
    const { service } = stubOwnerClients({
      sites: [{ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' }],
      alertStats: () => ({ total: 3 }),
    });

    const result = await service.dashboard(dashboardRequest());

    expect(result.warnings).not.toContain('site_timezone_unavailable');
  });

  it('falls back to the device timezone when the site declares none', async () => {
    const { service, statsPayloads } = stubOwnerClients({
      sites: [{ id: 'site-a', name: 'Site A' }],
      alertStats: () => ({ total: 3 }),
    });

    await service.dashboard(dashboardRequest({ timezone: 'Asia/Kolkata' }));

    expect(statsPayloads.find((payload) => payload.from !== undefined)?.from).toBe(
      Date.parse('2026-07-25T18:30:00.000Z'),
    );
  });

  it('leaves the total absent rather than guessing when the count fails', async () => {
    const { service } = stubOwnerClients({
      sites: [{ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' }],
      alertStats: () => {
        throw new Error('owner down');
      },
    });

    const result = await service.dashboard(dashboardRequest());

    expect(result.p0.alerts.total).toBeUndefined();
    expect(result.p0.alerts.availability).toBe('unavailable');
    expect(result.p0.alerts.completeness).toBe('unavailable');
  });

  it('does not narrow the recent incident list to today', async () => {
    const { service, alertListQueries } = stubOwnerClients({
      sites: [{ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' }],
      alerts: () => [alertRow('alert-1'), alertRow('alert-2')],
      alertStats: () => ({ total: 40 }),
    });

    await service.dashboard(dashboardRequest());

    expect(alertListQueries[0]?.from).toBeUndefined();
    expect(alertListQueries[0]?.to).toBeUndefined();
  });

  it('reports the recordings total the owner gave, not silence', async () => {
    const { service } = stubOwnerClients({
      sites: [{ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' }],
      alertStats: () => ({ total: 1 }),
      recordings: { rows: [recordingRow('rec-1')], total: 12 },
    });

    const result = await service.dashboard(dashboardRequest());

    expect(result.p0.recordings.total).toBe(12);
    expect(result.p0.recordings.availability).toBe('available');
  });

  it('says a failed recordings fetch is unavailable rather than reporting zero', async () => {
    const { service } = stubOwnerClients({
      sites: [{ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' }],
      alertStats: () => ({ total: 1 }),
      recordingsFails: true,
    });

    const result = await service.dashboard(dashboardRequest());

    expect(result.p0.recordings.total).toBeUndefined();
    expect(result.p0.recordings.availability).toBe('unavailable');
  });

  it('says denied, not zero, when the account may not read the domain', async () => {
    const { service } = stubOwnerClients({
      sites: [{ id: 'site-a', name: 'Site A', timezone: 'Asia/Kolkata' }],
    });
    const readOnly = principal({ permissions: ['dashboard.snapshots.read'] });

    const result = await service.dashboard(dashboardRequest({}, readOnly));

    expect(result.p0.alerts.availability).toBe('denied');
    expect(result.p0.alerts.total).toBeUndefined();
    expect(result.p0.recordings.availability).toBe('denied');
    expect(result.p0.recordings.total).toBeUndefined();
  });
});

function createService(
  implementation: (
    owner: string,
    command: string,
    payload: Record<string, unknown>,
  ) => Promise<unknown> = async () => ({ data: [], meta: {} }),
  aggregateImplementation: (payload: Record<string, unknown>) => Promise<unknown> = async (
    payload,
  ) => aggregateResponse(payload),
) {
  const send = jest.fn(async (owner: string, command: string, payload: Record<string, unknown>) =>
    owner === 'alerts' && command === 'alerts.stats'
      ? aggregateImplementation(payload)
      : implementation(owner, command, payload),
  );
  const clients = { send } as unknown as MobileOwnerClients;
  const pushDevices = {
    list: jest.fn().mockResolvedValue([]),
    register: jest.fn().mockResolvedValue({ status: 'registered' }),
    unregister: jest.fn().mockResolvedValue({ status: 'unregistered' }),
  };
  const service = new MobileExperienceService(
    clients,
    new MobileExperiencePolicy(new MobileOwnerClients()),
    {} as never,
    {} as never,
    pushDevices as never,
    { assertTargetAuthorityReady: jest.fn().mockResolvedValue(undefined) } as never,
  );
  return { service, send, pushDevices };
}

function principal(overrides: Partial<MobilePrincipal> = {}): MobilePrincipal {
  return {
    tenantId: 'tenant-a',
    sub: 'user-1',
    principalType: 'user',
    principalIds: ['user-1'],
    roles: ['operator'],
    permissions: [
      'mobile.read',
      'dashboard.snapshots.read',
      'alerts.alerts.read',
      'recording.files.read',
      'analytics.lnpr.read',
    ],
    scopedPermissions: ['camera-a:read'],
    allowedCameraIds: ['camera-a'],
    permissionCameraIds: {},
    ...overrides,
  };
}

function baseRequest(requestPrincipal: MobilePrincipal = principal()): MobileBaseRequest {
  return {
    internalToken: 'test-token',
    tenantId: 'tenant-a',
    principal: requestPrincipal,
    sourceIp: '127.0.0.1',
  };
}

function listRequest(requestPrincipal: MobilePrincipal = principal()): MobileAlertsRequest {
  return {
    ...baseRequest(requestPrincipal),
    query: { page: 1, limit: 20, order: 'occurredAt_desc' },
  };
}

function aggregateResponse(payload: Record<string, unknown>) {
  const now = Date.now();
  return {
    tenantId: String(payload.tenantId ?? 'tenant-a'),
    total: 0,
    byStatus: [],
    bySeverity: [],
    byCategory: [],
    from: typeof payload.from === 'number' ? payload.from : 0,
    to: typeof payload.to === 'number' ? payload.to : now,
    generatedAt: new Date(now).toISOString(),
    completeness: 'complete',
  };
}

function enableBase() {
  process.env.MOBILE_API_V1_ENABLED = 'true';
  process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'tenant-a';
}

function clearPolicyEnv() {
  for (const key of ENV_KEYS) delete process.env[key];
}

function snapshotEnv() {
  return Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(snapshot: Record<string, string | undefined>) {
  for (const key of ENV_KEYS) {
    const value = snapshot[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

async function expectRpcError(action: () => Promise<void>, statusCode: number) {
  try {
    await action();
    throw new Error('expected RpcException');
  } catch (error) {
    expect(error).toBeInstanceOf(RpcException);
    expect((error as RpcException).getError()).toEqual(expect.objectContaining({ statusCode }));
  }
}

describe('current scoped alert labels', () => {
  it('selects a current scoped tenant label once for an authorized batch and removes stale labels on failure', async () => {
    const send = jest.fn().mockResolvedValue([
      { tenantId: 'tenant-a', key: 'custom', label: 'Other site', scope: { siteIds: ['site-b'] } },
      { tenantId: 'tenant-a', key: 'custom', label: 'site_a_custom', scope: { siteIds: ['site-a'] } },
      { tenantId: 'tenant-a', key: 'custom', label: 'Tenant default' },
    ]);
    const service = new MobileExperienceService({ send } as never, {} as never, {} as never, {} as never);
    const resolve = (service as unknown as { withConfiguredAlertLabels: (tenant: string, rows: Array<{ typeKey: string; siteId: string; typeLabel?: string }>) => Promise<Array<{ typeLabel?: string }>> }).withConfiguredAlertLabels.bind(service);
    const rows = await resolve('tenant-a', [{ typeKey: 'custom', siteId: 'site-a' }, { typeKey: 'custom', siteId: 'site-c' }]);
    expect(rows.map(row => row.typeLabel)).toEqual(['site_a_custom', 'Tenant default']);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('alerts', 'alert-types.list', { tenantId: 'tenant-a' });
    send.mockResolvedValueOnce([{ tenantId: 'tenant-b', key: 'custom', label: 'Other tenant' }]);
    expect(await resolve('tenant-a', [{ typeKey: 'custom', siteId: 'site-a', typeLabel: 'Stale label' }])).toEqual([{ typeKey: 'custom', siteId: 'site-a', typeLabel: undefined }]);
    send.mockResolvedValueOnce([{ key: 'custom', label: 'Unidentified tenant' }]);
    expect(await resolve('tenant-a', [{ typeKey: 'custom', siteId: 'site-a', typeLabel: 'Stale label' }])).toEqual([{ typeKey: 'custom', siteId: 'site-a', typeLabel: undefined }]);
    send.mockRejectedValueOnce(new Error('unavailable'));
    expect(await resolve('tenant-a', [{ typeKey: 'custom', siteId: 'site-a', typeLabel: 'Stale label' }])).toEqual([{ typeKey: 'custom', siteId: 'site-a', typeLabel: undefined }]);
  });
});

describe('legacy inbox presentation recovery', () => {
  it('uses one scoped ID batch, rejects wrong-camera replay evidence and marks missing context', async () => {
    const rows = ['a-1', 'a-2', 'a-3'].map((resourceId, index) => ({
      id: `n-${index}`, type: 'alert', alertType: 'custom', testReplay: undefined as boolean | undefined,
      typeLabel: undefined as string | undefined, scope: { cameraId: 'camera-a', siteId: 'site-a' },
      resource: { resourceType: 'alert', resourceId }, title: 'Earlier title', message: 'Earlier message',
    }));
    const send = jest.fn().mockImplementation((_owner, command) => Promise.resolve(command === 'alerts.list' ? [
      { id: 'a-1', tenantId: 'tenant-a', cameraId: 'camera-a', type: 'custom', title: 'TEST REPLAY - validation' },
      { id: 'a-2', tenantId: 'tenant-a', cameraId: 'camera-other', type: 'custom', testReplay: true },
    ] : [{ tenantId: 'tenant-a', key: 'custom', label: 'tenant_custom_1' }]));
    const service = new MobileExperienceService({ send } as never, { assertAvailable: jest.fn().mockResolvedValue(undefined) } as never,
      { list: jest.fn().mockResolvedValue({ rows, nextCursor: null }) } as never, {} as never);
    const result = await service.listNotifications({ tenantId: 'tenant-a', internalToken: 'test',
      principal: principal({ allowedCameraIds: ['camera-a'], permissions: ['alerts.alerts.read'], permissionCameraIds: { 'alerts.alerts.read': ['camera-a'] } }),
      query: { limit: 20, unreadOnly: false } });
    expect(send).toHaveBeenCalledWith('alerts', 'alerts.list', { tenantId: 'tenant-a', query: { alertIds: ['a-1', 'a-2', 'a-3'], cameraIds: ['camera-a'], page: 1, limit: 100 } });
    expect(send).toHaveBeenCalledTimes(2);
    expect(result.rows[0]).toMatchObject({ title: 'TEST REPLAY — tenant_custom_1', testReplay: true, replayContextUnavailable: false });
    expect(result.rows[1]).toMatchObject({ replayContextUnavailable: true });
    expect(result.rows[2]).toMatchObject({ replayContextUnavailable: true });
  });
});
