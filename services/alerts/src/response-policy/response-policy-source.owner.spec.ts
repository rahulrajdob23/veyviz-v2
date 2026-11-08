import {ResponsePolicySourceOwner} from './response-policy-source.owner';
import {AlertTypeEntity} from '../models/alert-type.model';

describe('catalog-derived alert type choices',()=>{
  const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const camera={tenantId:'tenant-a',registryId:'camera-a',siteId:'site-a',cameraId:'short-a',agentId:'agent-a'};
  const request={internalToken:'fixture-internal',tenantId:'tenant-a',actorId:'admin-a',actorType:'user',permissionId:'alerts.response_policies.read',allowedCameraIds:['camera-a'],body:{registryId:'camera-a'}};
  const type=(key:string,extra:Record<string,unknown>={}):Record<string,unknown>=>({tenantId:'tenant-a',id:key,key,label:key,category:'operational',enabled:true,...extra});
  let rows:ReturnType<typeof type>[],writes:jest.Mock,sourceReads:jest.Mock,topology:{currentCameraContext:jest.Mock;sourceLocationContext:jest.Mock};
  const makeOwner=(capability?:{supportsAlertType:jest.Mock})=>{
    const typeModel={find:jest.fn(()=>({sort:()=>({limit:()=>({lean:()=>({exec:async()=>rows})})})})),updateOne:writes,create:writes};
    const sourceModel={find:sourceReads,updateOne:writes,create:writes};
    const connection={model:jest.fn((name:string)=>name===AlertTypeEntity.name?typeModel:sourceModel)};
    return new ResponsePolicySourceOwner(connection as never,topology as never,undefined,capability);
  };
  beforeAll(()=>{process.env.INTERNAL_SERVICE_TOKEN='fixture-internal';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;});
  afterAll(()=>{if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;});
  beforeEach(()=>{rows=[type('custom-alpha'),type('custom-beta',{category:'suspicious'})];writes=jest.fn();sourceReads=jest.fn(()=>({limit:()=>({lean:()=>({exec:async()=>[]})})}));topology={currentCameraContext:jest.fn(async()=>camera),sourceLocationContext:jest.fn(async()=>camera)};});

  it('returns two arbitrary authorized catalog types without approvals or writes, unavailable until the receiver is wired',async()=>{
    const owner=makeOwner(),result=await owner.catalogTypeChoices(request);
    expect(result.data).toMatchObject([{kind:'alert_type',sourceId:'custom-alpha',domainClass:'operational',enabled:true,providerAvailable:false,unavailableReason:'generic_event_receiver_unavailable'},
      {kind:'alert_type',sourceId:'custom-beta',domainClass:'security',enabled:true,providerAvailable:false,unavailableReason:'generic_event_receiver_unavailable'}]);
    expect(result.data.every(value=>value.registryIds[0]==='camera-a'&&value.siteId==='site-a')).toBe(true);
    expect(sourceReads).not.toHaveBeenCalled();expect(writes).not.toHaveBeenCalled();
    expect((await owner.choices(request)).data).toEqual([]);expect(sourceReads).toHaveBeenCalled();expect(writes).not.toHaveBeenCalled();
  });
  it('preserves semantic identity on display rename and changes it when configuration changes',async()=>{
    const owner=makeOwner(),first=(await owner.catalogTypeChoices(request)).data[0];
    rows[0]={...rows[0],label:'Renamed',description:'Updated display description',shortName:'short',iconKey:'bell',updatedAt:new Date(),policyRevision:99};
    const renamed=(await owner.catalogTypeChoices(request)).data[0];expect(renamed.name).toBe('Renamed');expect(renamed.sourceRevision).toBe(first.sourceRevision);
    rows[0]={...rows[0],enabled:false};expect((await owner.catalogTypeChoices(request)).data[0].sourceRevision).not.toBe(first.sourceRevision);
  });
  it('shows disabled and scheduled state honestly and requires a trusted capability for availability',async()=>{
    rows=[type('a',{enabled:false}),type('b',{schedule:{timezone:'UTC',windows:[]}}),type('c')];
    const capability={supportsAlertType:jest.fn(()=>true)},result=await makeOwner(capability).catalogTypeChoices(request);
    expect(result.data).toMatchObject([{enabled:false,providerAvailable:false,unavailableReason:'alert_type_disabled'},
      {enabled:true,providerAvailable:false,unavailableReason:'alert_type_schedule_unavailable'},{enabled:true,providerAvailable:true}]);
    expect(capability.supportsAlertType).toHaveBeenCalledTimes(1);expect(writes).not.toHaveBeenCalled();
  });
  it('denies forged camera and tenant scope and rechecks topology before returning',async()=>{
    const owner=makeOwner();await expect(owner.catalogTypeChoices({...request,body:{registryId:'camera-b'}})).rejects.toThrow();
    topology.currentCameraContext.mockResolvedValueOnce({...camera,tenantId:'foreign'});await expect(owner.catalogTypeChoices(request)).rejects.toThrow();
    topology.currentCameraContext.mockResolvedValueOnce(camera).mockResolvedValueOnce({...camera,siteId:'other'});await expect(owner.catalogTypeChoices(request)).rejects.toThrow();
    rows=[type('foreign-camera',{scope:{cameraIds:['camera-b']}})];expect((await owner.catalogTypeChoices(request)).data).toEqual([]);
    rows=[type('foreign-tenant',{tenantId:'other'})];await expect(owner.catalogTypeChoices(request)).rejects.toThrow('response_policy_unavailable');
    expect(writes).not.toHaveBeenCalled();
  });
  it('rejects unknown or malformed scope and ambiguous equally specific types',async()=>{
    const owner=makeOwner();rows=[type('x',{scope:{unexpected:['camera-a']}})];await expect(owner.catalogTypeChoices(request)).rejects.toThrow('response_policy_unavailable');
    rows=[type('x',{scope:{cameraIds:'camera-a'}})];await expect(owner.catalogTypeChoices(request)).rejects.toThrow('response_policy_unavailable');
    rows=[type('x'),type('x')];await expect(owner.catalogTypeChoices(request)).rejects.toThrow('response_policy_unavailable');expect(writes).not.toHaveBeenCalled();
  });
});
