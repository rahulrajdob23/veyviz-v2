import {authenticatedFetch} from '@/lib/authenticated-fetch';
import {readPolicyLocation,currentPolicyLocation,savePolicyLocation} from './response-policy-locations-client';
import type {PolicyLocationV1} from '@veyviz/contracts/dist/policy-location-v1';
jest.mock('@/lib/authenticated-fetch',()=>({authenticatedFetch:jest.fn()}));
const fetch=jest.mocked(authenticatedFetch),response=(body:unknown,status=200)=>({ok:status<400,status,json:async()=>body}) as Response;
const location:PolicyLocationV1={version:1,tenantId:'tenant',locationId:'owner-id',siteId:'site',name:'Exit',enabled:true,members:[{registryId:'camera',geometryId:'drawing',
  geometryRevisionId:'revision',geometryHash:'actual-owner-hash',calibrationVersion:4}],revision:1,revisionId:'owner-revision',payloadHash:'a'.repeat(64),createdBy:'operator',createdAt:'2026-11-05T00:00:00Z'};
beforeEach(()=>fetch.mockReset());
it('uses exact authenticated POST bodies and direct owner result schemas',async()=>{
  const {version:_version,tenantId:_tenant,revision:_revision,revisionId:_revisionId,payloadHash:_hash,createdBy:_actor,createdAt:_at,...definition}=location;
  const body={definition,expectedRevision:0,commandId:'stable-command'},abort=new AbortController();
  fetch.mockResolvedValueOnce(response({data:location})).mockResolvedValueOnce(response({data:location})).mockResolvedValueOnce(response({data:{location,quality:'current_at_owner_snapshot'}}));
  expect((await savePolicyLocation('scope',body,abort.signal)).data).toEqual(location);
  expect(fetch).toHaveBeenLastCalledWith('scope','/web-api/alerts/response-policy-locations/save',expect.objectContaining({method:'POST',cache:'no-store',signal:abort.signal,body:JSON.stringify(body)}));
  await readPolicyLocation('scope',{locationId:'owner-id'});expect(fetch).toHaveBeenLastCalledWith('scope','/web-api/alerts/response-policy-locations/read',expect.objectContaining({body:JSON.stringify({locationId:'owner-id'})}));
  expect((await currentPolicyLocation('scope',{locationId:'owner-id',revisionId:'owner-revision'})).data.location).toEqual(location);
  expect(fetch).toHaveBeenLastCalledWith('scope','/web-api/alerts/response-policy-locations/current',expect.objectContaining({body:JSON.stringify({locationId:'owner-id',revisionId:'owner-revision'})}));
});
it('rejects browser actor/tenant/scope envelopes and duplicate member identities before transport',()=>{
  expect(()=>readPolicyLocation('scope',{locationId:'owner-id',tenantId:'foreign'} as never)).toThrow();
  expect(()=>currentPolicyLocation('scope',{locationId:'owner-id',revisionId:'revision',allowedCameraIds:['other']} as never)).toThrow();
  const definition={locationId:'owner-id',siteId:'site',name:'Exit',enabled:true,members:[location.members[0],location.members[0]]};
  expect(()=>savePolicyLocation('scope',{definition,expectedRevision:0,commandId:'command'})).toThrow();expect(fetch).not.toHaveBeenCalled();
});
it('rejects invented runtime envelopes and missing exact geometry hashes, preserving owner errors',async()=>{
  fetch.mockResolvedValueOnce(response({data:location,runtimeAvailable:false}));await expect(readPolicyLocation('scope',{locationId:'owner-id'})).rejects.toThrow();
  fetch.mockResolvedValueOnce(response({data:{...location,members:[{...location.members[0],geometryHash:''}]}}));await expect(readPolicyLocation('scope',{locationId:'owner-id'})).rejects.toThrow();
  fetch.mockResolvedValueOnce(response({},403));await expect(readPolicyLocation('scope',{locationId:'owner-id'})).rejects.toMatchObject({status:403});
});
it('keeps opaque identifiers in JSON rather than interpolating paths',async()=>{
  for(const locationId of ['../private','a/b','a?b#c']){
    fetch.mockResolvedValueOnce(response({data:{...location,locationId}}));await readPolicyLocation('scope',{locationId});
    expect(fetch).toHaveBeenLastCalledWith('scope','/web-api/alerts/response-policy-locations/read',expect.objectContaining({body:JSON.stringify({locationId})}));
  }
});
