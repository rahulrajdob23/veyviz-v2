import {ConfiguredProviderExecution} from './configured-provider-execution';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';

// Dispatch boundary only: the real transaction, camera fence, and recovery need Mongo qualification.
it('routes a generic claimed attempt through its owner and retains an unconfirmed begin',async()=>{
  const owner=Object.create(ConfiguredProviderExecution.prototype) as ConfiguredProviderExecution;
  const now=Date.now(),cut={validUntil:now+60000},recipient={validUntil:now+60000};
  const cap={operation:{operationId:'operation',inputHash:'a'.repeat(64)},binding:{},current:{token:{},cut},recipient,used:false,began:false,returned:false,physicalInvoked:false};
  const finish=jest.fn().mockResolvedValue(false),release=jest.fn(),prepare=jest.fn().mockResolvedValue(cap);
  Object.assign(owner,{active:new Map(),genericActive:new Map(),current:{releaseGenericProviderCurrent:release},prepareGeneric:prepare,
    beginGeneric:jest.fn(async()=>{cap.began=true;}),finishGeneric:finish});
  const job={tenantId:'tenant',_id:'job',claimToken:'claim',payload:{notificationDecision:{policyExecutionVersion:2}}};
  const invoke=jest.fn(async()=>{expect(await owner.assess(job as never)).toBe('eligible');});
  expect(await owner.execute(job as never,invoke)).toBe('invoked');
  expect(invoke).toHaveBeenCalledTimes(1);expect(finish).toHaveBeenCalledWith(cap.operation,true,false);expect(release).toHaveBeenCalledWith(cap.current.token);
});

it('holds a version-2 attempt when its real current proof cannot be prepared',async()=>{
  const owner=Object.create(ConfiguredProviderExecution.prototype) as ConfiguredProviderExecution;
  Object.assign(owner,{active:new Map(),genericActive:new Map(),prepareGeneric:jest.fn().mockRejectedValue(new Error('unavailable'))});
  const invoke=jest.fn();
  expect(await owner.execute({tenantId:'tenant',_id:'job',claimToken:'claim',payload:{notificationDecision:{policyExecutionVersion:2}}} as never,invoke)).toBe('held');
  expect(invoke).not.toHaveBeenCalled();
});

it('consumes the active generic physical admission once and rejects stale or altered payloads',()=>{
  const owner=Object.create(ConfiguredProviderExecution.prototype) as ConfiguredProviderExecution;
  const job={tenantId:'tenant',_id:'job',claimToken:'claim',providerRequestKey:'request',payload:{notificationDecision:{policyExecutionVersion:2}}};
  const key=Reflect.get(owner,'claimKey').call(owner,job),cut={validUntil:Date.now()+60000};
  const cap={used:true,began:true,returned:false,physicalInvoked:false,current:{cut},recipient:{validUntil:Date.now()+60000},
    binding:{jobPayloadHash:ruleEpisodeHash(job.payload),providerRequestKey:'request',expiresAt:Date.now()+60000}};
  Object.assign(owner,{genericActive:new Map([[key,cap]])});
  expect(()=>owner.beforeProviderCall({...job,payload:{notificationDecision:{policyExecutionVersion:2,changed:true}}} as never)).toThrow();
  expect(cap.physicalInvoked).toBe(false);cap.binding.expiresAt=Date.now()-1;expect(()=>owner.beforeProviderCall(job as never)).toThrow();
  cap.binding.expiresAt=Date.now()+60000;owner.beforeProviderCall(job as never);expect(cap.physicalInvoked).toBe(true);
  expect(()=>owner.beforeProviderCall(job as never)).toThrow();
});
