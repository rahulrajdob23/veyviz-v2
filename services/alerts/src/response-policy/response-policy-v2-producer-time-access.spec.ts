import {GenericProducerTimeAccess} from './response-policy-v2-producer-time-access';

describe('generic producer time configuration access',()=>{
  const identity={data:{tenantId:'tenant-a',clientId:'client-a',adminStatus:'active'}};
  it('requires current human configuration and client ingest permissions at the same camera',async()=>{
    const resolve=jest.fn(async(_owner:string,_command:string,_tenant:string,body:Record<string,unknown>)=>({data:[body.principalType==='user'?'alerts.response_policies.configure':'alerts.ingest.write']}));
    const readClient=jest.fn(async()=>identity),owner=new GenericProducerTimeAccess(resolve as never,readClient);
    expect(await owner.current('tenant-a','camera-a','operator-a','client-a')).toBe(true);
    expect(resolve).toHaveBeenCalledWith('iam','iam.permissions.resolve','tenant-a',{principalType:'user',principalId:'operator-a',context:{cameraId:'camera-a'}});
    expect(resolve).toHaveBeenCalledWith('iam','iam.permissions.resolve','tenant-a',{principalType:'client',principalId:'client-a',context:{cameraId:'camera-a'}});
    expect(readClient).toHaveBeenCalledWith('tenant-a','client-a');
  });
  it('denies absent permissions, foreign identity, inactive clients and owner failure',async()=>{
    const allow=jest.fn(async()=>({data:['alerts.response_policies.configure','alerts.ingest.write']}));
    for(const data of [{...identity.data,tenantId:'foreign'},{...identity.data,clientId:'other'},{...identity.data,adminStatus:'disabled'}])
      expect(await new GenericProducerTimeAccess(allow as never,async()=>({data})).current('tenant-a','camera-a','operator-a','client-a')).toBe(false);
    expect(await new GenericProducerTimeAccess(jest.fn(async()=>({data:[]})) as never,async()=>identity).current('tenant-a','camera-a','operator-a','client-a')).toBe(false);
    expect(await new GenericProducerTimeAccess(allow as never,async()=>{throw new Error('unavailable');}).current('tenant-a','camera-a','operator-a','client-a')).toBe(false);
  });
  it('rechecks the actual scoped machine without synthesizing a human principal',async()=>{
    const resolve=jest.fn(async()=>({data:['alerts.ingest.write']})),readClient=jest.fn(async()=>identity),owner=new GenericProducerTimeAccess(resolve as never,readClient);
    expect(await owner.currentMachine('tenant-a','camera-a','client-a')).toBe(true);
    expect(resolve).toHaveBeenCalledWith('iam','iam.permissions.resolve','tenant-a',{principalType:'client',principalId:'client-a',context:{cameraId:'camera-a'}});
    expect(resolve).toHaveBeenCalledTimes(1);expect(readClient).toHaveBeenCalledWith('tenant-a','client-a');
    resolve.mockResolvedValueOnce({data:[]});expect(await owner.currentMachine('tenant-a','camera-a','client-a')).toBe(false);
  });

});
