import {policy} from '../response-policy/response-policy.test-fixtures';
import {policyHash} from '../response-policy/response-policy.contract';
import {healthPolicyLocationInSession} from './health-policy-location';
describe('health published historical location',()=>{
 it('requires the exact retained named revision and matching camera member',async()=>{
  const body={version:1,tenantId:'tenant',locationId:'east-exit',siteId:'site',name:'Exit',enabled:true,revision:1,createdBy:'admin',createdAt:'2026-11-02T10:00:00.000Z',
   members:[{registryId:'camera-b',geometryId:'g',geometryRevisionId:'gr',geometryHash:'hash',calibrationVersion:1}]};
  const digest=policyHash(body),location={...body,payloadHash:digest,revisionId:`policy-location-revision:${digest}`},selected=policy();
  selected.location={kind:'named_location',id:location.locationId,siteId:location.siteId,revision:location.revisionId};
  const row={tenantId:selected.tenantId,policyId:selected.policyId,policyRevision:selected.revision,policyHash:policyHash(selected),location};
  const tx={session:{inTransaction:()=>true},get:async()=>row};
  expect(await healthPolicyLocationInSession(tx as never,selected,'camera-b','site')).toBe(true);
  expect(await healthPolicyLocationInSession(tx as never,selected,'camera-other','site')).toBe(false);
  expect(await healthPolicyLocationInSession(tx as never,selected,'camera-b','other')).toBe(false);
  expect(await healthPolicyLocationInSession({...tx,get:async()=>({...row,policyHash:'bad'})} as never,selected,'camera-b','site')).toBe(false);
 });
});
