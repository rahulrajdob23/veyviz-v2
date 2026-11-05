import {NotificationRuntime} from '../notification-decisions/notification-runtime';
import {ResponsePolicyTopologyScope} from './response-policy.topology-scope';
import {ResponsePolicyRouteOwner} from './response-policy-route.owner';
import {policy as fixture} from './response-policy.test-fixtures';
import {RESPONSE_POLICY_MODEL} from './response-policy.store';

it('reopens a genuine mounted capability with execution OFF and offers the second native-anchored deadline',async()=>{
  const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE,oldGate=process.env.I3_LEDGER_PATH_QUALIFIED;
  process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;delete process.env.I3_LEDGER_PATH_QUALIFIED;
  try{
    const ownerModel = {};
    const connection={models:{[RESPONSE_POLICY_MODEL]:ownerModel},model:jest.fn(()=>ownerModel)},outbox={registerI4AttemptGuard:jest.fn()};
    const runtime=new NotificationRuntime(connection as never,{} as never,{} as never,outbox as never,{} as never,{} as never);
    const topology=new ResponsePolicyTopologyScope(),capability=Reflect.get(runtime,'ledgerPolicyCapability').call(runtime);topology.bindLedgerSources(capability);
    const policy=fixture();policy.state='draft';policy.location={kind:'drawing',id:'drawing',siteId:'site',revision:'drawing-revision'};
    policy.selectors[0].ruleRevisions=['rule-rev'];policy.selectors.push({id:'miss',kind:'ledger_overdue',sourceId:'ledger-deadline:acceptance',domainClass:'operational',registryIds:['camera-a']});
    const projection={tenantId:'tenant',siteId:'site',registryId:'camera-a',cameraId:'physical',calibrationVersion:4,
      geometries:[{geometryId:'drawing',geometryRevisionId:'drawing-revision',tenantId:'tenant',siteId:'site',registryId:'camera-a',cameraId:'physical',calibrationVersion:4}],
      geometryRevisionIdByRuleId:{'crowd-rule':'drawing-revision'},rules:[{ruleId:'crowd-rule',ruleRevisionId:'rule-rev',tenantId:'tenant',registryId:'camera-a',cameraId:'physical',calibrationVersion:4,active:true,enabled:true,reviewStatus:'approved',geometryId:'drawing',condition:{predicates:[{purpose:'operational'}]}}]};
    Reflect.set(topology,'projection',async()=>projection);Reflect.set(topology,'catalog',async()=>({camera:{registryId:'camera-a',siteId:'site',name:'Entrance'},drawings:[{geometryId:'drawing',geometryRevisionId:'drawing-revision',rules:[{ruleId:'crowd-rule',ruleRevisionId:'rule-rev',alertTypeKey:'person_down',predicates:[{predicateIndex:0,predicate:{purpose:'operational'}}]}]}]}));
    const owner=new ResponsePolicyRouteOwner({} as never,topology),request={internalToken:'fixture-token',tenantId:'tenant',actorId:'admin',actorType:'user',permissionId:'alerts.response_policies.configure',allowedCameraIds:['camera-a'],body:{policy,stageId:'medium'}};
    const result=await owner.ledgerChoices(request);expect(result.data.items).toEqual([{sourceId:'ledger-deadline:attendance',registryId:'camera-a',label:'Missed attendance · Entrance',providerAvailable:false}]);
    expect(await capability.allows(policy,new Set(['camera-a']),false)).toBe(true);expect(await capability.allows(policy,new Set(['camera-a']),true)).toBe(false);
    await expect(owner.ledgerChoices({...request,allowedCameraIds:[]})).rejects.toBeDefined();
  }finally{if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;if(oldGate===undefined)delete process.env.I3_LEDGER_PATH_QUALIFIED;else process.env.I3_LEDGER_PATH_QUALIFIED=oldGate;}
});
