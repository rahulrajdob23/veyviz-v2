import {MeasurementConfigProjectionV2Schema} from '@veyviz/shared/dist/domain/measurement-v2';
import {PolicyLocationV1Schema} from '@veyviz/contracts/dist/policy-location-v1';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {policy,T0} from './response-policy.test-fixtures';
export function namedLocationFixture(){
  const at=new Date(T0).toISOString(),hash=`sha256:${'a'.repeat(64)}`;
  const projection=(registryId:string)=>{
    const scope={tenantId:'tenant',siteId:'site',registryId,cameraId:`local-${registryId}`,calibrationVersion:registryId==='camera-a'?1:2},geometryId=`drawing-${registryId}`;
    const geometry={...scope,geometryId,geometryRevisionId:`geometry-${registryId}`,geometryHash:hash,geometryType:'polygon',points:[{x:0,y:0},{x:1,y:0},{x:1,y:1}],createdBy:'fixture',createdAt:at};
    const binding={...scope,geometryId,measurementBindingId:'queue',measurementKind:'queue_depth',intent:'queue_zone',objectClass:'person',requiredCapabilities:[],currentAnalyticsEnabled:true,historyAnalyticsEnabled:false,siteOccupancyContribution:false,freshnessThresholdSeconds:60,enabled:true,bindingRevisionId:'binding-rev',bindingHash:hash,createdBy:'fixture',createdAt:at,updatedBy:'fixture',updatedAt:at};
    const {siteId:_site,...ruleScope}=scope,rule={...ruleScope,ruleId:'queue-rule',ruleRevisionId:'rule-rev',ruleHash:hash,name:'Queue',geometryId,measurementBindingIds:['queue'],
      condition:{operator:'all',predicates:[{predicate:'queue_depth',comparison:'gte',value:5,purpose:'operational'}]},schedule:{mode:'always_active',timezone:'UTC',windows:[]},alertTypeKey:'queue-type',
      episodePolicy:{clearDurationSeconds:0,cooldownSeconds:0,evidenceLossGraceSeconds:0},enabled:true,active:true,reviewStatus:'approved',updatedBy:'fixture',updatedAt:at};
    return MeasurementConfigProjectionV2Schema.parse({...scope,projectionSeq:1,projectedAt:at,geometries:[geometry],bindings:[binding],rules:[rule],
      geometryRevisionIdByMeasurementBindingId:{queue:geometry.geometryRevisionId},geometryRevisionIdByRuleId:{'queue-rule':geometry.geometryRevisionId}});
  };
  const projections=new Map(['camera-a','camera-b'].map(registryId=>[registryId,projection(registryId)]));
  const body={version:1 as const,tenantId:'tenant',locationId:'east-exit',siteId:'site',name:'East Exit',enabled:true,revision:1,createdBy:'operator',createdAt:at,
    members:[...projections.values()].map(value=>({registryId:value.registryId,geometryId:value.geometries[0].geometryId,geometryRevisionId:value.geometries[0].geometryRevisionId,
      geometryHash:value.geometries[0].geometryHash,calibrationVersion:value.calibrationVersion}))};
  const payloadHash=ruleEpisodeHash(body),location=PolicyLocationV1Schema.parse({...body,payloadHash,revisionId:`policy-location-revision:${payloadHash}`});
  const selected=policy();selected.location={kind:'named_location',id:location.locationId,siteId:location.siteId,revision:location.revisionId};
  selected.selectors=['camera-a','camera-b'].map((registryId,index)=>({...selected.selectors[0],id:`source-${index}`,sourceId:'queue-rule',registryIds:[registryId],ruleRevisions:['rule-rev'],predicateIndex:0}));
  selected.stages[0].condition={kind:'corroboration',selectorIds:selected.selectors.map(selector=>selector.id),ordered:false,independent:true,withinMs:1000};selected.stages[0].routeRefs=[];
  return {selected,location,projections,projection};
}
