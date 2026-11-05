import { randomUUID } from 'node:crypto';
import { createConnection } from 'mongoose';
import type { ResponsePolicyResultV1 } from '@veyviz/contracts/dist/response-policy-result-v1';
import { AppService } from './app.service';
import { AlertEntity, AlertSchema } from './models/alert.model';
import { AlertIncidentEntity, AlertIncidentSchema } from './models/alert-incident.model';
import { RESPONSE_POLICY_MODEL, ResponsePolicyRecordSchema } from './response-policy/response-policy.store';

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
// Real Mongo/AppService read boundary. Committed writer/evaluation is qualified separately.
(uri?it:it.skip)('joins committed policy priority before list filtering, cursor, facets and detail with complete camera authorization',async()=>{
  const connection=await createConnection(uri!,{dbName:'veyviz_alerts_policy_response_read_test'}).asPromise();
  const tenantId=`policy-read-${randomUUID()}`;
  const incidents=connection.model(AlertIncidentEntity.name,AlertIncidentSchema);
  const alerts=connection.model(AlertEntity.name,AlertSchema);
  const responses=connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema);
  const service=Object.assign(Object.create(AppService.prototype),{incidentModel:incidents,alertModel:alerts}) as AppService;
  const to=Math.floor(Date.now()/5000)*5000;
  const make=(id:string,severity:string,lastSeenAt:number)=>({
    id,tenantId,activeMatchKey:`${tenantId}-${id}`,cameraId:'a',siteId:'site',type:'intrusion',category:'suspicious',
    severity,severityRank:severity==='high'?3:1,status:'active',lifecycle:'rule_episode',ruleId:`rule-${id}`,
    firstSeenAt:lastSeenAt,lastSeenAt,detectionCount:1,
    listProjection:{latestEvent:{id:`event-${id}`,cameraId:'a',type:'intrusion',ts:lastSeenAt,payload:{}}},
  });
  const view:ResponsePolicyResultV1={version:1,decisionId:'decision-critical',tenantId,policyId:'policy',policyRevision:1,
    caseId:'case',stageId:'critical',state:'active',severity:'critical',occurredAt:to-2000,policyName:'Rear door',
    explanation:'Entry followed by confirmed stream outage',registryIds:['a','b'],incidentIds:['older'],
    facts:[{id:'fact',eventId:'event-older',incidentId:'older',registryId:'a',eventName:'Entry',sourceAt:to-3000,confirmedAt:to-2000,originalSeverity:'low'}]};
  const put=(key:string,value:ResponsePolicyResultV1)=>responses.create({tenantId,policyId:'policy',kind:'incident-response',key,data:{incidentId:'older',view:value}});
  const query={pagination:'cursor' as const,page:1,limit:1,cameraIds:['a','b'],from:to-7200_000,to,projection:'summary' as const};
  try {
    await incidents.insertMany([make('older','low',to-3000),make('newer','high',to-1000)]);
    await put('critical',view);
    await put('later-low',{...view,decisionId:'decision-low',severity:'low',occurredAt:to-500,explanation:'Later lower reason'});
    const first=await service.listIncidents(query,tenantId);
    expect(first.data[0]).toMatchObject({incidentId:'older',severity:'critical',originalSeverity:'low',summary:view.explanation});
    expect(first.meta.total).toBe(2);
    const second=await service.listIncidents({...query,cursor:first.meta.nextCursor!},tenantId);
    expect(second.data.map(row=>row.incidentId)).toEqual(['newer']);
    const critical=await service.listIncidents({...query,severity:'critical'},tenantId);
    expect(critical.data.map(row=>row.incidentId)).toEqual(['older']);
    expect(critical.meta.total).toBe(1);
    const facets=await service.incidentFacets({...query,severity:'critical'},tenantId);
    expect(facets.total).toBe(1);
    expect(facets.dimensions.severity).toEqual(expect.arrayContaining([expect.objectContaining({id:'critical',count:1}),expect.objectContaining({id:'high',count:1})]));
    const detail=await service.getIncidentDetail('older',tenantId,['a','b']);
    expect(detail).toMatchObject({severity:'critical',originalSeverity:'low',policyResponse:{decisionId:view.decisionId}});
    const restricted=await service.listIncidents({...query,cameraIds:['a'],severity:'critical'},tenantId);
    expect(restricted.meta.total).toBe(0);
    const restrictedDetail=await service.getIncidentDetail('older',tenantId,['a']);
    expect(restrictedDetail).toMatchObject({severity:'low',policyResponses:[]});
    await responses.updateMany({tenantId},{$set:{'data.view.state':'resolved'}});
    expect((await service.listIncidents({...query,severity:'critical'},tenantId)).meta.total).toBe(0);
    await put('foreign',{...view,tenantId:'foreign'});
    expect((await service.listIncidents({...query,severity:'critical'},tenantId)).meta.total).toBe(0);
  } finally {
    await Promise.all([incidents.deleteMany({tenantId}),alerts.deleteMany({tenantId}),responses.deleteMany({tenantId})]);
    await connection.close();
  }
},120_000);


