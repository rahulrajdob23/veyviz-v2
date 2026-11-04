// Cloud-only owner transaction fixture; Analytics readback is intercepted, not live authority proof.
import {createConnection,type Connection} from 'mongoose';
import {createHash,randomUUID} from 'node:crypto';
import {of} from 'rxjs';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from '../response-policy/response-policy.store';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../models/alert-triage.model';
import {ConfiguredActionIntake} from './configured-action-intake';

function canonical(value:unknown):string{
  if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;
  if(value&&typeof value==='object')return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical((value as Record<string,unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value)??'null';
}

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
(uri?describe:describe.skip)('configured action immutable owner intake',()=>{
  let connection:Connection,intake:ConfiguredActionIntake;const dbName=`i4_intake_${randomUUID().replaceAll('-','')}`;
  const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  const body=()=>({version:1 as const,actionId:'action-a',tenantId:'tenant-a',registryId:'camera-a',sourceInstanceId:'source-a',frameEventId:'frame-a',
    framePayloadHash:'a'.repeat(64),projectionSeq:1,projectionHash:'b'.repeat(64),calibrationVersion:1,
    assignment:{tenantId:'tenant-a',registryId:'camera-a',assignmentId:'assignment-a',measurementBindingIds:['binding-a'],publisherId:'publisher-a',installationRef:'installation-a',
      sessionEpoch:1,sourceInstanceId:'source-a',workGeneration:1,state:'active' as const,expiresAt:new Date(Date.now()+3600000).toISOString()},
    configuredAuthority:{contractVersion:'analytics.configured-rule-evaluation.v1' as const,capabilityVersion:1 as const,authorityRef:'configured-a',expiresAt:new Date(Date.now()+3600000).toISOString()},
    bindings:[{measurementBindingId:'binding-a',authorityEventId:'work-a',admitted:false,status:'not_in_frame' as const}],obligations:[],completions:[],boundaryCompletions:[],effects:[],policyEvaluation:'not_performed' as const});
  const seal=(value:ReturnType<typeof body>)=>({...value,receiptHash:createHash('sha256').update(canonical(value)).digest('hex')});
  beforeAll(async()=>{connection=await createConnection(uri!,{dbName}).asPromise();await connection.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();
    await connection.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();intake=new ConfiguredActionIntake(connection);});
  beforeEach(async()=>{for(const model of Object.values(connection.models))await model.deleteMany({});process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;});
  afterAll(async()=>{intake.onModuleDestroy();if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;
    if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;
    if(connection.name!==dbName||!/^i4_intake_[a-f0-9]{32}$/.test(dbName))throw new Error('owned fixture identity changed');await connection.dropDatabase();await connection.close();});
  it('stores an owner-verified detection candidate without claiming materialization or policy completion',async()=>{
    const rule={ruleId:'rule-a',ruleRevisionId:'revision-a',ruleHash:`sha256:${'c'.repeat(64)}`};
    const value={...body(),obligations:[rule],completions:[{...rule,decisionId:'decision-a',decisionHash:'d'.repeat(64),result:'true' as const,effectsHash:'e'.repeat(64)}],
      effects:[{ruleId:'rule-a',decisionId:'decision-a',effectHash:'f'.repeat(64),operation:'open' as const}]};
    const receipt={...value,receiptHash:createHash('sha256').update(canonical(value)).digest('hex')};
    const effect={version:1,tenantId:'tenant-a',registryId:'camera-a',ruleId:'rule-a',episodeId:'episode-a',streamGeneration:1,
      decisionId:'decision-a',decisionHash:'d'.repeat(64),operation:'open',effectHash:'f'.repeat(64),legacyPayloadHash:'1'.repeat(64),detectionId:'detection-a'};
    Reflect.set(intake,'client',{send:(pattern:{cmd:string})=>pattern.cmd==='analytics.measurements.configured-action.effect.read.v1'?
      of({data:{effect,sourceEventId:'frame-a'}}):of({data:receipt}),close:()=>undefined});
    expect((await intake.accept(receipt)).data.status).toBe('accepted');
    const candidate=await connection.model(RESPONSE_POLICY_MODEL).findOne({tenantId:'tenant-a',kind:'i4.configured-effect-pending'}).lean();
    expect(candidate).toMatchObject({data:{status:'awaiting_effect_and_source',candidate:{actionId:'action-a',detectionId:'detection-a',effectHash:'f'.repeat(64)}}});
    expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({kind:'i4.configured-effect-joined'})).toBe(0);
    expect((await intake.accept(receipt)).data.status).toBe('duplicate');
    await connection.model(RESPONSE_POLICY_MODEL).deleteOne({tenantId:'tenant-a',kind:'i4.configured-effect-pending'});
    await expect(intake.accept(receipt)).rejects.toThrow('configured_action_candidate_unavailable');
  });
  it('accepts only exact sealed-owner readback and replays one pending intake without policy completion',async()=>{
    const receipt=seal(body());let owner=receipt;const send=jest.fn(()=>of({data:owner}));Reflect.set(intake,'client',{send,close:()=>undefined});
    expect((await intake.accept(receipt)).data).toEqual({version:1,receiptId:'action-a',payloadHash:receipt.receiptHash,status:'accepted'});
    expect((await intake.accept(receipt)).data.status).toBe('duplicate');
    expect(await connection.model(RESPONSE_POLICY_MODEL).countDocuments({tenantId:'tenant-a',kind:'i4.configured-action-intake'})).toBe(1);
    expect(await connection.model(RESPONSE_POLICY_MODEL).findOne({tenantId:'tenant-a',kind:'i4.configured-action-intake'}).lean()).toMatchObject({data:{status:'awaiting_source_owner',receipt:{policyEvaluation:'not_performed'}}});
    const changed=seal({...body(),frameEventId:'other-frame'});await expect(intake.accept(changed)).rejects.toThrow('configured_action_owner_mismatch');
    owner=changed;await expect(intake.accept(changed)).rejects.toThrow('configured_action_receipt_conflict');owner=receipt;
    await connection.model(AlertTriageGenerationEntity.name).updateOne({tenantId:'tenant-a'},{$set:{purgedAt:new Date()}});
    await expect(intake.accept(receipt)).rejects.toThrow();
  });
});

