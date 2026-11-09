import { of } from 'rxjs';
import { ZonesController } from './zones.controller';
import { ZonesService } from './zones.service';
import type { RequestUser } from '../../auth/types';

jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({ send: jest.fn() })),
}));

describe('zone upsert owner authority forwarding', () => {
  const token = process.env.INTERNAL_SERVICE_TOKEN;
  beforeAll(() => { process.env.INTERNAL_SERVICE_TOKEN = 'zone-fixture-token'; });
  afterAll(() => { process.env.INTERNAL_SERVICE_TOKEN = token; });
  const user = { sub: 'user-a', principalType: 'user', principalIds: ['group-a', 'user-a'] } as RequestUser;

  it('forwards current principal and source IP outside caller-controlled zone body', async () => {
    const service = new ZonesService();
    const send = jest.fn().mockReturnValue(of({ data: { id: 'zone-a' } }));
    Object.assign(service, { alertsClient: { send } });
    const body = { id: 'zone-a', floorId: 'floor-a', name: 'Zone', authContext: { principalIds: ['forged'] } };
    await expect(service.upsert(body, 'tenant-a', user, ' 203.0.113.10 ')).resolves.toEqual({ data: { id: 'zone-a' } });
    expect(send).toHaveBeenCalledWith({ cmd: 'zones.upsert' }, {
      tenantId: 'tenant-a', body, actorId:'user-a', internalToken: 'zone-fixture-token',
      authContext: { principalType: 'user', principalIds: ['user-a', 'group-a'], permissionId: 'topology.zones.write', sourceIp: '203.0.113.10' },
    });
    await service.upsert(body, 'tenant-a');
    expect(send.mock.calls[1][1].authContext).toBeUndefined();
  });

  it('keeps POST supplied-ID upserts and PUT path identity bound to the same human context', async () => {
    const upsert = jest.fn().mockResolvedValue({ data: {} });
    const controller = new ZonesController({ upsert } as unknown as ZonesService);
    const body = { id: 'body-zone', floorId: 'floor-a', name: 'Zone', bounds: {} };
    const req = { user, ip: '203.0.113.10', socket: { remoteAddress: '203.0.113.10' } } as never;
    await controller.create(body as never, 'tenant-a', req);
    expect(upsert).toHaveBeenLastCalledWith(body, 'tenant-a', user, '203.0.113.10');
    await controller.update('path-zone', body as never, 'tenant-a', req);
    expect(upsert).toHaveBeenLastCalledWith({ ...body, id: 'path-zone' }, 'tenant-a', user, '203.0.113.10');
  });
  it('forwards the authenticated subject for zone deletion',async()=>{
    const service=new ZonesService(),send=jest.fn().mockReturnValue(of({id:'zone-a'}));Object.assign(service,{alertsClient:{send}});
    await service.remove('zone-a','tenant-a',user,'203.0.113.10');
    expect(send).toHaveBeenCalledWith({cmd:'zones.delete'},expect.objectContaining({actorId:'user-a',authContext:{principalType:'user',principalIds:['user-a','group-a'],permissionId:'topology.zones.delete',sourceIp:'203.0.113.10'}}));
  });

});
