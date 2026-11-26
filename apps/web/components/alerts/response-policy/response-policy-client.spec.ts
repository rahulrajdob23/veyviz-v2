import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { listPolicies, listPolicyCameras, previewPolicyWithoutEvents, previewHypotheticalOccurrence, previewHypotheticalOccurrences, type HypotheticalOccurrence, readPolicy, readPolicyCatalog, savePolicy,readPolicyProducerTime,savePolicyProducerTime } from './response-policy-client';
import type { ResponsePolicyV1 } from '@veyviz/contracts/dist/response-policy-v1';

jest.mock('@/lib/authenticated-fetch', () => ({ authenticatedFetch: jest.fn() }));
const policy: ResponsePolicyV1 = { schemaVersion: 'responsePolicyV1', tenantId: 'tenant', policyId: 'policy/a', revision: 1, state: 'draft', effectiveFrom: 0,
  location: { kind: 'camera', id: 'camera', siteId: 'site', revision: '1' }, selectors: [{ id: 's', kind: 'rule', sourceId: 'rule', domainClass: 'operational', registryIds: ['camera'] }],
  windowMs: 1000, freshnessMs: 1000, maxGapMs: 500, maxClockErrorMs: 0, allowedLatenessMs: 1000, maxSources: 1, crossClassReasons: [],
  stages: [{ id: 'stage', severity: 'high', requires: [], condition: { kind: 'occurrence', selectorId: 's' }, routeRefs: [] }], clear: 'manual', acknowledgement: 'record_only', cooldownMs: 0,
  inFlightRevision: 'pinned_until_case_close', withdrawal: 'suppress_actions_retain_case', staleEmergency: 'history_only' };
const fetch = jest.mocked(authenticatedFetch);
const response = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response;

it('reads producer timing through the authenticated shared flow and rejects foreign or malformed readback',async()=>{
  const data={registryId:'camera/a',clientId:'client?b',revision:1,enabled:true,assumptions:{version:'veyviz.generic-event-time.v1',
    configId:'clock',configRevision:'r1',unit:'unix_epoch_milliseconds',precisionMs:1,clockErrorMs:0,maxFutureSkewMs:1000,maxAdmissionAgeMs:60000}};
  fetch.mockResolvedValueOnce(response({data,orderedRuntimeAvailable:false}));
  expect(await readPolicyProducerTime('scope','camera/a','client?b')).toEqual({data,orderedRuntimeAvailable:false});
  expect(fetch).toHaveBeenLastCalledWith('scope','/web-api/alerts/response-policies/producer-time/read',expect.objectContaining({
    method:'POST',body:JSON.stringify({registryId:'camera/a',clientId:'client?b'})}));
  for(const wrong of [{...data,registryId:'foreign'},{...data,clientId:'foreign'},{...data,assumptions:{...data.assumptions,precisionMs:0}}]){
    fetch.mockResolvedValueOnce(response({data:wrong,orderedRuntimeAvailable:false}));
    await expect(readPolicyProducerTime('scope','camera/a','client?b')).rejects.toThrow();
  }
  fetch.mockResolvedValueOnce(response({data:null,orderedRuntimeAvailable:'true'}));
  await expect(readPolicyProducerTime('scope','camera/a','client?b')).rejects.toThrow();
});

