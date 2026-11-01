/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { createConnection, type Connection } from 'mongoose';
import { of, throwError } from 'rxjs';
import { OperationalTelemetryService } from './operational-telemetry.service';
import { LiveStateEntity, LiveStateSchema } from '../models/live-state.model';

function query<T>(value: T) {
  return {
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
}

describe('OperationalTelemetryService ownership', () => {
  it('reads only the authorized page states and preserves missing states as unknown', async () => {
    const { service, liveStateModel } = fixture();
    const send = jest.fn().mockReturnValue(of({ data: [frameCamera], nextCursor: 'next' }));
    (service as any).topologyClient = { send };
    const authContext = { principalType: 'user' as const, principalIds: ['viewer'], permissionId: 'camera.streams.read' };
    const result = await service.listLiveCameras({ tenantId: 'tenant-a', authContext, page: { limit: 1000 } });
    expect(result).toEqual({ data: [expect.objectContaining({ id: frameCamera.id, status: 'unknown' })], nextCursor: 'next' });
    expect(liveStateModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a', cameraId: { $in: [frameCamera.id] } });
    expect(send).toHaveBeenCalledWith({ cmd: 'cameras.registry' }, expect.objectContaining({ page: { limit: 1000 }, authContext }));
    send.mockReturnValue(of({ items: [frameCamera] }));
    await expect(service.listLiveCameras({ tenantId: 'tenant-a', authContext, page: {} })).rejects.toThrow('page unavailable');
  });

  it('keeps only bounded known capability versions', () => {
    const { service } = fixture();
    expect(
      (service as any).connectorCapabilities({
        sdCloudPolicy: 1,
        viewerPeer: '1',
        directAiSessionLease: -1,
        unknown: 1,
      }),
    ).toEqual({ sdCloudPolicy: 1 });
    expect((service as any).connectorCapabilities(undefined)).toBeUndefined();
  });
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
  });

  afterAll(() => {
    process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  });

  function fixture() {
    const cameraModel = {
      bulkWrite: jest.fn().mockResolvedValue({ acknowledged: true }),
      find: jest.fn().mockReturnValue(query([])),
    };
    const agentModel = {
      bulkWrite: jest.fn().mockResolvedValue({ acknowledged: true }),
      find: jest.fn().mockReturnValue(query([])),
    };
    const heartbeatModel = {
      create: jest.fn().mockResolvedValue({}),
      aggregate: jest.fn().mockReturnValue(query([])),
    };
    const liveStateModel = {
      findOneAndUpdate: jest.fn().mockReturnValue(query({})),
      find: jest.fn().mockReturnValue(query([])),
    };
    const perimeterModel = { find: jest.fn().mockReturnValue(query([])) };
    const perimeterEventModel = { find: jest.fn().mockReturnValue(query([])) };
    const service = new OperationalTelemetryService(
      cameraModel as never,
      agentModel as never,
      heartbeatModel as never,
      liveStateModel as never,
      perimeterModel as never,
      perimeterEventModel as never,
    );
    return {
      service,
      cameraModel,
      agentModel,
      heartbeatModel,
      liveStateModel,
      perimeterModel,
      perimeterEventModel,
    };
  }

  const frameCamera = {
    tenantId: 'tenant-a', id: 'canonical-camera-1', agentId: 'agent-1',
    cameraId: 'cam-1', name: 'Entrance',
  };
  const framePayload = {
    tenantId: 'tenant-a',
    body: {
      tenantId: 'tenant-a', agentId: 'agent-1', cameraId: 'cam-1', status: 'online',
      deviceId: 'device-1', originProducerPrincipal: 'bridge-1',
    },
  };

  it('writes the exact frame epoch using atomic max after canonical identity resolution', async () => {
    const { service, liveStateModel } = fixture();
    const send = jest.fn().mockReturnValue(of({ camera: frameCamera, deviceId: 'device-1' }));
    (service as any).topologyClient = { send };
    const lastFrameAt = '2026-07-20T10:00:00.123Z';
    await service.upsertLiveState({ ...framePayload, body: { ...framePayload.body, lastFrameAt } });
    expect(send).toHaveBeenCalledWith(
      { cmd: 'cameras.live-reference.resolve' },
      expect.objectContaining({
        tenantId: 'tenant-a', internalToken: 'test-token',
        body: expect.objectContaining({ ...framePayload.body, lastFrameAt }),
      }),
    );
    expect(liveStateModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', cameraId: 'canonical-camera-1' },
      expect.objectContaining({
        $max: { lastFrameAt: Date.parse(lastFrameAt) },
        $set: expect.objectContaining({ agentId: 'agent-1', deviceId: 'device-1' }),
      }),
      expect.objectContaining({ upsert: true }),
    );
    expect(liveStateModel.findOneAndUpdate.mock.calls[0][1].$set).not.toHaveProperty('lastFrameAt');

    await service.upsertLiveState(framePayload);
    expect(liveStateModel.findOneAndUpdate.mock.calls[1][1]).not.toHaveProperty('$max');
    expect(liveStateModel.findOneAndUpdate.mock.calls[1][1].$set).not.toHaveProperty('lastFrameAt');
  });

  it.each([null, 123, '', 'invalid', '2026-02-30T10:00:00.000Z',
    '2026-07-20T10:00:00Z', '2026-07-20T10:00:00.000+00:00', '9999-01-01T00:00:00.000Z'])(
    'rejects invalid or future-poisoning receipt %p on the internal owner path', async (lastFrameAt) => {
      const { service, liveStateModel } = fixture();
      const send = jest.fn();
      (service as any).topologyClient = { send };
      await expect(service.upsertLiveState({
        ...framePayload, body: { ...framePayload.body, lastFrameAt },
      })).rejects.toBeInstanceOf(BadRequestException);
      expect(send).not.toHaveBeenCalled();
      expect(liveStateModel.findOneAndUpdate).not.toHaveBeenCalled();
    },
  );

  it('allows at most 30 seconds of receipt clock skew', async () => {
    const { service, liveStateModel } = fixture();
    (service as any).topologyClient = {
      send: jest.fn().mockReturnValue(of({ camera: frameCamera })),
    };
    const now = Date.parse('2026-07-20T10:00:00.000Z');
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await service.upsertLiveState({ ...framePayload, body: {
        ...framePayload.body, lastFrameAt: new Date(now + 30_000).toISOString(),
      } });
      await expect(service.upsertLiveState({ ...framePayload, body: {
        ...framePayload.body, lastFrameAt: new Date(now + 30_001).toISOString(),
      } })).rejects.toBeInstanceOf(BadRequestException);
      expect(liveStateModel.findOneAndUpdate).toHaveBeenCalledTimes(1);
    } finally { clock.mockRestore(); }
  });

  it('does not persist a frame with a mismatched tenant or a denied device/camera reference', async () => {
    const { service, liveStateModel } = fixture();
    const send = jest.fn().mockReturnValue(throwError(() => new Error('device camera scope denied')));
    (service as any).topologyClient = { send };
    const body = { ...framePayload.body, lastFrameAt: '2026-07-20T10:00:00.000Z' };
    await expect(service.upsertLiveState({ tenantId: 'tenant-b', body }))
      .rejects.toThrow('tenantId mismatch');
    expect(send).not.toHaveBeenCalled();
    await expect(service.upsertLiveState({ tenantId: 'tenant-a', body }))
      .rejects.toThrow('device camera scope denied');
    expect(liveStateModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it.each([undefined, null, NaN, -1, '2026-07-20T10:00:00.000Z', 9e15])(
    'omits absent or invalid persisted receipt %p rather than fabricating frame time', async (lastFrameAt) => {
      const { service, liveStateModel } = fixture();
      (service as any).topologyClient = { send: jest.fn().mockReturnValue(of({ items: [frameCamera] })) };
      liveStateModel.find.mockReturnValue(query([{ cameraId: frameCamera.id, status: 'offline',
        updatedAt: Date.now(), lastFrameAt }]));
      const rows = await service.listLiveCameras({ tenantId: 'tenant-a' }) as any[];
      expect(rows[0]).not.toHaveProperty('lastFrameAt');
    },
  );

  it('returns the same UTC frame receipt while offline and keeps authorization on the registry read', async () => {
    const { service, liveStateModel } = fixture();
    const send = jest.fn().mockReturnValue(of({ items: [frameCamera] }));
    (service as any).topologyClient = { send };
    const lastFrameAt = '2026-07-20T10:00:00.123Z';
    liveStateModel.find.mockReturnValue(query([{ cameraId: frameCamera.id, status: 'offline',
      updatedAt: Date.now(), lastFrameAt: Date.parse(lastFrameAt) }]));
    const authContext = { principalType: 'user' as const, principalIds: ['viewer-1'], permissionId: 'camera.read' };
    const rows = await service.listLiveCameras({ tenantId: 'tenant-a', authContext }) as any[];
    expect(rows[0]).toMatchObject({ id: frameCamera.id, cameraId: 'cam-1', status: 'offline', lastFrameAt });
    expect(send).toHaveBeenCalledWith({ cmd: 'cameras.registry' }, expect.objectContaining({ authContext }));
    expect(liveStateModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
  });

  const mongoUri = process.env.OPERATOR_FIRST_TEST_MONGO_URI;
  (mongoUri ? describe : describe.skip)('frame receipt actual Mongo persistence (Cloud only)', () => {
    let connection: Connection;
    let service: OperationalTelemetryService;
    const databaseName = `live_frame_test_${randomUUID().replace(/-/g, '')}`;
    beforeAll(async () => {
      if (!['localhost', '127.0.0.1', '[::1]', 'last-frame-contract-mongo'].includes(new URL(mongoUri!).hostname))
        throw new Error('Loopback or fixed isolated Cloud test Mongo hostname required');
      connection = await createConnection(mongoUri!, { dbName: databaseName, serverSelectionTimeoutMS: 3000 }).asPromise();
      const model = connection.model(LiveStateEntity.name, LiveStateSchema);
      await model.init();
      service = fixture().service;
      (service as any).liveStateModel = model;
      (service as any).topologyClient = {
        send: jest.fn().mockReturnValue(of({ camera: frameCamera, items: [frameCamera], deviceId: 'device-1' })),
      };
    });
    afterAll(async () => {
      if (connection) { await connection.dropDatabase(); await connection.close(); }
    });
    it('keeps max under old, duplicate, concurrent, and status writes and survives a new owner instance', async () => {
      const base = Date.parse('2026-07-20T10:00:00.000Z');
      const write = (offset: number) => service.upsertLiveState({ ...framePayload,
        body: { ...framePayload.body, lastFrameAt: new Date(base + offset).toISOString() } });
      await service.upsertLiveState(framePayload);
      expect((await service.listLiveCameras({ tenantId: 'tenant-a' }) as any[])[0]).not.toHaveProperty('lastFrameAt');
      await write(100);
      await write(50);
      await write(100);
      await Promise.all([10, 400, 200, 300, 25].map(write));
      await service.upsertLiveState({ ...framePayload, body: { ...framePayload.body, status: 'offline' } });
      const model = connection.model(LiveStateEntity.name);
      const stored = await model.findOne({ tenantId: 'tenant-a', cameraId: frameCamera.id }).lean();
      expect(stored).toMatchObject({ lastFrameAt: base + 400, status: 'offline', deviceId: 'device-1' });
      expect(await model.countDocuments()).toBe(1);
      const restarted = fixture().service;
      (restarted as any).liveStateModel = model;
      (restarted as any).topologyClient = (service as any).topologyClient;
      expect((await restarted.listLiveCameras({ tenantId: 'tenant-a' }) as any[])[0])
        .toMatchObject({ id: frameCamera.id, lastFrameAt: new Date(base + 400).toISOString(), status: 'offline' });
    });
  });

  it('timestamps viewer readiness at receipt and rejects malformed readiness', () => {
    const { service } = fixture();
    const before = Date.now();
    const runtime = (service as any).normalizeStreamRuntime({
      viewerPeer: {
        running: true,
        ready: true,
        bootId: 'boot-1',
        signalingScope: 'camera',
        reportedAt: 9999999999999,
      },
    });
    expect(runtime.viewerPeer).toMatchObject({
      running: true,
      ready: true,
      bootId: 'boot-1',
      signalingScope: 'camera',
    });
    expect(runtime.viewerPeer.reportedAt).toBeGreaterThanOrEqual(before);
    expect(runtime.viewerPeer.reportedAt).toBeLessThanOrEqual(Date.now());
    expect(
      (service as any).normalizeStreamRuntime({ viewerPeer: { running: 'yes', ready: true } })
        .viewerPeer,
    ).toBeUndefined();
    expect(
      (service as any).normalizeStreamRuntime({
        viewerPeer: { running: true, ready: true, signalingScope: 'other-agent' },
      }).viewerPeer,
    ).toBeUndefined();
  });

  it('persists heartbeat telemetry in Analytics after Topology validates the reference', async () => {
    const { service, heartbeatModel, agentModel } = fixture();
    const send = jest.fn().mockReturnValue(
      of({
        deviceId: 'device-1',
        agent: {
          tenantId: 'tenant-a',
          id: 'agent-1',
          name: 'Floor 1',
          siteId: 'site-1',
          lastSeen: 1000,
        },
      }),
    );
    (service as any).topologyClient = { send };

    await expect(
      service.ingestHeartbeat({
        tenantId: 'tenant-a',
        body: {
          tenantId: 'tenant-a',
          agentId: 'agent-1',
          ts: 1000,
          live: { camerasOnline: 3, status: 'degraded' },
        },
      }),
    ).resolves.toEqual({ ok: true, agentId: 'agent-1', ts: 1000 });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'agents.reference.touch' },
      expect.objectContaining({ tenantId: 'tenant-a', internalToken: 'test-token' }),
    );
    expect(heartbeatModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        agentId: 'agent-1',
        deviceId: 'device-1',
        live: { camerasOnline: 3, status: 'degraded' },
      }),
    );
    expect(agentModel.bulkWrite).toHaveBeenCalled();
  });

  it('serves live camera alert counts from Analytics telemetry with Topology inventory', async () => {
    const { service, liveStateModel } = fixture();
    liveStateModel.find.mockReturnValueOnce(
      query([
        {
          tenantId: 'tenant-a',
          cameraId: 'agent-1-cam-1',
          agentId: 'agent-1',
          status: 'online',
          fps: 15,
          alertsInLastMin: 7,
          streamRuntime: { sdRunning: true },
          updatedAt: Date.now(),
        },
      ]),
    );
    (service as any).topologyClient = {
      send: jest.fn().mockReturnValue(
        of({
          items: [
            {
              tenantId: 'tenant-a',
              id: 'agent-1-cam-1',
              agentId: 'agent-1',
              cameraId: 'cam-1',
              site: 'site-1',
              name: 'Entrance',
              rtspUrl: 'rtsp://camera',
            },
          ],
        }),
      ),
    };

    await expect(service.listLiveCameras({ tenantId: 'tenant-a' })).resolves.toEqual([
      expect.objectContaining({
        id: 'agent-1-cam-1',
        status: 'online',
        fps: 15,
        alertCount: 7,
        streams: expect.objectContaining({
          sd: 'tenants/tenant-a/agents/agent-1/cam-1/sd',
        }),
      }),
    ]);
  });

  // A principal-scoped registry read is the one Topology filters through IAM, so
  // its failure cannot be answered from the local cache and must not be answered
  // with an empty list either: "no cameras" is what a site that has gone dark
  // looks like on the Live screen and on the dashboard.
  it('fails a scoped camera read loudly instead of reporting an empty camera list', async () => {
    const { service, cameraModel } = fixture();
    (service as any).topologyClient = {
      send: jest.fn().mockReturnValue(throwError(() => new Error('topology unreachable'))),
    };

    await expect(
      service.listLiveCameras({
        tenantId: 'tenant-a',
        authContext: {
          principalType: 'user',
          principalIds: ['user-1'],
          permissionId: 'camera.read',
        },
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(cameraModel.find).not.toHaveBeenCalled();
  });

  it('serves the local camera cache when an unscoped registry read fails', async () => {
    const { service, cameraModel } = fixture();
    cameraModel.find.mockReturnValueOnce(
      query([
        {
          tenantId: 'tenant-a',
          id: 'agent-1-cam-1',
          agentId: 'agent-1',
          cameraId: 'cam-1',
          name: 'Entrance',
          siteId: 'site-1',
        },
      ]),
    );
    (service as any).topologyClient = {
      send: jest.fn().mockReturnValue(throwError(() => new Error('topology unreachable'))),
    };

    await expect(service.listLiveCameras({ tenantId: 'tenant-a' })).resolves.toEqual([
      expect.objectContaining({
        id: 'agent-1-cam-1',
        status: 'unknown',
        healthState: 'status_unavailable',
      }),
    ]);
    expect(cameraModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
  });

  it.each(['idle', 'starting', 'streaming', 'stream_fault', 'status_unavailable'])(
    'preserves explicit %s health and policy ACK without treating idle as offline',
    async (healthState) => {
      const { service, cameraModel, liveStateModel } = fixture();
      cameraModel.find.mockReturnValueOnce(
        query([
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            agentId: 'agent-1',
            cameraId: 'cam-1',
            name: 'Entrance',
          },
        ]),
      );
      liveStateModel.find.mockReturnValueOnce(
        query([
          {
            tenantId: 'tenant-a',
            cameraId: 'agent-1-cam-1',
            agentId: 'agent-1',
            status: 'online',
            updatedAt: Date.now(),
            streamRuntime: { healthState, sdRunning: false, lastAppliedVersion: 7 },
          },
        ]),
      );
      const result = await service.listLiveCameras({ tenantId: 'tenant-a' }) as any[];
      expect(result[0]).toEqual(
        expect.objectContaining({
          healthState,
          status: healthState === 'stream_fault' ? 'error' : 'online',
          streamRuntime: expect.objectContaining({ sdRunning: false, lastAppliedVersion: 7 }),
        }),
      );
    },
  );

  it('persists and re-serves the connector-reported direct-feed listener', async () => {
    const { service, liveStateModel } = fixture();
    (service as any).topologyClient = {
      send: jest.fn().mockReturnValue(
        of({
          camera: {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            agentId: 'agent-1',
            cameraId: 'cam-1',
            name: 'Entrance',
          },
          items: [
            {
              tenantId: 'tenant-a',
              id: 'agent-1-cam-1',
              agentId: 'agent-1',
              cameraId: 'cam-1',
              name: 'Entrance',
            },
          ],
        }),
      ),
    };

    await service.upsertLiveState({
      tenantId: 'tenant-a',
      body: {
        tenantId: 'tenant-a',
        agentId: 'agent-1',
        cameraId: 'cam-1',
        status: 'online',
        streamRuntime: {
          aiHdRunning: true,
          directFeed: {
            active: true,
            running: true,
            bindHost: '100.64.0.9',
            rtspPort: 8555,
            lastError: 'ticket_expired',
            lastErrorDetail: 'ticket rejected by listener',
            appliedClients: ['client-a', 'client-b'],
            lastTicketAcceptedAt: 1234,
            lastDenyReason: 'client_revoked',
            authHeartbeatAt: 2345,
            authSessions: 3,
            kickedTotal: 4,
            controlPlaneAgeSec: 5,
            jwksKid: 'connector-key-1',
          },
          bogusField: 'dropped',
        },
      },
    });

    const written = liveStateModel.findOneAndUpdate.mock.calls[0][1].$set.streamRuntime;
    expect(written).toEqual({
      aiHdRunning: true,
      directFeed: {
        active: true,
        running: true,
        bindHost: '100.64.0.9',
        rtspPort: 8555,
        lastError: 'ticket_expired',
        lastErrorDetail: 'ticket rejected by listener',
        appliedClients: ['client-a', 'client-b'],
        lastTicketAcceptedAt: 1234,
        lastDenyReason: 'client_revoked',
        authHeartbeatAt: 2345,
        authSessions: 3,
        kickedTotal: 4,
        controlPlaneAgeSec: 5,
        jwksKid: 'connector-key-1',
      },
    });

    liveStateModel.find.mockReturnValueOnce(
      query([
        {
          tenantId: 'tenant-a',
          cameraId: 'agent-1-cam-1',
          agentId: 'agent-1',
          status: 'online',
          streamRuntime: written,
          updatedAt: Date.now(),
        },
      ]),
    );

    await expect(service.listLiveCameras({ tenantId: 'tenant-a' })).resolves.toEqual([
      expect.objectContaining({
        id: 'agent-1-cam-1',
        streamRuntime: {
          aiHdRunning: true,
          directFeed: {
            active: true,
            running: true,
            bindHost: '100.64.0.9',
            rtspPort: 8555,
            lastError: 'ticket_expired',
            lastErrorDetail: 'ticket rejected by listener',
            appliedClients: ['client-a', 'client-b'],
            lastTicketAcceptedAt: 1234,
            lastDenyReason: 'client_revoked',
            authHeartbeatAt: 2345,
            authSessions: 3,
            kickedTotal: 4,
            controlPlaneAgeSec: 5,
            jwksKid: 'connector-key-1',
          },
        },
      }),
    ]);
  });

  it('bounds untrusted direct-feed drift telemetry independently of gateway validation', async () => {
    const { service, liveStateModel } = fixture();
    (service as any).topologyClient = {
      send: jest.fn().mockReturnValue(
        of({
          camera: {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            agentId: 'agent-1',
            cameraId: 'cam-1',
            name: 'Entrance',
          },
        }),
      ),
    };

    await service.upsertLiveState({
      tenantId: 'tenant-a',
      body: {
        tenantId: 'tenant-a',
        agentId: 'agent-1',
        cameraId: 'cam-1',
        status: 'online',
        streamRuntime: {
          directFeed: {
            active: true,
            lastError: 'x'.repeat(256),
            lastErrorDetail: 'x'.repeat(2049),
            appliedClients: [
              ...Array.from({ length: 130 }, (_, index) => 'client-' + index),
              42,
              null,
              'x'.repeat(256),
            ],
            lastTicketAcceptedAt: '1234.9',
            lastDenyReason: 'x'.repeat(256),
            authHeartbeatAt: -5,
            authSessions: '3.8',
            kickedTotal: -2,
            controlPlaneAgeSec: Number.MAX_SAFE_INTEGER + 1000,
            jwksKid: 'x'.repeat(256),
          },
        },
      },
    });

    expect(liveStateModel.findOneAndUpdate.mock.calls[0][1].$set.streamRuntime).toEqual({
      directFeed: {
        active: true,
        appliedClients: Array.from({ length: 128 }, (_, index) => 'client-' + index),
        lastTicketAcceptedAt: 1234,
        authHeartbeatAt: 0,
        authSessions: 3,
        kickedTotal: 0,
        controlPlaneAgeSec: Number.MAX_SAFE_INTEGER,
      },
    });
  });

  it('drops an unusable direct-feed report rather than storing a half address', async () => {
    const { service, liveStateModel } = fixture();
    (service as any).topologyClient = {
      send: jest.fn().mockReturnValue(
        of({
          camera: {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            agentId: 'agent-1',
            cameraId: 'cam-1',
            name: 'Entrance',
          },
        }),
      ),
    };

    await service.upsertLiveState({
      tenantId: 'tenant-a',
      body: {
        tenantId: 'tenant-a',
        agentId: 'agent-1',
        cameraId: 'cam-1',
        status: 'online',
        streamRuntime: {
          directFeed: { bindHost: '   ', rtspPort: 70000 },
        },
      },
    });

    expect(liveStateModel.findOneAndUpdate.mock.calls[0][1].$set.streamRuntime).toEqual({});
  });

  it('builds dashboard history from Analytics perimeter events, not Topology dashboard handlers', async () => {
    const { service, perimeterEventModel } = fixture();
    perimeterEventModel.find.mockReturnValueOnce(
      query([
        {
          tenantId: 'tenant-a',
          type: 'perimeter',
          cameraId: 'cam-1',
          agentId: 'agent-1',
          count: 4,
          ts: Date.now(),
        },
      ]),
    );
    const send = jest.fn().mockReturnValue(
      of({
        items: [
          {
            tenantId: 'tenant-a',
            id: 'agent-1-cam-1',
            agentId: 'agent-1',
            cameraId: 'cam-1',
            zoneId: 'zone-1',
            site: 'site-1',
            name: 'Entrance',
          },
        ],
      }),
    );
    (service as any).topologyClient = { send };

    const history = await service.getDashboardHistory({ tenantId: 'tenant-a' });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'cameras.registry' },
      expect.objectContaining({ tenantId: 'tenant-a' }),
    );
    expect(history.cameras['agent-1-cam-1']).toEqual([expect.objectContaining({ value: 4 })]);
    expect(send).not.toHaveBeenCalledWith(
      expect.objectContaining({ cmd: expect.stringMatching(/^dashboard\./) }),
      expect.anything(),
    );
  });
});
