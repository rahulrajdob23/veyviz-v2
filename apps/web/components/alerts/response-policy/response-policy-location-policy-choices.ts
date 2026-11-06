import type {ComponentProps} from 'react';
import type {ResponsePolicyV1} from '@veyviz/contracts/dist/response-policy-v1';
import type {ResponsePolicyEditor} from './response-policy-editor';
import type {VerifiedPolicyLocationChoice} from './response-policy-location-choices';
import {describeRulePredicate} from './response-policy-predicate-description';

type Choices=Pick<ComponentProps<typeof ResponsePolicyEditor>,'locations'|'sources'|'cameras'|'routes'|'notificationTypes'>;
const key=(value:Choices['sources'][number])=>JSON.stringify([value.id,value.kind,value.domainClass,value.binding,value.externalRegistryIds]);
function sourcesForLocation(snapshot:VerifiedPolicyLocationChoice){
  const {location,catalogs}=snapshot;if(!location.enabled||new Set(catalogs.map(item=>item.camera.registryId)).size!==catalogs.length)return null;
  const ids=[...new Set(location.members.map(member=>member.registryId))];if(ids.length!==catalogs.length)return null;
  const sources:Choices['sources']=[],cameras:Choices['cameras']=[],ruleGeometries=new Map<string,string>();
  for(const registryId of ids){const catalog=catalogs.find(item=>item.camera.registryId===registryId);if(!catalog||catalog.camera.siteId!==location.siteId)return null;
    cameras.push({id:registryId,label:catalog.camera.name});
  }
  for(const member of location.members){const catalog=catalogs.find(item=>item.camera.registryId===member.registryId)!;
    const drawings=catalog.drawings.filter(item=>item.geometryId===member.geometryId),drawing=drawings[0];
    if(drawings.length!==1||drawing.geometryRevisionId!==member.geometryRevisionId||drawing.geometryHash!==member.geometryHash||drawing.calibrationVersion!==member.calibrationVersion)return null;
    if(new Set(drawing.rules.map(rule=>rule.ruleId)).size!==drawing.rules.length)return null;
    for(const rule of drawing.rules){const identity=JSON.stringify([member.registryId,rule.ruleId]);
      if(ruleGeometries.has(identity)||new Set(rule.predicates.map(item=>item.predicateIndex)).size!==rule.predicates.length)return null;ruleGeometries.set(identity,member.geometryId);
      for(const predicate of rule.predicates){
      const purpose=predicate.predicate.purpose;if(!purpose)continue;
      sources.push({id:rule.ruleId,label:`${catalog.camera.name} · ${drawing.name} · ${rule.name} · ${describeRulePredicate(predicate.predicate)}`,
        kind:'rule',domainClass:purpose,binding:{registryId:member.registryId,ruleRevisionId:rule.ruleRevisionId,predicateIndex:predicate.predicateIndex,creatable:true}});
      }
    }
  }
  const reference={kind:'named_location',id:location.locationId,siteId:location.siteId,revision:location.revisionId};
  const external=new Map<string,NonNullable<(typeof catalogs)[number]['externalSources']>[number]>();
  for(const catalog of catalogs)for(const candidate of catalog.externalSources??[]){const previous=external.get(candidate.sourceId);if(previous&&JSON.stringify(previous)!==JSON.stringify(candidate))return null;external.set(candidate.sourceId,candidate);}
  for(const candidate of external.values()){
    if(!((candidate.kind==='coverage_observation'&&candidate.domainClass==='health')||(candidate.kind==='visit_state'&&candidate.domainClass==='operational'))||JSON.stringify(candidate.location)!==JSON.stringify(reference)||
      candidate.registryIds.some(id=>!ids.includes(id)))continue;
    if(!candidate.registryIds.every(id=>catalogs.find(item=>item.camera.registryId===id)?.externalSources?.some(item=>JSON.stringify(item)===JSON.stringify(candidate))))continue;
    sources.push({id:candidate.sourceId,label:candidate.name,kind:'external_alert',domainClass:candidate.domainClass,externalRegistryIds:candidate.registryIds,externalKind:candidate.kind==='visit_state'?'visit_state':'coverage_observation',providerAvailable:candidate.providerAvailable});
  }
  return new Set(sources.map(key)).size===sources.length?{sources,cameras}:null;
}
export function namedLocationDraftChoices(snapshot:VerifiedPolicyLocationChoice){
  const choices=sourcesForLocation(snapshot);if(!choices)return [];
  const location={kind:'named_location' as const,id:snapshot.location.locationId,siteId:snapshot.location.siteId,revision:snapshot.location.revisionId};
  return choices.sources.flatMap(source=>source.binding?[{label:`${snapshot.location.name} · ${source.label}`,location,
    selector:{kind:'rule' as const,sourceId:source.id,domainClass:source.domainClass,registryIds:[source.binding.registryId],
      ruleRevisions:[source.binding.ruleRevisionId],predicateIndex:source.binding.predicateIndex}}]:[]);
}
export function describeNamedLocationPolicy(snapshot:VerifiedPolicyLocationChoice,policy:ResponsePolicyV1){
  const location=snapshot.location,available=sourcesForLocation(snapshot);
  if(!available||policy.tenantId!==location.tenantId||policy.location.kind!=='named_location'||policy.location.id!==location.locationId||
    policy.location.siteId!==location.siteId||policy.location.revision!==location.revisionId||policy.stages.some(stage=>stage.routeRefs.some(ref=>!/^i4-policy-route:[a-f0-9]{64}$/.test(ref))))return null;
  const sources=[...available.sources];
  for(const selector of policy.selectors){
    if(selector.kind==='ledger_overdue'){const camera=available.cameras.find(item=>selector.registryIds.length===1&&item.id===selector.registryIds[0]);
      if(!camera||selector.domainClass!=='operational'||!['ledger-deadline:acceptance','ledger-deadline:attendance'].includes(selector.sourceId)||selector.ruleRevisions!==undefined||selector.predicateIndex!==undefined||!policy.selectors.some(parent=>parent.kind==='rule'&&parent.registryIds.includes(camera.id)))return null;
      sources.push({id:selector.sourceId,label:`${selector.sourceId.endsWith('acceptance')?'Missed acceptance':'Missed attendance'} · ${camera.label}`,kind:'ledger_overdue',domainClass:'operational',ledgerRegistryIds:selector.registryIds});continue;}
    if(selector.kind==='external_alert'){if(!sources.some(source=>source.kind==='external_alert'&&source.id===selector.sourceId&&source.domainClass===selector.domainClass&&source.externalRegistryIds&&JSON.stringify([...source.externalRegistryIds].sort())===JSON.stringify([...selector.registryIds].sort())&&selector.ruleRevisions===undefined&&selector.predicateIndex===undefined))return null;continue;}
    if(selector.kind!=='rule'||selector.registryIds.length!==1||selector.ruleRevisions?.length!==1)return null;
    const catalog=snapshot.catalogs.find(item=>item.camera.registryId===selector.registryIds[0]);if(!catalog)return null;
    const members=location.members.filter(member=>member.registryId===selector.registryIds[0]);
    const matches=members.flatMap(member=>catalog.drawings.filter(drawing=>drawing.geometryId===member.geometryId).flatMap(drawing=>drawing.rules.filter(rule=>
      rule.ruleId===selector.sourceId&&rule.ruleRevisionId===selector.ruleRevisions![0]).map(rule=>({drawing,rule}))));
    if(matches.length!==1)return null;const {drawing,rule}=matches[0],predicates=rule.predicates.filter(item=>item.predicateIndex===(selector.predicateIndex??0));
    if(predicates.length!==1)return null;const predicate=predicates[0];
    if(!sources.some(source=>source.id===selector.sourceId&&source.domainClass===selector.domainClass&&source.binding?.registryId===selector.registryIds[0]&&
      source.binding.ruleRevisionId===selector.ruleRevisions![0]&&source.binding.predicateIndex===(selector.predicateIndex??0)))
      sources.push({id:selector.sourceId,label:`${catalog.camera.name} · ${drawing.name} · ${rule.name} · ${describeRulePredicate(predicate.predicate)}`,kind:'rule',domainClass:selector.domainClass,
        binding:{registryId:catalog.camera.registryId,ruleRevisionId:rule.ruleRevisionId,predicateIndex:predicate.predicateIndex,creatable:predicate.predicate.purpose===selector.domainClass}});
  }
  const choices:Choices={locations:[{id:'named-selected',label:location.name,location:policy.location}],sources,cameras:available.cameras,routes:[]};
  return {label:`${location.name} · ${policy.stages.map(stage=>`${stage.condition.kind} ${stage.severity}`).join(', ')}`,choices};
}
