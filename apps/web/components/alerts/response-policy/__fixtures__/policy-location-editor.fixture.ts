import type {PolicyLocationV1} from '@veyviz/contracts/dist/policy-location-v1';
import type {ResponsePolicyV1} from '@veyviz/contracts/dist/response-policy-v1';
import type {ResponsePolicyCatalog} from '../response-policy-client';
import type {VerifiedPolicyLocationChoice} from '../response-policy-location-choices';

// Browser tests supply an explicit transport boundary. The coupled Gateway/Topology
// suite separately obtains these coordinates and revisions from the real owner.
export const locationEditorCatalog=(id:string):ResponsePolicyCatalog=>({camera:{registryId:id,name:`Camera ${id}`,siteId:'site'},drawings:[{
  geometryId:`drawing-${id}`,geometryRevisionId:`drawing-${id}-rev`,geometryHash:`owner-hash-${id}`,calibrationVersion:4,name:`Drawing ${id}`,
  rules:[{ruleId:`rule-${id}`,ruleRevisionId:`rule-${id}-rev`,name:`Rule ${id}`,predicates:[{predicateIndex:0,
    predicate:{predicate:'occupancy_count',comparison:'gte',value:2,purpose:'security'}}]}],
}]});
export const locationEditorMembers=(catalogs:ResponsePolicyCatalog[])=>catalogs.map(value=>({registryId:value.camera.registryId,
  geometryId:value.drawings[0].geometryId,geometryRevisionId:value.drawings[0].geometryRevisionId,
  geometryHash:value.drawings[0].geometryHash,calibrationVersion:value.drawings[0].calibrationVersion}));
export function locationEditorSnapshot():VerifiedPolicyLocationChoice{
  const catalogs=[locationEditorCatalog('a'),locationEditorCatalog('b')];
  const location:PolicyLocationV1={version:1,tenantId:'tenant',locationId:'owner-location',siteId:'site',name:'East Exit',enabled:true,
    members:locationEditorMembers(catalogs),revision:7,revisionId:'owner-location-revision-7',payloadHash:'a'.repeat(64),
    createdBy:'operator',createdAt:'2026-11-05T00:00:00Z'};
  return {location,catalogs};
}
export function locationEditorPolicy():ResponsePolicyV1{
  const {location}=locationEditorSnapshot();return {schemaVersion:'responsePolicyV1',tenantId:'tenant',policyId:'policy',revision:1,state:'draft',effectiveFrom:0,
    location:{kind:'named_location',id:location.locationId,siteId:location.siteId,revision:location.revisionId},
    selectors:['a','b'].map(id=>({id:`selector-${id}`,kind:'rule' as const,sourceId:`rule-${id}`,domainClass:'security' as const,registryIds:[id],ruleRevisions:[`rule-${id}-rev`],predicateIndex:0})),
    windowMs:10000,freshnessMs:10000,maxGapMs:1000,maxClockErrorMs:0,allowedLatenessMs:1000,maxSources:2,crossClassReasons:[],
    stages:[{id:'stage',severity:'high',requires:[],condition:{kind:'occurrence',selectorId:'selector-a'},routeRefs:[]}],
    clear:'manual',acknowledgement:'record_only',cooldownMs:0,inFlightRevision:'pinned_until_case_close',withdrawal:'suppress_actions_retain_case',staleEmergency:'history_only'};
}
