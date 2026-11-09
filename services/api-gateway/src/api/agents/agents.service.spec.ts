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
  it('forwards the real actor context with the operation-specific permission',async()=>{
    const service=new AgentsService(),send=jest.fn().mockReturnValue(of({}));
    (service as any).topologyClient={send};
    const user={sub:'human-a',principalType:'user',principalIds:['group-a']} as never;
    await firstValueFrom(service.register({id:'agent-a'},'tenant-a',user,'203.0.113.1'));
    expect(send).toHaveBeenLastCalledWith({cmd:'agents.create'},expect.objectContaining({authContext:{principalType:'user',principalIds:['human-a','group-a'],permissionId:'topology.agents.write',sourceIp:'203.0.113.1'}}));
    await firstValueFrom(service.remove('agent-a','tenant-a',user,'203.0.113.1'));
    expect(send).toHaveBeenLastCalledWith({cmd:'agents.delete'},expect.objectContaining({authContext:{principalType:'user',principalIds:['human-a','group-a'],permissionId:'topology.agents.delete',sourceIp:'203.0.113.1'}}));
  });

});