(uri?it:it.skip)('keeps selected camera separate from full contributor authority across normal list detail filters and facets',async()=>{
  const connection=await createConnection(uri!,{dbName:'veyviz_alerts_policy_response_read_test'}).asPromise();
  const tenantId=`policy-scope-${randomUUID()}`;
  const incidents=connection.model(AlertIncidentEntity.name,AlertIncidentSchema);
  const alerts=connection.model(AlertEntity.name,AlertSchema);
  const responses=connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema);
  const service=Object.assign(Object.create(AppService.prototype),{incidentModel:incidents,alertModel:alerts}) as AppService;
  const to=Math.floor(Date.now()/5000)*5000;
  const make=(id:string,cameraId:string,severity:string,lastSeenAt:number,summary:string)=>({
    id,tenantId,activeMatchKey:`${tenantId}-${id}`,cameraId,siteId:'site',type:'intrusion',category:'suspicious',
    severity,severityRank:severity==='high'?3:severity==='medium'?2:1,status:'active',lifecycle:'rule_episode',ruleId:`rule-${id}`,
    firstSeenAt:lastSeenAt,lastSeenAt,detectionCount:1,summary,
    listProjection:{latestEvent:{id:`event-${id}`,cameraId,type:'intrusion',ts:lastSeenAt,payload:{}}},
  });
  const critical:ResponsePolicyResultV1={version:1,decisionId:'cross-critical',tenantId,policyId:'policy',policyRevision:1,
    caseId:'cross-case',stageId:'critical',state:'active',severity:'critical',occurredAt:to-2000,policyName:'Cross camera response',
    explanation:'Cross camera secret explanation',registryIds:['camera-a','camera-b'],incidentIds:['incident-x','incident-y'],facts:[
      {id:'fact-x',eventId:'event-x',incidentId:'incident-x',registryId:'camera-a',eventName:'Original entry',sourceAt:to-3000,confirmedAt:to-2000,originalSeverity:'medium'},
      {id:'fact-y-secret',eventId:'event-y-secret',incidentId:'incident-y',registryId:'camera-b',eventName:'Secret supporting evidence',sourceAt:to-2500,confirmedAt:to-2000,originalSeverity:'low'},
    ]};
  const low:ResponsePolicyResultV1={...critical,decisionId:'local-low',caseId:'local-case',stageId:'low',severity:'low',occurredAt:to-500,
    policyName:'Local response',explanation:'Local lower response',registryIds:['camera-a'],incidentIds:['incident-x'],facts:[critical.facts[0]]};
  const put=(key:string,view:ResponsePolicyResultV1)=>responses.create({tenantId,policyId:'policy',kind:'incident-response',key,data:{incidentId:'incident-x',view}});
  const query={pagination:'cursor' as const,page:1,limit:20,cameraId:'camera-a',cameraIds:['camera-a','camera-b'],from:to-7200000,to,projection:'summary' as const};
  try {
    await incidents.insertMany([make('incident-x','camera-a','medium',to-3000,'Original entry'),
      make('incident-h','camera-a','high',to-1000,'High ordering'),make('incident-y','camera-b','low',to-2500,'Secret supporting evidence')]);
    await put('cross',critical);
    expect(await service.getIncidentDetail('incident-x',tenantId,query.cameraIds)).toMatchObject({severity:'critical',originalSeverity:'medium',summary:critical.explanation,policyResponse:{decisionId:critical.decisionId}});
    await put('local',low);
    const read=async(cameraIds:string[])=>{
      const scoped={...query,cameraIds};
      return {list:await service.listIncidents(scoped,tenantId),detail:await service.getIncidentDetail('incident-x',tenantId,cameraIds),
        critical:await service.listIncidents({...scoped,severity:'critical'},tenantId),facets:await service.incidentFacets({...scoped,severity:'critical'},tenantId)};
    };
    const full=await read(['camera-a','camera-b']);
    expect(full.list.data.map(row=>row.incidentId)).toEqual(['incident-x','incident-h']);
    expect(full.list.data[0]).toMatchObject({severity:'critical',originalSeverity:'medium',summary:critical.explanation});
    expect(full.detail).toMatchObject({severity:'critical',originalSeverity:'medium',summary:critical.explanation,policyResponse:{decisionId:critical.decisionId}});
    expect(full.critical.meta.total).toBe(1);expect(full.critical.data.map(row=>row.incidentId)).toEqual(['incident-x']);expect(full.facets.total).toBe(1);
    const restricted=await read(['camera-a']);
    expect(restricted.list.data.map(row=>row.incidentId)).toEqual(['incident-h','incident-x']);
    expect(restricted.list.data[1]).toMatchObject({severity:'medium',originalSeverity:'medium',summary:'Original entry'});
    expect(restricted.detail).toMatchObject({severity:'medium',originalSeverity:'medium',summary:'Original entry'});
    expect(restricted.critical.meta.total).toBe(0);expect(restricted.critical.data).toEqual([]);expect(restricted.facets.total).toBe(0);
    for(const secret of ['camera-b','incident-y','event-y-secret','fact-y-secret','Secret supporting evidence',critical.explanation,critical.decisionId])
      expect(JSON.stringify(restricted)).not.toContain(secret);
    const fullAgain=await read(['camera-a','camera-b']);
    expect(fullAgain.list.data.map(row=>row.incidentId)).toEqual(['incident-x','incident-h']);
    expect(fullAgain.detail).toMatchObject({severity:'critical',originalSeverity:'medium',summary:critical.explanation,policyResponse:{decisionId:critical.decisionId}});
    expect(fullAgain.critical.meta.total).toBe(1);expect(fullAgain.facets.total).toBe(1);
  } finally {
    await Promise.all([incidents.deleteMany({tenantId}),alerts.deleteMany({tenantId}),responses.deleteMany({tenantId})]);
    await connection.close();
  }
},120_000);
