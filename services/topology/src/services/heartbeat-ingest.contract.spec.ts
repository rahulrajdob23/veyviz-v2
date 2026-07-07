import { AgentsService } from './agents.service';
import { ForbiddenException } from '@nestjs/common';

describe('Heartbeat ingest contract', () => {
  it('persists heartbeat and updates lastSeen for tenant-scoped agent', async () => {
    const heartbeatCreateExec = jest.fn().mockResolvedValue(undefined);
    const heartbeatModel = {
      create: heartbeatCreateExec,
      aggregate: jest.fn(),
    };
    const updateExec = jest.fn().mockResolvedValue({ acknowledged: true });
    const deviceUpdateExec = jest.fn().mockResolvedValue({ acknowledged: true });
    const agentModel = {
      updateOne: jest.fn().mockReturnValue({ exec: updateExec }),
    };
    const deviceModel = {
      updateOne: jest.fn().mockReturnValue({ exec: deviceUpdateExec }),
    };
    const devices = {
      evaluateHeartbeatIngestMapping: jest.fn().mockResolvedValue({
        allowed: true,
        normalizedDeviceId: 'raspberry-pi',
        resolvedBy: 'agent_binding',
      }),
    };

    const service = new AgentsService(
      agentModel as never,
      {} as never,
      {} as never,
      heartbeatModel as never,
      {} as never,
      deviceModel as never,
      devices as never,
    );

    const ts = Date.now();
    const result = await service.ingestHeartbeat(
      {
        agentId: 'agent-1',
        ts,
        deviceId: 'raspberry-pi',
        userPropertyDeviceId: 'raspberry-pi',
        originProducerPrincipal: 'veyviz-processor',
        live: { camerasOnline: 4, status: 'online' },
      },
      'tenant-a',
    );

    expect(devices.evaluateHeartbeatIngestMapping).toHaveBeenCalled();
    expect(heartbeatCreateExec).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        agentId: 'agent-1',
        ts,
        deviceId: 'raspberry-pi',
        originProducerPrincipal: 'veyviz-processor',
      }),
    );
    expect(agentModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', id: 'agent-1' },
      { $set: { lastSeen: ts } },
      { upsert: false },
    );
    expect(deviceModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', deviceId: 'raspberry-pi' },
      { $set: { lastSeen: new Date(ts) } },
      { upsert: false },
    );
    expect(result).toEqual({ ok: true, agentId: 'agent-1', ts });
  });

  it('denies heartbeat ingest when device mapping enforcement fails', async () => {
    const heartbeatModel = {
      create: jest.fn(),
      aggregate: jest.fn(),
    };
    const agentModel = {
      updateOne: jest.fn().mockReturnValue({ exec: jest.fn() }),
    };
    const deviceModel = {
      updateOne: jest.fn().mockReturnValue({ exec: jest.fn() }),
    };
    const devices = {
      evaluateHeartbeatIngestMapping: jest.fn().mockResolvedValue({
        allowed: false,
        reason: 'device_agent_not_allowed',
        resolvedBy: 'none',
      }),
    };

    const service = new AgentsService(
      agentModel as never,
      {} as never,
      {} as never,
      heartbeatModel as never,
      {} as never,
      deviceModel as never,
      devices as never,
    );

    await expect(
      service.ingestHeartbeat({ agentId: 'agent-1', ts: Date.now() }, 'tenant-a'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(heartbeatModel.create).not.toHaveBeenCalled();
    expect(deviceModel.updateOne).not.toHaveBeenCalled();
  });
});
