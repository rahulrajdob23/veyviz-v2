import {describeNamedLocationPolicy,namedLocationDraftChoices} from './response-policy-location-policy-choices';
import {locationEditorSnapshot,locationEditorPolicy} from './__fixtures__/policy-location-editor.fixture';

it('offers each classified rule at its own exact member camera and reopens the owner location revision',()=>{
  const snapshot=locationEditorSnapshot(),policy=locationEditorPolicy(),choices=namedLocationDraftChoices(snapshot);
  expect(choices).toHaveLength(2);expect(choices[0].label).toContain('Occupancy: at least 2');expect(choices.map(choice=>choice.selector)).toEqual(policy.selectors.map(({id,...selector})=>selector));
  expect(choices.every(choice=>JSON.stringify(choice.location)===JSON.stringify(policy.location))).toBe(true);
  const detail=describeNamedLocationPolicy(snapshot,policy)!;
  expect(detail.choices.cameras.map(item=>item.id)).toEqual(['a','b']);expect(detail.choices.locations).toEqual([{id:'named-selected',label:'East Exit',location:policy.location}]);
  expect(detail.choices.sources.map(item=>item.binding)).toEqual(['a','b'].map(id=>({registryId:id,ruleRevisionId:`rule-${id}-rev`,predicateIndex:0,creatable:true})));
});
it.each(['member_hash','calibration','geometry_revision','foreign_site','missing_member','extra_catalog','duplicate_catalog','duplicate_rule','duplicate_predicate','disabled'] as const)(
  'withholds new and existing policy choices for %s',change=>{
    const value=locationEditorSnapshot(),drawing=value.catalogs[1].drawings[0];
    if(change==='member_hash')drawing.geometryHash='changed';if(change==='calibration')drawing.calibrationVersion++;
    if(change==='geometry_revision')drawing.geometryRevisionId='changed';if(change==='foreign_site')value.catalogs[1].camera.siteId='foreign';
    if(change==='missing_member')value.catalogs.pop();if(change==='extra_catalog')value.catalogs.push({...value.catalogs[1],camera:{...value.catalogs[1].camera,registryId:'extra'}});
    if(change==='duplicate_catalog')value.catalogs.push(value.catalogs[1]);if(change==='duplicate_rule')drawing.rules.push(drawing.rules[0]);
    if(change==='duplicate_predicate')drawing.rules[0].predicates.push(drawing.rules[0].predicates[0]);if(change==='disabled')value.location.enabled=false;
    expect(namedLocationDraftChoices(value)).toEqual([]);expect(describeNamedLocationPolicy(value,locationEditorPolicy())).toBeNull();
  });
it.each(['tenant','location','location_revision','site','camera','rule_revision','predicate','multi_camera_selector','floor','private_route'] as const)(
  'does not invent a named membership or alias for %s',change=>{
    const snapshot=locationEditorSnapshot(),policy=locationEditorPolicy();
    if(change==='tenant')policy.tenantId='foreign';if(change==='location')policy.location.id='foreign';
    if(change==='location_revision')policy.location.revision='stale';if(change==='site')policy.location.siteId='foreign';
    if(change==='camera')policy.selectors[1].registryIds=['hidden'];if(change==='rule_revision')policy.selectors[1].ruleRevisions=['stale'];
    if(change==='predicate')policy.selectors[1].predicateIndex=1;if(change==='multi_camera_selector')policy.selectors[0].registryIds=['a','b'];
    if(change==='floor')policy.location.kind='floor';if(change==='private_route')policy.stages[0].routeRefs=['https://private'];
    expect(describeNamedLocationPolicy(snapshot,policy)).toBeNull();
  });
it('retains an unclassified existing selector without offering it as a new classified source',()=>{
  const snapshot=locationEditorSnapshot(),policy=locationEditorPolicy();delete snapshot.catalogs[1].drawings[0].rules[0].predicates[0].predicate.purpose;
  expect(namedLocationDraftChoices(snapshot)).toHaveLength(1);
  expect(describeNamedLocationPolicy(snapshot,policy)?.choices.sources).toEqual(expect.arrayContaining([expect.objectContaining({id:'rule-b',binding:expect.objectContaining({registryId:'b',creatable:false})})]));
});

