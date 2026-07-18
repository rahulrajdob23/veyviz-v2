import { firstValueFrom, of } from 'rxjs';
import { AgentsService } from './agents.service';

describe('AgentsService ownership routing', () => {
  const previousToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
  });

  afterAll(() => {
    process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  });

  it('keeps inventory reads in Topology and sends operational health reads to Analytics', async () => {
    const service = new AgentsService();
    const topologySend = jest
      .fn()
      .mockReturnValue(of({ data: [{ id: 'agent-1' }] }));
    const analyticsSend = jest
      .fn()
      .mockReturnValue(of({ data: [{ id: 'agent-1', online: true }] }));
    (service as any).topologyClient = { send: topologySend };
    (service as any).analyticsClient = { send: analyticsSend };

    await expect(firstValueFrom(service.list({}, 'tenant-a'))).resolves.toEqual(
      {
        data: [{ id: 'agent-1' }],
      },
    );
    await expect(
      firstValueFrom(service.health(15000, 'tenant-a')),
    ).resolves.toEqual({
      data: [{ id: 'agent-1', online: true }],
    });

    expect(topologySend).toHaveBeenCalledWith(
      { cmd: 'agents.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-token',
      }),
    );
    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'agents.health' },
      expect.objectContaining({ tenantId: 'tenant-a', thresholdMs: 15000 }),
    );
  });
});
