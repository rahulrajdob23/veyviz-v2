import { UnauthorizedException } from '@nestjs/common';
import { of } from 'rxjs';
import { HeartbeatsService } from './heartbeats.service';

describe('HeartbeatsService ingest contract', () => {
  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  it('forwards heartbeat to the analytics-owned command when request and machine tenant match', async () => {
    const service = new HeartbeatsService();
    const send = jest.fn().mockReturnValue(of({ ok: true }));
    (service as any).analyticsClient = { send };

    const result = await service.ingest('tenant-a', {
      tenantId: 'tenant-a',
      agentId: 'agent-1',
      ts: Date.now(),
    });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'agents.heartbeats.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-internal-token',
        body: expect.objectContaining({
          tenantId: 'tenant-a',
          agentId: 'agent-1',
        }),
      }),
    );
    expect(result).toEqual({ ok: true });
  });

  it('rejects missing request tenantId', async () => {
    const service = new HeartbeatsService();
    await expect(
      service.ingest('   ', {
        tenantId: 'tenant-a',
        agentId: 'agent-1',
        ts: Date.now(),
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects machine heartbeat when source tenantId is missing', async () => {
    const service = new HeartbeatsService();
    await expect(
      service.ingest('kgf-studio', { agentId: 'agent-1', ts: Date.now() }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects machine heartbeat when request tenant and source tenant differ', async () => {
    const service = new HeartbeatsService();
    const send = jest.fn().mockReturnValue(of({ ok: true }));
    (service as any).analyticsClient = { send };

    await expect(
      service.ingest('kgf-studio', {
        tenantId: 'pukalakkatt-builders',
        agentId: 'agent-1',
        ts: Date.now(),
      }),
    ).rejects.toThrow('machine telemetry tenant mismatch');

    expect(send).not.toHaveBeenCalled();
  });
});