it('reopens a coverage source only when every member catalog confirms its exact owner location and scope',()=>{
  const snapshot=locationEditorSnapshot(),policy=locationEditorPolicy();
  const source={sourceId:'coverage',sourceRevision:'1',name:'Camera health',kind:'coverage_observation' as const,domainClass:'health' as const,siteId:'site',registryIds:['a','b'],location:policy.location,providerAvailable:true};
  snapshot.catalogs.forEach(catalog=>{catalog.externalSources=[source];});
  policy.selectors.push({id:'health',kind:'external_alert',sourceId:'coverage',domainClass:'health',registryIds:['a','b']});
  expect(describeNamedLocationPolicy(snapshot,policy)?.choices.sources).toEqual(expect.arrayContaining([expect.objectContaining({id:'coverage',externalRegistryIds:['a','b'],providerAvailable:true})]));
  snapshot.catalogs[1].externalSources=[];expect(describeNamedLocationPolicy(snapshot,policy)).toBeNull();
});

it('reopens a ledger deadline only for the same actual native camera anchor',()=>{
  const snapshot=locationEditorSnapshot(),policy=locationEditorPolicy();
  policy.selectors.push({id:'deadline',kind:'ledger_overdue',sourceId:'ledger-deadline:acceptance',domainClass:'operational',registryIds:['a']});
  expect(describeNamedLocationPolicy(snapshot,policy)?.choices.sources).toEqual(expect.arrayContaining([expect.objectContaining({id:'ledger-deadline:acceptance',ledgerRegistryIds:['a']})]));
  policy.selectors[2].registryIds=['foreign'];expect(describeNamedLocationPolicy(snapshot,policy)).toBeNull();
});

it('exposes only the exact owner-approved visitor source and preserves its real availability',()=>{
  const snapshot=locationEditorSnapshot(),policy=locationEditorPolicy();
  const source={sourceId:'visitor',sourceRevision:'1',name:'Late visitor',kind:'visit_state' as const,domainClass:'operational' as const,siteId:'site',registryIds:['a','b'],location:policy.location,providerAvailable:false};
  snapshot.catalogs.forEach(catalog=>{catalog.externalSources=[source];});
  policy.selectors.push({id:'visitor',kind:'external_alert',sourceId:'visitor',domainClass:'operational',registryIds:['a','b']});
  expect(describeNamedLocationPolicy(snapshot,policy)?.choices.sources).toEqual(expect.arrayContaining([expect.objectContaining({id:'visitor',externalRegistryIds:['a','b'],externalKind:'visit_state',providerAvailable:false})]));
  snapshot.catalogs[1].externalSources=[];expect(describeNamedLocationPolicy(snapshot,policy)).toBeNull();
});

it('reopens a health input scoped only to a non-anchor member camera',()=>{
  const snapshot=locationEditorSnapshot(),policy=locationEditorPolicy();
  const source={sourceId:'coverage-b',sourceRevision:'1',name:'Back camera health',kind:'coverage_observation' as const,domainClass:'health' as const,siteId:'site',registryIds:['b'],location:policy.location,providerAvailable:true};
  snapshot.catalogs[0].externalSources=[];snapshot.catalogs[1].externalSources=[source];
  policy.selectors.push({id:'health-b',kind:'external_alert',sourceId:'coverage-b',domainClass:'health',registryIds:['b']});
  expect(describeNamedLocationPolicy(snapshot,policy)?.choices.sources).toEqual(expect.arrayContaining([expect.objectContaining({id:'coverage-b',externalRegistryIds:['b']})]));
  snapshot.catalogs[1].externalSources=[];expect(describeNamedLocationPolicy(snapshot,policy)).toBeNull();
  snapshot.catalogs[1].externalSources=[source];snapshot.catalogs[0].externalSources=[{...source,name:'Conflicting owner read'}];expect(describeNamedLocationPolicy(snapshot,policy)).toBeNull();
});
