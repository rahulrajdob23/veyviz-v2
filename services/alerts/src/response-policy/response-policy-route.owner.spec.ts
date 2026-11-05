import 'reflect-metadata';
import {ForbiddenException,ConflictException,ServiceUnavailableException} from '@nestjs/common';
import {PolicyRouteSaveRequestSchema,PolicyRouteChoicesResponseSchema,POLICY_ROUTE_COMMANDS} from '@veyviz/contracts/dist/response-policy-route-v1';
import {PATTERN_METADATA} from '@nestjs/microservices/constants';
import {ResponsePolicyRouteOwner} from './response-policy-route.owner';
import {ResponsePolicyRouteOwnerController} from './response-policy-route.owner.controller';
import {policy} from './response-policy.test-fixtures';
describe('policy route owner envelope and contract',()=>{
  const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const selected=()=>{const value=policy();value.location={kind:'drawing',siteId:'site',id:'drawing',revision:'drawing-revision'};value.selectors[0].ruleRevisions=['rule-rev'];return value;};
  const configuration={recipientId:'recipient',enabled:true,consent:'opted_in' as const,registryIds:['camera-a'],typeKeys:['person_down'],severities:['medium' as const],purposes:['operational' as const],quietHours:{timezone:'UTC',blocked:[]}};
  const envelope=(configure=false)=>({internalToken:'fixture-token',tenantId:'tenant',actorId:'human',actorType:'user',permissionId:configure?'alerts.response_policies.configure':'alerts.response_policies.read',allowedCameraIds:['camera-a'],body:{policy:selected(),stageId:'medium'}});
  function setup(){
    const routes={configurationChoices:jest.fn(async()=>({routingRevision:2,recipients:[{recipientId:'recipient',principalId:'principal',label:'Security desk',channel:'email'}],routes:[]})),
      saveConfiguration:jest.fn(async()=>({routeRef:`i4-policy-route:${'a'.repeat(64)}`,revision:1}))};
    const topology={allows:jest.fn(async()=>true),catalog:jest.fn(async()=>({drawings:[{geometryId:'drawing',geometryRevisionId:'drawing-revision',rules:[{ruleId:'crowd-rule',ruleRevisionId:'rule-rev',alertTypeKey:'person_down',predicates:[{predicateIndex:0,predicate:{purpose:'operational'}}]}]}]}))};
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
    expect(topology.allows).toHaveBeenCalledWith(expect.objectContaining({stages:[expect.objectContaining({routeRefs:[]})]}),new Set(['camera-a']),false);
  });
  it.each([{actorType:'device'},{permissionId:'alerts.alerts.read'},{internalToken:'wrong'},{tenantId:'foreign'}])('denies a foreign or unverified envelope before route reads: %j',async change=>{
    const {owner,routes}=setup();await expect(owner.choices({...envelope(),...change})).rejects.toBeInstanceOf(ForbiddenException);expect(routes.configurationChoices).not.toHaveBeenCalled();
  });
  it('uses the exact configured policy stage and verifies publication classification',async()=>{
    const {owner,routes,topology}=setup(),request={...envelope(true),body:{policy:selected(),stageId:'medium',configuration,expectedRevision:0,expectedRoutingRevision:2}};
    await expect(owner.save(request)).resolves.toMatchObject({data:{revision:1},runtimeAvailable:false});
    expect(topology.allows).toHaveBeenCalledWith(expect.anything(),new Set(['camera-a']),true);
    expect(routes.saveConfiguration).toHaveBeenCalledWith(request,request.body.policy,'medium',configuration,0,2);
    await expect(owner.save({...request,body:{...request.body,configuration:{...configuration,registryIds:['foreign-camera']}}})).rejects.toBeInstanceOf(ForbiddenException);
    expect(PolicyRouteSaveRequestSchema.safeParse({...request.body,configuration:{...configuration,principalId:'spoof'}}).success).toBe(false);
    expect(PolicyRouteChoicesResponseSchema.safeParse({data:{recipients:[{recipientId:'email-contact@example.invalid',label:'contact@example.invalid',channel:'email'}]},runtimeAvailable:false}).success).toBe(false);
  });
  it('maps stale route versions and unavailable owners without turning either into success',async()=>{
    const {controller,routes}=setup(),request={...envelope(true),body:{policy:selected(),stageId:'medium',configuration,expectedRevision:0,expectedRoutingRevision:2}};
    routes.saveConfiguration.mockRejectedValueOnce(new Error('notification_policy_route_conflict'));
    await expect(controller.save(request)).rejects.toBeInstanceOf(ConflictException);
    routes.configurationChoices.mockRejectedValueOnce(new Error('notification_policy_route_unavailable'));
    await expect(controller.choices(envelope())).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
