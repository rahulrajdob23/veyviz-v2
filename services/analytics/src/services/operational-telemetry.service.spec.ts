/* eslint-disable @typescript-eslint/no-explicit-any */
import { ServiceUnavailableException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { OperationalTelemetryService } from './operational-telemetry.service';

function query<T>(value: T) {
  return {
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
}

describe('OperationalTelemetryService ownership', () => {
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
      const result = await service.listLiveCameras({ tenantId: 'tenant-a' });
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
