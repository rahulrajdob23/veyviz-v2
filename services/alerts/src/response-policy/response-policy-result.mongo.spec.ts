import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {AlertIncidentSchema} from '../models/alert-incident.model';
import {ResponsePolicyResultV1Schema} from '@veyviz/contracts/dist/response-policy-result-v1';
import {responsePolicyResultStages} from './response-policy-result';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from './response-policy.store';
const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('committed response read projection - real disposable Mongo',()=>{
  let connection:Connection;
  beforeAll(async()=>{connection=await createConnection(uri!,{dbName:`response_result_${randomUUID().replaceAll('-','')}`}).asPromise();
    await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await connection.model('ResultIncident',AlertIncidentSchema).init();});
  afterAll(async()=>{if(connection){await connection.dropDatabase();await connection.close();}});
  beforeEach(async()=>{await connection.model(RESPONSE_POLICY_MODEL).deleteMany({});await connection.model('ResultIncident').deleteMany({});});
  const view=(patch:Record<string,unknown>={})=>ResponsePolicyResultV1Schema.parse({version:1,decisionId:'decision',tenantId:'tenant',policyId:'policy',policyRevision:1,
    caseId:'case',stageId:'critical',state:'active',severity:'critical',occurredAt:100,policyName:'Rear-door response',explanation:'Entry followed by observed camera coverage loss.',
    registryIds:['camera-a','camera-b'],incidentIds:['incident-a'],facts:[{id:'fact-a',incidentId:'incident-a',eventId:'event-a',registryId:'camera-a',eventName:'Entry',sourceAt:1,confirmedAt:1,originalSeverity:'medium'}],...patch});
  const incident=(id:string,severity:string,summary:string)=>({id,tenantId:'tenant',cameraId:'camera-a',activeMatchKey:id,status:'active',
    severity,type:'entry',ruleId:'entry-rule',firstSeenAt:1,lastSeenAt:1,summary});
  const read=(cameras:string[])=>connection.model('ResultIncident').aggregate([{$match:{tenantId:'tenant'}},...responsePolicyResultStages('tenant',cameras),{$sort:{severityRank:-1,id:1}}]);
  it('uses one effective priority for server rows, filters and counts while preserving originals and unresolved higher reasons',async()=>{
    await connection.model('ResultIncident').create([incident('incident-a','medium','Original entry'),incident('incident-b','high','Other incident')]);
    expect((await connection.model('ResultIncident').find({}).sort({id:1}).lean()).map(row=>row.id)).toEqual(['incident-a','incident-b']);
    const rows=connection.model(RESPONSE_POLICY_MODEL);await rows.create({tenantId:'tenant',policyId:'policy',kind:'incident-response',key:'critical',data:{incidentId:'incident-a',view:view()}});
    await rows.create({tenantId:'tenant',policyId:'policy',kind:'incident-response',key:'lower',data:{incidentId:'incident-a',view:view({decisionId:'later-low',stageId:'low',severity:'low',occurredAt:200})}});
    const result=await read(['camera-a','camera-b']);expect(result.map(x=>x.id)).toEqual(['incident-a','incident-b']);
    expect(result[0]).toMatchObject({severity:'critical',severityRank:4,originalSeverity:'medium',summary:'Entry followed by observed camera coverage loss.'});
    const facets=await connection.model('ResultIncident').aggregate([{$match:{tenantId:'tenant'}},...responsePolicyResultStages('tenant',['camera-a','camera-b']),
      {$facet:{critical:[{$match:{severity:'critical'}},{$count:'count'}],all:[{$group:{_id:'$severity',count:{$sum:1}}}]}}]);
    expect(facets[0].critical).toEqual([{count:1}]);expect(facets[0].all).toEqual(expect.arrayContaining([{_id:'critical',count:1},{_id:'high',count:1}]));
  });
  it('conceals a correlated response without every current member camera and excludes foreign tenant or resolved records',async()=>{
    await connection.model('ResultIncident').create(incident('incident-a','medium','Original entry'));
    const rows=connection.model(RESPONSE_POLICY_MODEL);await rows.create({tenantId:'tenant',policyId:'policy',kind:'incident-response',key:'one',data:{incidentId:'incident-a',view:view()}});
    expect((await read(['camera-a','camera-b']))[0]).toMatchObject({id:'incident-a',severity:'critical'});
    expect((await read(['camera-a']))[0]).toMatchObject({severity:'medium',summary:'Original entry',policyResponses:[]});
    expect((await read(['camera-a','camera-b']))[0].severity).toBe('critical');
    await rows.updateOne({key:'one'},{$set:{'data.view.state':'resolved'}});
    await rows.create({tenantId:'foreign',policyId:'policy',kind:'incident-response',key:'foreign',data:{incidentId:'incident-a',view:view({tenantId:'foreign'})}});
    expect((await read(['camera-a','camera-b']))[0]).toMatchObject({severity:'medium',summary:'Original entry',policyResponses:[]});
  });
});
