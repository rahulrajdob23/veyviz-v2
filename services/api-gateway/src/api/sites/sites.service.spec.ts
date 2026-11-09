import {of} from 'rxjs';
import {SitesService} from './sites.service';
const mockSend=jest.fn();
jest.mock('../../common/internal-tcp-client',()=>({createInternalTcpClient:()=>({send:mockSend})}));
describe('site scope authority forwarding',()=>{
  const previous=process.env.INTERNAL_SERVICE_TOKEN;
  beforeEach(()=>{process.env.INTERNAL_SERVICE_TOKEN='test-token';mockSend.mockReset();mockSend.mockReturnValue(of({id:'site-a'}));});
  afterAll(()=>{if(previous===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=previous;});
  it('forwards the actual subject for an ordinary site update and rejects missing actor',async()=>{
    const service=new SitesService(),body={id:'site-a',name:'Site'};
    await expect(service.upsert(body,'tenant-a','site-a')).rejects.toThrow();expect(mockSend).not.toHaveBeenCalled();
    await service.upsert(body,'tenant-a','site-a',{sub:'human-a',tenantId:'tenant-a',principalType:'user',principalIds:['group-a']} as never,'203.0.113.1');
    expect(mockSend).toHaveBeenCalledWith({cmd:'sites.upsert'},expect.objectContaining({tenantId:'tenant-a',body,
      actor:{id:'human-a',tenantId:'tenant-a',principalType:'user'},authContext:{principalType:'user',principalIds:['human-a','group-a'],permissionId:'topology.sites.write',sourceIp:'203.0.113.1'}}));
  });
});