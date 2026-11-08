import 'reflect-metadata';
import {ForbiddenException,ConflictException,ServiceUnavailableException} from '@nestjs/common';
import {PolicyRouteSaveRequestSchema,PolicyRouteChoicesResponseSchema,POLICY_ROUTE_COMMANDS} from '@veyviz/contracts/dist/response-policy-route-v1';
import {PATTERN_METADATA} from '@nestjs/microservices/constants';
import {ResponsePolicyRouteOwner} from './response-policy-route.owner';
import {ResponsePolicyRouteOwnerController} from './response-policy-route.owner.controller';
import {policy} from './response-policy.test-fixtures';
import type {PolicyLocationV1} from '@veyviz/contracts/dist/policy-location-v1';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
describe('policy route owner envelope and contract',()=>{
  const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const selected=()=>{const value=policy();value.location={kind:'drawing',siteId:'site',id:'drawing',revision:'drawing-revision'};value.selectors[0].ruleRevisions=['rule-rev'];return value;};
  const configuration={recipientId:'recipient',enabled:true,consent:'opted_in' as const,registryIds:['camera-a'],typeKeys:['person_down'],severities:['medium' as const],purposes:['operational' as const],quietHours:{timezone:'UTC',blocked:[]}};
  const envelope=(configure=false)=>({internalToken:'fixture-token',tenantId:'tenant',actorId:'human',actorType:'user',permissionId:configure?'alerts.response_policies.configure':'alerts.response_policies.read',allowedCameraIds:['camera-a'],body:{policy:selected(),stageId:'medium'}});
  function setup(){
    const routes={configurationChoices:jest.fn(async()=>({routingRevision:2,recipients:[{recipientId:'recipient',principalId:'principal',label:'Security desk',channel:'email'}],routes:[]})),
      saveConfiguration:jest.fn(async()=>({routeRef:`i4-policy-route:${'a'.repeat(64)}`,revision:1}))};
    const topology={allows:jest.fn(async()=>true),allowsV2:jest.fn(async()=>true),namedLocationSnapshot:jest.fn(async()=>null as PolicyLocationV1|null),catalog:jest.fn(async()=>({drawings:[{geometryId:'drawing',geometryRevisionId:'drawing-revision',geometryHash:'owner-hash',calibrationVersion:4,rules:[{ruleId:'crowd-rule',ruleRevisionId:'rule-rev',alertTypeKey:'person_down',predicates:[{predicateIndex:0,predicate:{purpose:'operational'}}]}]}]}))};
    const owner=new ResponsePolicyRouteOwner(routes as never,topology as never);return {routes,topology,owner,controller:new ResponsePolicyRouteOwnerController(owner)};
  }
  beforeEach(()=>{process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;});
  afterAll(()=>{if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;});
  it('mounts exact commands and strips private binding data from choices',async()=>{
    expect(Reflect.getMetadata(PATTERN_METADATA,ResponsePolicyRouteOwnerController.prototype.choices)).toEqual([{cmd:POLICY_ROUTE_COMMANDS.choices}]);
    const {owner,routes,topology}=setup(),result=await owner.choices(envelope());
    expect(result.data.recipients).toEqual([{recipientId:'recipient',label:'Security desk',channel:'email'}]);
    expect(JSON.stringify(result)).not.toMatch(/principal|contact|@|https?:/);
    expect(routes.configurationChoices).toHaveBeenCalledWith('tenant','east-policy','medium',new Set(['camera-a']));
    expect(topology.allows).toHaveBeenCalledWith(expect.objectContaining({stages:[expect.objectContaining({routeRefs:[]})]}),new Set(['camera-a']),false,'human');
  });
  it.each([{actorType:'device'},{permissionId:'alerts.alerts.read'},{internalToken:'wrong'},{tenantId:'foreign'}])('denies a foreign or unverified envelope before route reads: %j',async change=>{
    const {owner,routes}=setup();await expect(owner.choices({...envelope(),...change})).rejects.toBeInstanceOf(ForbiddenException);expect(routes.configurationChoices).not.toHaveBeenCalled();
  });
  it('uses the exact configured policy stage and verifies publication classification',async()=>{
    const {owner,routes,topology}=setup(),request={...envelope(true),body:{policy:selected(),stageId:'medium',configuration,expectedRevision:0,expectedRoutingRevision:2}};
    await expect(owner.save(request)).resolves.toMatchObject({data:{revision:1},runtimeAvailable:false});
    expect(topology.allows).toHaveBeenCalledWith(expect.anything(),new Set(['camera-a']),true,'human');
    expect(routes.saveConfiguration).toHaveBeenCalledWith(request,request.body.policy,'medium',configuration,0,2);
    await expect(owner.save({...request,body:{...request.body,configuration:{...configuration,registryIds:['foreign-camera']}}})).rejects.toBeInstanceOf(ForbiddenException);
    expect(PolicyRouteSaveRequestSchema.safeParse({...request.body,configuration:{...configuration,principalId:'spoof'}}).success).toBe(false);
    expect(PolicyRouteChoicesResponseSchema.safeParse({data:{recipients:[{recipientId:'email-contact@example.invalid',label:'contact@example.invalid',channel:'email'}]},runtimeAvailable:false}).success).toBe(false);
  });
  it('configures a V2 custom source through the same routes and uses the selected Response type',async()=>{
    const f=setup(),{windowMs:unused,...base}=selected();void unused;
    const custom:ResponsePolicyV2={...base,schemaVersion:'responsePolicyV2',clear:'manual',notifications:{mode:'alert_type_defaults',responseTypeKey:'response-separate',occasions:['initial']},
      selectors:[{id:'custom',kind:'alert_type',sourceId:'custom-input',sourceRevision:'a'.repeat(64),domainClass:'operational',registryIds:['camera-a']}],
      stages:[{id:'medium',severity:'medium',requires:[],condition:{kind:'expression',version:2,root:{kind:'occurrence',selectorId:'custom'}},routeRefs:[]}]};
    const types={resolve:jest.fn(async()=>({hash:'defaults'})),choices:jest.fn(async()=>[])};
    const owner=new ResponsePolicyRouteOwner(f.routes as never,f.topology as never,types as never);
    const request={...envelope(),body:{policy:custom,stageId:'medium'}};
    const result=await owner.choices(request);expect(result.data.typeKeys).toEqual(['response-separate']);
    expect(types.resolve).toHaveBeenCalledWith('tenant',['camera-a'],'response-separate','medium');
    expect(f.topology.catalog).not.toHaveBeenCalled();expect(f.topology.allows).not.toHaveBeenCalled();
    const config={...configuration,typeKeys:['response-separate']};
    await owner.save({...envelope(true),body:{policy:custom,stageId:'medium',configuration:config,expectedRevision:0,expectedRoutingRevision:2}});
    expect(f.topology.allowsV2).toHaveBeenLastCalledWith(expect.objectContaining({schemaVersion:'responsePolicyV2'}),new Set(['camera-a']),true,'human',undefined,false);
    expect(f.routes.saveConfiguration).toHaveBeenCalledTimes(1);
    await expect(owner.choices({...request,tenantId:'other'})).rejects.toBeInstanceOf(ForbiddenException);
    expect(f.routes.configurationChoices).toHaveBeenCalledTimes(1);
  });
  it('offers only native-anchored deadline cameras through the mounted capability',async()=>{
    const {owner,topology}=setup(),request=envelope(true);
    topology.catalog.mockResolvedValue({...await topology.catalog(),camera:{registryId:'camera-a',siteId:'site',name:'Entrance'}} as never);
    (topology.allows as jest.Mock).mockImplementation(async(candidate:{selectors:Array<{kind:string;registryIds:string[]}>},allowed:ReadonlySet<string>,qualified:boolean)=>{const ledger=candidate.selectors.find(selector=>selector.kind==='ledger_overdue');return !ledger||Boolean(allowed.has('camera-a')&&ledger.registryIds[0]==='camera-a'&&!qualified);});
    const result=await owner.ledgerChoices(request);expect(result.data.items).toEqual([
      {sourceId:'ledger-deadline:acceptance',registryId:'camera-a',label:'Missed acceptance · Entrance',providerAvailable:false},
      {sourceId:'ledger-deadline:attendance',registryId:'camera-a',label:'Missed attendance · Entrance',providerAvailable:false}]);
    await expect(owner.ledgerChoices({...request,allowedCameraIds:[]})).rejects.toBeDefined();
    const anchored=selected();anchored.selectors.push({id:'miss',kind:'ledger_overdue',sourceId:'ledger-deadline:acceptance',domainClass:'operational',registryIds:['camera-a']});
    (topology.allows as jest.Mock).mockResolvedValue(true);
    expect((await owner.choices({...envelope(),body:{policy:anchored,stageId:'medium'}})).data.typeKeys).toEqual(['person_down']);
    anchored.selectors[1].registryIds=['foreign'];await expect(owner.choices({...envelope(),allowedCameraIds:['camera-a','foreign'],body:{policy:anchored,stageId:'medium'}})).rejects.toThrow('notification_policy_route_unavailable');
  });
  it('restricts default-recipient lookup to the current configured policy scope',async()=>{
    const {routes,topology}=setup(),defaults={email:['desk@example.invalid'],whatsapp:[],hash:'hash'},types={resolve:jest.fn(async()=>defaults)};
    const read=jest.fn(async()=>({routingRevision:2,recipients:[{recipientId:'recipient',label:'Security desk',channel:'email'}]}));
    Reflect.set(routes,'defaultRecipientLabels',read);const owner=new ResponsePolicyRouteOwner(routes as never,topology as never,types as never),request=envelope(true);
    request.body.policy.notifications={mode:'alert_type_defaults',responseTypeKey:'person_down',occasions:['initial']};
    const result=await owner.defaultRecipients(request);expect(result.data.recipients).toEqual([{recipientId:'recipient',label:'Security desk',channel:'email'}]);
    expect(JSON.stringify(result)).not.toContain('desk@example.invalid');
    await expect(owner.defaultRecipients({...request,permissionId:'alerts.response_policies.read'})).rejects.toBeInstanceOf(ForbiddenException);expect(read).toHaveBeenCalledTimes(1);
  });
  it('maps stale route versions and unavailable owners without turning either into success',async()=>{
    const {controller,routes}=setup(),request={...envelope(true),body:{policy:selected(),stageId:'medium',configuration,expectedRevision:0,expectedRoutingRevision:2}};
    routes.saveConfiguration.mockRejectedValueOnce(new Error('notification_policy_route_conflict'));
    await expect(controller.save(request)).rejects.toBeInstanceOf(ConflictException);
    routes.configurationChoices.mockRejectedValueOnce(new Error('notification_policy_route_unavailable'));
    await expect(controller.choices(envelope())).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
  it('maps named-location route choices through exact owner member geometry instead of location labels',async()=>{
    const {owner,topology,routes}=setup(),request=envelope(),selectedPolicy={...selected(),location:{kind:'named_location' as const,id:'location-id',siteId:'site',revision:'location-revision'}};
    const location={version:1,tenantId:'tenant',locationId:'location-id',siteId:'site',name:'Drawing name is not identity',enabled:true,revision:1,revisionId:'location-revision',payloadHash:'a'.repeat(64),createdBy:'human',createdAt:'2026-10-02T00:00:00.000Z',
      members:[{registryId:'camera-a',geometryId:'drawing',geometryRevisionId:'drawing-revision',geometryHash:'owner-hash',calibrationVersion:4}]} as PolicyLocationV1;
    topology.namedLocationSnapshot.mockResolvedValue(location);
    await expect(owner.choices({...request,body:{policy:selectedPolicy,stageId:'medium'}})).resolves.toMatchObject({data:{typeKeys:['person_down']}});
    expect(topology.namedLocationSnapshot).toHaveBeenCalledWith(selectedPolicy,'human',new Set(['camera-a']),false);
    routes.configurationChoices.mockClear();topology.namedLocationSnapshot.mockResolvedValue({...location,members:[{...location.members[0],geometryHash:'different-hash'}]});
    await expect(owner.choices({...request,body:{policy:selectedPolicy,stageId:'medium'}})).rejects.toThrow('notification_policy_route_unavailable');
    expect(routes.configurationChoices).not.toHaveBeenCalled();
  });
});