it('binds a producer time save to exact scope, new revision and limits and never retries an unknown result',async()=>{
  const assumptions={version:'veyviz.generic-event-time.v1' as const,configId:'clock',configRevision:'r1',unit:'unix_epoch_milliseconds' as const,
    precisionMs:1,clockErrorMs:0,maxFutureSkewMs:1000,maxAdmissionAgeMs:60000};
  const input={registryId:'camera',clientId:'client',expectedRevision:0,enabled:true,assumptions};
  const data={registryId:'camera',clientId:'client',revision:1,enabled:true,assumptions};
  fetch.mockResolvedValueOnce(response({data,orderedRuntimeAvailable:false}));
  expect((await savePolicyProducerTime('scope',input)).data).toEqual(data);
  expect(fetch).toHaveBeenLastCalledWith('scope','/web-api/alerts/response-policies/producer-time',expect.objectContaining({method:'PUT',body:JSON.stringify(input)}));
  for(const wrong of [null,{...data,clientId:'foreign'},{...data,revision:2},{...data,enabled:false},{...data,assumptions:{...assumptions,clockErrorMs:100}}]){
    fetch.mockResolvedValueOnce(response({data:wrong,orderedRuntimeAvailable:false}));
    await expect(savePolicyProducerTime('scope',input)).rejects.toThrow();
  }
  fetch.mockClear();
  await expect(savePolicyProducerTime('scope',{...input,tenantId:'forged'} as typeof input)).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockRejectedValueOnce(new Error('unknown provider outcome'));
  await expect(savePolicyProducerTime('scope',input)).rejects.toThrow('unknown provider outcome');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('uses the existing authenticated BFF and strictly checks the owner envelopes', async () => {
  fetch.mockResolvedValueOnce(response({ data: { policies: [policy], nextCursor: '' }, runtimeAvailable: false }))
    .mockResolvedValueOnce(response({ data: policy, runtimeAvailable: false }))
    .mockResolvedValueOnce(response({ data: { hash: 'hash', revision: 2 }, runtimeAvailable: false }));
  expect((await listPolicies('scope')).data.policies).toEqual([policy]);
  expect((await readPolicy('scope', policy.policyId)).data).toEqual(policy);
  await savePolicy('scope', { ...policy, revision: 2 }, 1, 'command');
  expect(fetch).toHaveBeenLastCalledWith('scope', '/web-api/alerts/response-policies', expect.objectContaining({ method: 'POST', body: JSON.stringify({ policy: { ...policy, revision: 2 }, expectedRevision: 1, commandId: 'command' }) }));
  fetch.mockResolvedValueOnce(response({ data: policy, runtimeAvailable: "true" }));
  await expect(readPolicy('scope', policy.policyId)).rejects.toThrow();
  fetch.mockResolvedValueOnce(response({}, 403));
  await expect(listPolicies('scope')).rejects.toMatchObject({ status: 403 });
});

it('requests a scoped camera catalog and rejects nonmatching runtime envelopes', async () => {
  const data = { camera: { registryId: 'camera', name: 'Entrance', siteId: 'site' }, drawings: [] };
  fetch.mockResolvedValueOnce(response({ data, runtimeAvailable: false }));
  expect((await readPolicyCatalog('scope', 'camera')).data).toEqual(data);
  expect(fetch).toHaveBeenLastCalledWith('scope', '/web-api/alerts/response-policies/catalog', expect.objectContaining({ method: 'POST', body: JSON.stringify({ registryId: 'camera' }) }));
  fetch.mockResolvedValueOnce(response({ data, runtimeAvailable: "true" }));
  await expect(readPolicyCatalog('scope', 'camera')).rejects.toThrow();
});

it('accepts catalog-derived custom types without treating missing producer capability as missing identity', async () => {
  const type={kind:'alert_type',sourceId:'customer-a',sourceRevision:'a'.repeat(64),name:'Customer A',domainClass:'operational',siteId:'site',
    registryIds:['camera'],enabled:true,providerAvailable:false,unavailableReason:'generic_event_receiver_unavailable'};
  const data={camera:{registryId:'camera',name:'Entrance',siteId:'site'},drawings:[],catalogAlertTypes:[type],catalogAlertTypesAvailable:true};
  fetch.mockResolvedValueOnce(response({data,runtimeAvailable:false}));
  expect((await readPolicyCatalog('scope','camera')).data).toEqual(data);
  for(const invalid of [{...type,sourceRevision:undefined},{...type,registryIds:['camera','camera']},{...type,registryIds:['foreign']},{...type,siteId:'foreign'},{...type,providerAvailable:true}]){
    fetch.mockResolvedValueOnce(response({data:{...data,catalogAlertTypes:[invalid]},runtimeAvailable:false}));
    await expect(readPolicyCatalog('scope','camera')).rejects.toThrow();
  }
  fetch.mockResolvedValueOnce(response({data:{...data,catalogAlertTypesAvailable:false},runtimeAvailable:false}));
  await expect(readPolicyCatalog('scope','camera')).rejects.toThrow();
  fetch.mockResolvedValueOnce(response({data,runtimeAvailable:false}));
  await expect(readPolicyCatalog('scope','other-camera')).rejects.toThrow();
});

it('requests one policy-scoped camera page at a time and validates its envelope', async () => {
  const data = { items: [{ registryId: 'camera', name: 'Entrance', siteId: 'site' }], nextCursor: 'next' };
  fetch.mockResolvedValueOnce(response({ data, runtimeAvailable: false })).mockResolvedValueOnce(response({ data: { items: [], nextCursor: null }, runtimeAvailable: false }));
  expect((await listPolicyCameras('scope', null)).data).toEqual(data);
  expect(fetch).toHaveBeenLastCalledWith('scope', '/web-api/alerts/response-policies/cameras', expect.objectContaining({ method: 'POST', body: JSON.stringify({ limit: 10 }) }));
  await listPolicyCameras('scope', 'next');
  expect(fetch).toHaveBeenLastCalledWith('scope', '/web-api/alerts/response-policies/cameras', expect.objectContaining({ body: JSON.stringify({ limit: 10, cursor: 'next' }) }));
  fetch.mockResolvedValueOnce(response({ data: { items: [data.items[0], data.items[0]], nextCursor: null }, runtimeAvailable: false }));
  await expect(listPolicyCameras('scope', null)).rejects.toThrow();
});

it('sends the chosen site on the first camera request and rejects an owner page from another site', async () => {
  const data = { items: [{ registryId: 'camera', name: 'Entrance', siteId: 'site' }], nextCursor: 'next' };
  fetch.mockResolvedValueOnce(response({ data, runtimeAvailable: false }));
  expect((await listPolicyCameras('scope', null, undefined, 'site')).data).toEqual(data);
  expect(fetch).toHaveBeenLastCalledWith('scope', '/web-api/alerts/response-policies/cameras', expect.objectContaining({ body: JSON.stringify({ limit: 10, siteId: 'site' }) }));
  fetch.mockResolvedValueOnce(response({ data, runtimeAvailable: false }));
  await expect(listPolicyCameras('scope', 'prior-site-cursor', undefined, 'different')).rejects.toThrow('Camera site binding mismatch');
  fetch.mockResolvedValueOnce(response({ data, runtimeAvailable: false }));
  await listPolicyCameras('scope', null, undefined, 'all');
  expect(fetch).toHaveBeenLastCalledWith('scope', '/web-api/alerts/response-policies/cameras', expect.objectContaining({ body: JSON.stringify({ limit: 10 }) }));
});

it('keeps all valid path-sensitive identifiers in strict JSON bodies', async () => {
  for (const policyId of ['.', '..', '/', '?', '#']) {
    const selected = { ...policy, policyId };
    fetch.mockResolvedValueOnce(response({ data: selected, runtimeAvailable: false }))
      .mockResolvedValueOnce(response({ data: { hash: 'hash', revision: 2 }, runtimeAvailable: false }));
    await readPolicy('scope', policyId, 1);
    expect(fetch).toHaveBeenLastCalledWith('scope', '/web-api/alerts/response-policies/read', expect.objectContaining({ method: 'POST', body: JSON.stringify({ policyId, revision: 1 }) }));
    await savePolicy('scope', { ...selected, revision: 2 }, 1, 'command');
    expect(fetch).toHaveBeenLastCalledWith('scope', '/web-api/alerts/response-policies', expect.objectContaining({ method: 'POST', body: JSON.stringify({ policy: { ...selected, revision: 2 }, expectedRevision: 1, commandId: 'command' }) }));
  }
});


it('sends an explicit empty-facts preview and requires the no-effect unavailable envelope', async () => {
  const data = { state: {}, reasons: [{ stageId: 'stage', state: 'unknown', code: 'source_unknown', factIds: [] }], decisions: [],
    externalEffects: 0, recipientCounts: { state: 'unavailable', reason: 'I4_readonly_resolver_not_installed' } };
  fetch.mockResolvedValueOnce(response({ data, runtimeAvailable: false }));
  expect((await previewPolicyWithoutEvents('scope', policy, 123)).data).toEqual(data);
  expect(fetch).toHaveBeenLastCalledWith('scope', '/web-api/alerts/response-policies/preview', expect.objectContaining({ method: 'POST', body: JSON.stringify({ policy, facts: [], now: 123 }) }));
  fetch.mockResolvedValueOnce(response({ data: { ...data, externalEffects: 1 }, runtimeAvailable: false }));
  await expect(previewPolicyWithoutEvents('scope', policy, 123)).rejects.toThrow();
});


it('requires an owner-projected positive calibration version for each drawing', async () => {
  const drawing = { geometryId: 'drawing', geometryRevisionId: 'revision',geometryHash:'owner-geometry-hash', calibrationVersion: 4, name: 'Entrance', rules: [] };
  const envelope = (item: unknown) => ({ data: { camera: { registryId: 'camera', name: 'Entrance', siteId: 'site' }, drawings: [item] }, runtimeAvailable: false });
  fetch.mockResolvedValueOnce(response(envelope(drawing)));
  expect((await readPolicyCatalog('scope', 'camera')).data.drawings[0].calibrationVersion).toBe(4);
  for (const version of [undefined, 0, -1, 1.5]) {
    fetch.mockResolvedValueOnce(response(envelope({ ...drawing, calibrationVersion: version })));
    await expect(readPolicyCatalog('scope', 'camera')).rejects.toThrow();
  }
  for(const geometryHash of [undefined,'','   ']){
    fetch.mockResolvedValueOnce(response(envelope({...drawing,geometryHash})));
    await expect(readPolicyCatalog('scope','camera')).rejects.toThrow();
  }
});


it('sends exactly one synthetic occurrence to the existing preview and rejects effectful or active responses', async () => {
  const fact: HypotheticalOccurrence = { id: 'synthetic', sourceId: 'rule', kind: 'rule', tenantId: 'tenant', registryId: 'camera', incidentId: 'synthetic', episodeId: 'synthetic', ruleRevisionId: 'rev', domainClass: 'operational', location: policy.location, qualifiedAtOpen: true, occurredAt: 123, firstSeenAt: 123, status: 'active', originalSeverity: 'high', roots: ['synthetic'], openingSourceId: 'synthetic', sourceRevision: 'rev', clockErrorMs: 0, clockVerified: true, simulation: true, predicateIndex: 0, predicateTrue: true };
  const data = { state: {}, reasons: [{ stageId: 'stage', state: 'unknown', code: 'coverage_unavailable', factIds: [] }], decisions: [], externalEffects: 0, recipientCounts: { state: 'unavailable', reason: 'I4_readonly_resolver_not_installed' } };
  fetch.mockResolvedValueOnce(response({ data, runtimeAvailable: false }));
  await previewHypotheticalOccurrence('scope', policy, fact, 123);
  expect(fetch).toHaveBeenLastCalledWith('scope', '/web-api/alerts/response-policies/preview', expect.objectContaining({ method: 'POST', body: JSON.stringify({ policy, facts: [fact], now: 123 }) }));
  fetch.mockResolvedValueOnce(response({ data: { ...data, externalEffects: 1 }, runtimeAvailable: false }));
  await expect(previewHypotheticalOccurrence('scope', policy, fact, 123)).rejects.toThrow();
  fetch.mockResolvedValueOnce(response({ data, runtimeAvailable: "true" }));
  await expect(previewHypotheticalOccurrence('scope', policy, fact, 123)).rejects.toThrow();
});


it('sends the exact ordered synthetic facts to the existing owner evaluator', async () => {
  const fact: HypotheticalOccurrence = { id: 'a', sourceId: 'rule', kind: 'rule', tenantId: 'tenant', registryId: 'camera', incidentId: 'a', episodeId: 'a', ruleRevisionId: 'rev', domainClass: 'operational', location: policy.location, qualifiedAtOpen: true, occurredAt: 100, firstSeenAt: 100, status: 'active', originalSeverity: 'high', roots: ['a'], openingSourceId: 'a', sourceRevision: 'rev', clockErrorMs: 0, clockVerified: true, simulation: true, predicateIndex: 0, predicateTrue: true };
  const second = { ...fact, id: 'b', incidentId: 'b', episodeId: 'b', roots: ['b'], openingSourceId: 'b', occurredAt: 200, firstSeenAt: 200 };
  const data = { state: {}, reasons: [], decisions: [], externalEffects: 0, recipientCounts: { state: 'unavailable', reason: 'I4_readonly_resolver_not_installed' } };
  fetch.mockResolvedValueOnce(response({ data, runtimeAvailable: false })); await previewHypotheticalOccurrences('scope', policy, [fact, second], 300);
  expect(fetch).toHaveBeenLastCalledWith('scope', '/web-api/alerts/response-policies/preview', expect.objectContaining({ method: 'POST', body: JSON.stringify({ policy, facts: [fact, second], now: 300 }) }));
});


it('passes an opaque policy cursor through the authenticated list request', async () => {
  fetch.mockResolvedValueOnce(response({data:{policies:[],nextCursor:''},runtimeAvailable:false}));
  await listPolicies('scope',undefined,'next /?#');
  expect(fetch).toHaveBeenLastCalledWith('scope','/web-api/alerts/response-policies?cursor=next+%2F%3F%23',expect.anything());
});

it('accepts strict owner catalog and hypothetical preview additions while rejecting malformed fields', async () => {
 const source={sourceId:'source',sourceRevision:'1',name:'Coverage',kind:'coverage_observation',domainClass:'health',siteId:'site',registryIds:['camera'],location:{kind:'camera',id:'camera',siteId:'site',revision:'1'},providerAvailable:false};
 const catalog={camera:{registryId:'camera',name:'Entrance',siteId:'site'},drawings:[],externalSources:[source]};
 fetch.mockResolvedValueOnce(response({data:catalog,runtimeAvailable:false}));expect((await readPolicyCatalog('scope','camera')).data).toEqual(catalog);
 for(const invalid of [{...source,providerAvailable:'yes'},{...source,registryIds:[]},{...source,private:'extra'}]){fetch.mockResolvedValueOnce(response({data:{...catalog,externalSources:[invalid]},runtimeAvailable:false}));await expect(readPolicyCatalog('scope','camera')).rejects.toThrow();}
 const decision={stageId:'stage',factIds:['fact'],reason:'matched',kind:'stage',hypothetical:true,explanation:'Hypothetical explanation'};
 const data={state:{},reasons:[],decisions:[decision],hypothetical:true,externalEffects:0,recipientCounts:{state:'unavailable',reason:'I4_readonly_resolver_not_installed'}};
 fetch.mockResolvedValueOnce(response({data,runtimeAvailable:false}));expect((await previewPolicyWithoutEvents('scope',policy,123)).data).toEqual(data);
 for(const bad of [{...data,hypothetical:false},{...data,decisions:[{...decision,explanation:''}]},{...data,decisions:[{...decision,hypothetical:false}]},{...data,externalEffects:1}]){fetch.mockResolvedValueOnce(response({data:bad,runtimeAvailable:false}));await expect(previewPolicyWithoutEvents('scope',policy,123)).rejects.toThrow();}
});

it('accepts the owner runtime capability without granting access or allowing effects', async () => {
 const catalog={camera:{registryId:'camera',name:'Entrance',siteId:'site'},drawings:[],externalSources:[]};
 const preview={state:{},reasons:[],decisions:[],hypothetical:true,externalEffects:0,recipientCounts:{state:'unavailable',reason:'I4_readonly_resolver_not_installed'}};
 fetch.mockResolvedValueOnce(response({data:{policies:[policy],nextCursor:''},runtimeAvailable:true}))
  .mockResolvedValueOnce(response({data:policy,runtimeAvailable:true}))
  .mockResolvedValueOnce(response({data:catalog,runtimeAvailable:true}))
  .mockResolvedValueOnce(response({data:{items:[],nextCursor:null},runtimeAvailable:true}))
  .mockResolvedValueOnce(response({data:{hash:'hash',revision:2},runtimeAvailable:true}))
  .mockResolvedValueOnce(response({data:preview,runtimeAvailable:true}));
 expect((await listPolicies('scope')).runtimeAvailable).toBe(true);expect((await readPolicy('scope',policy.policyId)).runtimeAvailable).toBe(true);
 expect((await readPolicyCatalog('scope','camera')).runtimeAvailable).toBe(true);expect((await listPolicyCameras('scope',null)).runtimeAvailable).toBe(true);
 expect((await savePolicy('scope',policy,1,'command')).runtimeAvailable).toBe(true);expect((await previewPolicyWithoutEvents('scope',policy,123)).runtimeAvailable).toBe(true);
 fetch.mockResolvedValueOnce(response({data:policy,runtimeAvailable:true},403));await expect(readPolicy('scope',policy.policyId)).rejects.toMatchObject({status:403});
 fetch.mockResolvedValueOnce(response({data:{...preview,externalEffects:1},runtimeAvailable:true}));await expect(previewPolicyWithoutEvents('scope',policy,123)).rejects.toThrow();
 fetch.mockResolvedValueOnce(response({data:policy,runtimeAvailable:'true'}));await expect(readPolicy('scope',policy.policyId)).rejects.toThrow();
});


it('accepts only explicitly advertised version capabilities and preserves V2 payloads', async () => {
  const v2 = { ...policy, schemaVersion: 'responsePolicyV2', selectors: [{ id: 's', kind: 'alert_type', sourceId: 'custom', sourceRevision: 'a'.repeat(64), domainClass: 'operational', registryIds: ['camera'] }],
    stages: [{ id: 'stage', severity: 'high', requires: [], condition: { kind: 'expression', version: 2, root: { kind: 'occurrence', selectorId: 's' } }, routeRefs: [] }] };
  const { windowMs: _windowMs, ...v2Policy } = v2;
  const caps = ['responsePolicyV1', 'responsePolicyV2'];
  fetch.mockResolvedValueOnce(response({ data: { policies: [v2Policy], nextCursor: '' }, runtimeAvailable: false, supportedPolicySchemas: caps }))
    .mockResolvedValueOnce(response({ data: v2Policy, runtimeAvailable: false, supportedPolicySchemas: caps }));
  expect((await listPolicies('scope')).data.policies).toEqual([v2Policy]);
  expect((await readPolicy('scope', policy.policyId)).supportedPolicySchemas).toEqual(caps);
  fetch.mockResolvedValueOnce(response({ data: policy, runtimeAvailable: false }));
  expect((await readPolicy('scope', policy.policyId)).supportedPolicySchemas).toBeUndefined();
  for (const invalid of [[], ['responsePolicyV2', 'responsePolicyV2'], ['responsePolicyV3']]) {
    fetch.mockResolvedValueOnce(response({ data: policy, runtimeAvailable: false, supportedPolicySchemas: invalid }));
    await expect(readPolicy('scope', policy.policyId)).rejects.toThrow();
  }
});
