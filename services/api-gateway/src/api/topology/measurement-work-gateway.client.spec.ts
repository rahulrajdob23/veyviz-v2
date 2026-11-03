jest.mock('../../common/internal-tcp-client',()=>({createInternalTcpClient:jest.fn()}));
import {of} from 'rxjs';
import {createInternalTcpClient} from '../../common/internal-tcp-client';
import {MeasurementWorkGatewayClient} from './measurement-work-gateway.client';
import type {RequestUser} from '../../auth/types';
const user:RequestUser={sub:'worker',tenantId:'tenant',principalType:'client',authnMethod:'service-client-mtls',roles:[],permissions:[],raw:{}};
const claim={version:1 as const,assignmentId:'queue',workGeneration:1,installationRef:'install',sessionEpoch:1,sourceInstanceId:'source'};
const fence={tenantId:'tenant',registryId:'registry',assignmentId:'queue',measurementBindingIds:['queue'],publisherId:'worker',installationRef:'install',sessionEpoch:1,sourceInstanceId:'source',
 workGeneration:1,state:'active',expiresAt:new Date(Date.now()+120_000).toISOString()};
describe('fresh claimed work owner boundary',()=>{
 const prior={...process.env};afterEach(()=>{process.env={...prior};jest.clearAllMocks();});
 function fixture(reply:unknown){process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN='test-only';delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
  const send=jest.fn(()=>of(reply));(createInternalTcpClient as jest.Mock).mockReturnValue({send});return {service:new MeasurementWorkGatewayClient(),send};}
 it('stamps authenticated tenant/publisher and compares generation, bundle membership and source instance',async()=>{
  const f=fixture({data:{fence,authorityEventId:'ack',projectionSeq:1,calibrationVersion:1}});
  await expect(f.service.authorize('tenant','registry',['queue'],user,claim,'source')).resolves.toMatchObject({fence});
  expect(f.send).toHaveBeenCalledWith({cmd:'device_identity.ai-work.resolve.v1'},expect.objectContaining({tenantId:'tenant',publisherId:'worker',claim}));
  await expect(f.service.authorize('tenant','registry',['queue'],user,claim,'wrong-process')).rejects.toThrow();
  await expect(f.service.authorize('tenant','registry',['entrance'],user,claim,'source')).rejects.toThrow();
  await expect(f.service.authorize('tenant','registry',['queue'],{...user,principalType:'user'},claim,'source')).rejects.toThrow();
 });
 it('rejects a new-generation/new-session reply to an old queued claim; never rewrites the old body',async()=>{
  const f=fixture({data:{fence:{...fence,workGeneration:2,sessionEpoch:2},authorityEventId:'new-ack',projectionSeq:1,calibrationVersion:1}});
  await expect(f.service.authorize('tenant','registry',['queue'],user,claim,'source')).rejects.toThrow('no longer current');
 });
 it('legacy absence requests explicit read-only owner authorization and cannot invent accepted authority',async()=>{
  const f=fixture({data:{authorized:true}});await expect(f.service.authorize('tenant','registry',['entrance'],user)).resolves.toBeUndefined();
  expect(f.send).toHaveBeenCalledWith({cmd:'device_identity.ai-work.authorize-legacy.v1'},expect.objectContaining({measurementBindingIds:['entrance']}));
  const empty=fixture({data:{authorized:true}});await expect(empty.service.authorize('tenant','registry',[],user)).resolves.toBeUndefined();
  expect(empty.send).toHaveBeenCalledWith({cmd:'device_identity.ai-work.authorize-legacy.v1'},expect.objectContaining({measurementBindingIds:[]}));
  const bad=fixture({data:{authorized:false}});await expect(bad.service.authorize('tenant','registry',['entrance'],user)).rejects.toThrow();
 });
});
