import {ResponsePolicyV2Schema} from '@veyviz/contracts/dist/response-policy-v2';
import {policy,T0} from '../response-policy/response-policy.test-fixtures';
import {policyHash} from '../response-policy/response-policy.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {catalogEventBinding,CATALOG_EVENT_BINDING_KIND} from './source-owner/catalog-event-binding';
import {SOURCE_COMPLETION_KIND} from './source-owner/notification-source-owner.contract';
import {PolicyNotificationRoutes} from './policy-notification-routes';

// Model doubles prove selected-type routing only; they do not prove a mounted cut or provider delivery.
it('uses the selected response type, not the incoming generic type, for eligible WhatsApp defaults',async()=>{
  const {windowMs:unused,...base}=policy();void unused;
  const selected=ResponsePolicyV2Schema.parse({...base,schemaVersion:'responsePolicyV2',state:'published',clear:'manual',location:{kind:'camera',id:'camera-a',siteId:'site',revision:'camera-rev'},
    selectors:[{id:'input',kind:'alert_type',sourceId:'incoming-b',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-a']}],
    followUp:{workflow:'operations_ledger',workflowId:'workflow',taskPolicyRevision:'r1',ownerId:'staff',verificationRequired:true},
    notifications:{mode:'alert_type_defaults',responseTypeKey:'selected-response',occasions:['initial']},
    stages:[{id:'medium',severity:'medium',requires:[],routeRefs:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'input'}}}]});
  const source={contractVersion:'alerts.source-actionable.v1',id:'source-id',tenantId:selected.tenantId,registryId:'camera-a',eventId:'event',incidentId:'incident',
    typeKey:'incoming-b',severity:'medium',occurredAt:T0,edge:'exact_type',causalActionId:'cause',sourceRevision:1,routingAuthorityRef:'route-authority',routingRevision:1};
  const sourceHash=ruleEpisodeHash(source),reference={kind:'source_actionable',contractVersion:'alerts.source-actionable.v1',tenantId:selected.tenantId,registryId:'camera-a',id:source.id,hash:sourceHash};
  const binding=catalogEventBinding({version:1,tenantId:selected.tenantId,registryId:'camera-a',siteId:'site',eventId:'event',incidentId:'incident',sourceFactId:source.id,
    sourceFactHash:sourceHash,catalogKey:'incoming-b',catalogSemanticRevision:'a'.repeat(64),domainClass:'operational',selectionContext:{cameraId:'camera-a',siteId:'site'},selectionContextHash:ruleEpisodeHash({cameraId:'camera-a',siteId:'site'})});
  const fact={id:'action',tenantId:selected.tenantId,policyId:selected.policyId,policyRevision:selected.revision,caseId:'case',stageId:'medium',severity:'medium',occurredAt:T0,
    factIds:[source.id],incidentIds:['incident'],registryIds:['camera-a'],routeRefs:[],reason:'committed',kind:'stage'};
  const state={tenantId:selected.tenantId,policyId:selected.policyId,id:'case',revision:selected.revision,status:'active',stages:{medium:{at:T0,factIds:[source.id]}},
    v2:{policyHash:policyHash(selected),contestedStages:[],acceptedFacts:[{id:source.id,payloadHash:sourceHash}],committedStages:{medium:{factIds:[source.id],factHashes:[sourceHash]}}}};
  const origin={version:1,tenantId:selected.tenantId,policyId:selected.policyId,policyRevision:selected.revision,policyHash:policyHash(selected),caseId:'case',stageId:'medium',causalActionId:'cause',sourceFactId:source.id,sourceFactHash:sourceHash,actionableHash:policyHash(fact)};
  const completion={version:1,producer:'source',tenantId:selected.tenantId,causalActionId:'cause',captureHash:'b'.repeat(64),sourceRevision:1,routingAuthorityRef:'route-authority',routingRevision:1,controlHash:'c'.repeat(64),references:[reference]};
  const values:Record<string,unknown>={actionable:fact,head:{enabled:true,revision:selected.revision,publishedRevision:selected.revision},case:state,revision:selected,'i3.generic-actionable-origin':origin,
    'v2.source-enrollment':{registryId:'camera-a',factHash:sourceHash,caseId:'case',revision:selected.revision,catalogBindingHash:binding.digest}};
  const tx={session:{},get:async(kind:string)=>values[kind]};
  const rows={findOne:jest.fn((query:{kind:string})=>({session:()=>({lean:()=>({exec:async()=>({data:query.kind===SOURCE_COMPLETION_KIND?completion:query.kind===CATALOG_EVENT_BINDING_KIND?binding:null})})})}))};
  const defaults={resolve:jest.fn().mockResolvedValue({email:[],whatsapp:['+15550001111'],hash:'d'.repeat(64)})};
  const book={routingRevision:1,recipients:[{id:'recipient',channel:'whatsapp',contact:'+15550001111',i4Binding:{principalId:'person',consent:'opted_in'}}]};
  const owner=Object.create(PolicyNotificationRoutes.prototype);
  Object.assign(owner,{rows,policies:{transaction:async(_tenant:string,_policy:string,work:(arg:unknown)=>Promise<unknown>)=>work(tx)},
    source:{readRetainedGenericInSession:jest.fn().mockResolvedValue(source)},typeDefaults:defaults,
    routing:{readVersioned:jest.fn().mockResolvedValue(book),assertVersionInSession:jest.fn().mockResolvedValue(true)}});
  const cut={trigger:{tenantId:selected.tenantId,causalActionId:'cause'},reasons:[{id:'reason',actionable:fact}]};
  const contexts=await Reflect.get(owner,'contexts').call(owner,cut);
  expect(defaults.resolve).toHaveBeenCalledWith(selected.tenantId,['camera-a'],'selected-response','medium',tx.session);
  expect(contexts[0]).toMatchObject({typeKeys:['selected-response'],purposes:['operational'],routes:[{recipientId:'recipient',typeKeys:['selected-response']}]});
  expect(contexts[0].typeKeys).not.toContain('incoming-b');
  values.head={enabled:false,revision:selected.revision,publishedRevision:selected.revision};
  await expect(Reflect.get(owner,'contexts').call(owner,cut)).rejects.toThrow();
});
