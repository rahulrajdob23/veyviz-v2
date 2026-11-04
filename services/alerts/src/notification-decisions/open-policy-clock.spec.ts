import {createHash} from 'node:crypto';
import type {ConfiguredActionReceipt} from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {fixture as policyFixture,milestone,policy,T0} from '../response-policy/response-policy.test-fixtures';
import {policyHash} from '../response-policy/response-policy.contract';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {openPolicyFacts,prepareOpenClock} from './open-policy-clock';

const canonical=(v:unknown):string=>Array.isArray(v)?`[${v.map(canonical).join(',')}]`:v&&typeof v==='object'?
  `{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canonical((v as Record<string,unknown>)[k])}`).join(',')}}`:JSON.stringify(v)??'null';
const hash=(v:unknown)=>createHash('sha256').update(canonical(v)).digest('hex');
function fixture(){
  const h=`sha256:${'a'.repeat(64)}`,at=new Date(T0).toISOString();
  const scope={tenantId:'tenant',siteId:'site',registryId:'camera-a',cameraId:'local',calibrationVersion:1};
  const geometry={...scope,geometryId:'geometry',geometryRevisionId:'geometry-rev',geometryHash:h,geometryType:'polygon',points:[{x:0,y:0},{x:1,y:0},{x:1,y:1}],createdBy:'fixture',createdAt:at};
  const binding={...scope,geometryId:'geometry',measurementBindingId:'binding',measurementKind:'occupancy',intent:'queue_zone',objectClass:'person',requiredCapabilities:[],currentAnalyticsEnabled:true,historyAnalyticsEnabled:false,siteOccupancyContribution:false,freshnessThresholdSeconds:60,enabled:true,bindingRevisionId:'binding-rev',bindingHash:h,createdBy:'fixture',createdAt:at,updatedBy:'fixture',updatedAt:at};
  const {siteId:_site,...ruleScope}=scope;
  const rule={...ruleScope,ruleId:'crowd-rule',ruleRevisionId:'rule-rev',ruleHash:h,name:'Crowd',geometryId:'geometry',measurementBindingIds:['binding'],condition:{operator:'any',predicates:[{predicate:'occupancy_count',purpose:'operational',comparison:'gte',value:10}]},schedule:{mode:'always_active',timezone:'UTC',windows:[]},alertTypeKey:'crowd',episodePolicy:{clearDurationSeconds:0,cooldownSeconds:0,evidenceLossGraceSeconds:0},enabled:true,active:true,reviewStatus:'approved',updatedBy:'fixture',updatedAt:at};
  const projection={...scope,projectionSeq:1,projectedAt:at,geometries:[geometry],bindings:[binding],rules:[rule],geometryRevisionIdByMeasurementBindingId:{binding:'geometry-rev'},geometryRevisionIdByRuleId:{'crowd-rule':'geometry-rev'}};
  const m=milestone();m.checkpoint.ruleHash=h;m.checkpoint.geometry.hash=h;m.checkpoint.sources[0].bindingHash=h;
  const receipt={tenantId:'tenant',registryId:'camera-a',sourceInstanceId:'source',projectionSeq:1,projectionHash:hash(projection),calibrationVersion:1,assignment:{assignmentId:'assignment',publisherId:'publisher',expiresAt:new Date(T0+60000).toISOString()},configuredAuthority:{authorityRef:'issued-authority',expiresAt:new Date(T0+60000).toISOString()},bindings:[{measurementBindingId:'binding',admitted:true,workGeneration:1,authorityEventId:'authority-event'}]} as unknown as ConfiguredActionReceipt;
  const clock={version:1,eventId:'event-1',tenantId:'tenant',publisherId:'publisher',registryId:'camera-a',nonceHash:'a'.repeat(64),framePayloadHash:'a'.repeat(64),workIdentityHash:'b'.repeat(64),projectionSeq:1,projectionHash:receipt.projectionHash,calibrationVersion:1,capturedAt:T0,lowerAt:T0-1,upperAt:T0+1,errorMs:1,receiptHash:'c'.repeat(64)};
  const opening={tenantId:'tenant',registryId:'camera-a',cameraId:'local',siteId:'site',ruleId:'crowd-rule',episodeId:'episode',ruleRevisionId:'rule-rev',ruleHash:h,calibrationVersion:1,geometryId:'geometry',geometryRevisionId:'geometry-rev',geometryHash:h,alertTypeKey:'crowd',openedAt:at,sourceEventId:'event-1',measurementBindingIds:['binding'],measuredEvidence:{}};
  const selected={...policy(),location:{kind:'drawing' as const,id:'geometry',siteId:'site',revision:'geometry-rev'}};
  return {projection,m,receipt,clock,opening,selected};
}

describe('OPEN policy owner clock projection',()=>{
  it('derives purpose and timing from the owner projection, exact clock and retained opening',()=>{
    const f=fixture(),proof=prepareOpenClock(f.receipt,f.m,f.projection,[f.clock],T0);
    expect(proof).not.toBeNull();
    const cuts=openPolicyFacts(proof!,f.m,f.selected,f.opening,ruleEpisodeHash(f.opening),'incident','high',1);
    expect(cuts?.[0].fact).toMatchObject({domainClass:'operational',clockVerified:true,clockErrorMs:1,openingSourceId:'event-1',incidentId:'incident'});
  });
  it('holds for foreign or missing clock receipts and changed projection',()=>{
    const f=fixture();
    expect(prepareOpenClock(f.receipt,f.m,f.projection,[],T0)).toBeNull();
    expect(prepareOpenClock(f.receipt,f.m,f.projection,[{...f.clock,tenantId:'other'}],T0)).toBeNull();
    expect(prepareOpenClock(f.receipt,f.m,f.projection,[{...f.clock,framePayloadHash:'d'.repeat(64)}],T0)).toBeNull();
    expect(prepareOpenClock(f.receipt,f.m,{...f.projection,projectionSeq:2},[f.clock],T0)).toBeNull();
    expect(prepareOpenClock({...f.receipt,assignment:{...f.receipt.assignment,expiresAt:new Date(T0).toISOString()}},f.m,f.projection,[f.clock],T0)).toBeNull();
  });
  it('holds an altered opening or a selector whose class is not owner classified',()=>{
    const f=fixture(),proof=prepareOpenClock(f.receipt,f.m,f.projection,[f.clock],T0)!;
    expect(openPolicyFacts(proof,f.m,f.selected,{...f.opening,sourceEventId:'other'},ruleEpisodeHash(f.opening),'incident','high',1)).toBeNull();
    expect(openPolicyFacts(proof,f.m,{...f.selected,selectors:[{...f.selected.selectors[0],domainClass:'security'}]},f.opening,ruleEpisodeHash(f.opening),'incident','high',1)).toBeNull();
  });
  it('holds unsupported evidence milestones rather than treating them as a new opening',()=>{
    const f=fixture();f.m.kind='evidence';
    expect(prepareOpenClock(f.receipt,f.m,f.projection,[f.clock],T0)).toBeNull();
  });
  it('passes the owner-derived OPEN fact to the existing occurrence evaluator without inventing coverage',async()=>{
    const f=fixture(),owner=policyFixture();
    const {payloadHash:_oldCheckpoint,...checkpoint}=f.m.checkpoint;
    f.m.checkpoint.payloadHash=policyHash(checkpoint);
    const {payloadHash:_oldMilestone,...fields}=f.m;f.m.payloadHash=policyHash(fields);
    const selected={...f.selected,stages:[{...f.selected.stages[0],condition:{kind:'occurrence' as const,selectorId:'crowd'}}]};
    const proof=prepareOpenClock(f.receipt,f.m,f.projection,[f.clock],T0)!;
    const cuts=openPolicyFacts(proof,f.m,selected,f.opening,ruleEpisodeHash(f.opening),'incident','high',1);
    expect(cuts).not.toBeNull();
    jest.mocked(owner.authority.verifyMilestone).mockResolvedValue(cuts);
    await owner.service.savePolicy(selected,0,'fixture-actor','fixture-command');
    await expect(owner.service.acceptMilestone(selected.policyId,f.m,T0)).resolves.toMatchObject({data:{status:'accepted'}});
    expect(owner.store.values('actionable')).toHaveLength(1);
    expect(owner.coverageOwner).toBeUndefined();
  });
  it.each([['any','unknown'],['all','unknown'],['any','unclassified'],['all','unclassified']] as const)(
    'preserves a %s expression with an %s sibling',async (operator,missing)=>{
    const f=fixture(),owner=policyFixture();
    f.projection.rules[0].condition.predicates.push({predicate:'occupancy_count',purpose:'operational',comparison:'gte',value:20});
    if(missing==='unclassified')Reflect.deleteProperty(f.projection.rules[0].condition.predicates[1],'purpose');
    f.receipt.projectionHash=hash(f.projection);f.clock.projectionHash=f.receipt.projectionHash;
    f.m.checkpoint.predicates.push(missing==='unknown'?{...f.m.checkpoint.predicates[0],index:1,result:'unknown',
      evidence:{state:'unavailable',reason:'missing'},run:{generation:1,state:'unknown',basis:'sampled_points'}}:
      {...f.m.checkpoint.predicates[0],index:1});
    const {payloadHash:_oldCheckpoint,...checkpoint}=f.m.checkpoint;f.m.checkpoint.payloadHash=policyHash(checkpoint);
    const {payloadHash:_oldMilestone,...fields}=f.m;f.m.payloadHash=policyHash(fields);
    const selected={...f.selected,selectors:[f.selected.selectors[0],{...f.selected.selectors[0],id:'other',predicateIndex:1}],
      stages:[{...f.selected.stages[0],condition:{kind:'expression' as const,version:1 as const,root:{kind:operator,children:[
        {kind:'occurrence' as const,selectorId:'crowd'},{kind:'occurrence' as const,selectorId:'other'}]}}}]};
    const proof=prepareOpenClock(f.receipt,f.m,f.projection,[f.clock],T0)!;
    const cuts=openPolicyFacts(proof,f.m,selected,f.opening,ruleEpisodeHash(f.opening),'incident','high',1);
    expect(cuts).toHaveLength(1);
    jest.mocked(owner.authority.verifyMilestone).mockResolvedValue(cuts);
    await owner.service.savePolicy(selected,0,'fixture-actor',`fixture-${operator}`);
    await expect(owner.service.acceptMilestone(selected.policyId,f.m,T0)).resolves.toMatchObject({data:{status:'accepted'}});
    const traces=owner.store.values<{reasons:Array<{state:string}>}>('trace');
    expect(traces.at(-1)?.reasons[0].state).toBe(operator==='any'?'qualified':'unknown');
    expect(owner.store.values('actionable')).toHaveLength(operator==='any'?1:0);
  });
});
