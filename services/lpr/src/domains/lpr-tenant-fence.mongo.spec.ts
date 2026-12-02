import { randomUUID } from 'node:crypto';
import { createConnection, Schema, type Connection } from 'mongoose';
import { createLprTenantFenceSchema, LPR_TENANT_FENCE_MODEL, LPR_TENANT_FENCE_INDEX, markLprTenantPurged, withLprTenantWrite } from './lpr-tenant-fence';
import { LprTenantPurgeService } from './lpr-tenant-purge.service';
import { LprOutboxService } from './lpr-outbox.service';
import { LprWorkflowStore } from '../workflow/lpr-workflow.store';
import { LprAuthorityService } from './lpr-authority.service';
import { LprRecognitionMaterializer } from './lpr-recognition-materializer.service';
import { createLprLnprEventSchema } from './lpr-read.schemas';
import { of } from 'rxjs';

const uri=process.env.ALERTS_INTEGRATION_MONGO_URI, dbName=`veyviz_j3_lpr_fence_${randomUUID().replace(/-/g,'')}`;
const owned=/^veyviz_j3_lpr_fence_[a-f0-9]{32}$/;
(uri?describe:describe.skip)('LPR retained tenant purge fence on job-owned Mongo',()=>{
  let db:Connection;
  beforeAll(async()=>{
    if(!owned.test(dbName))throw new Error('Refusing non-fixture database');
    db=await createConnection(uri!,{dbName,autoIndex:false,autoCreate:false}).asPromise();
    // Persist the fixture's business identifier instead of Mongoose's virtual id.
    const scopedRow = () => new Schema({ id: String }, { strict: false, versionKey: false });
    const fence=db.model(LPR_TENANT_FENCE_MODEL,createLprTenantFenceSchema());
    const facts=db.model('fixture-facts',scopedRow(),'facts');
    await fence.createCollection();await facts.createCollection();await fence.createIndexes();
    for(const name of ['events','visits','policies','purposes','outbox','workflow','projections']) {
      const model=db.model('fixture-'+name,scopedRow(),name);
      await model.createCollection();
    }
    db.model('LprOutboxEvent',scopedRow(),'outbox');
    db.model('LprWorkflowOutbox',scopedRow(),'workflow');
    db.model('LprVisitSession',scopedRow(),'visits');
  },60000);
  afterAll(async()=>{try{if(db?.db&&owned.test(db.name)){
    const names=(await db.db.listCollections({},{nameOnly:true}).toArray()).map(x=>x.name);
    if(names.some(n=>!['lpr_tenant_fences','facts','events','visits','policies','purposes','outbox','workflow','projections'].includes(n)))throw new Error('Unexpected fixture collection');
    for(const name of names)await db.db.dropCollection(name);
  }}finally{await db?.close();}},60000);

  it('retains the purge tombstone across restart and leaves a different tenant writable',async()=>{
    const facts=db.model('fixture-facts');
    await withLprTenantWrite(db,'tenant-a',session=>facts.create([{tenantId:'tenant-a',id:'before'}],{session}));
    await markLprTenantPurged(db,'tenant-a');
    await expect(withLprTenantWrite(db,'tenant-a',session=>facts.create([{tenantId:'tenant-a',id:'late'}],{session}))).rejects.toThrow('LPR_TENANT_PURGED');
    await withLprTenantWrite(db,'tenant-b',session=>facts.create([{tenantId:'tenant-b',id:'other'}],{session}));
    const reopened=await createConnection(uri!,{dbName,autoIndex:false,autoCreate:false}).asPromise();
    try{reopened.model(LPR_TENANT_FENCE_MODEL,createLprTenantFenceSchema());
      await expect(withLprTenantWrite(reopened,'tenant-a',async()=>true)).rejects.toThrow('LPR_TENANT_PURGED');
    }finally{await reopened.close();}
    expect(await facts.countDocuments({tenantId:'tenant-a',id:'late'})).toBe(0);
    expect(await facts.countDocuments({tenantId:'tenant-b',id:'other'})).toBe(1);
  });

  it('accepts a committed write whose callback intentionally returns no value',async()=>{
    const facts=db.model('fixture-facts');
    await expect(withLprTenantWrite(db,'tenant-void',async session=>{
      await facts.create([{tenantId:'tenant-void',id:'written'}],{session});
    })).resolves.toBeUndefined();
    expect(await facts.countDocuments({tenantId:'tenant-void',id:'written'})).toBe(1);
  });

  it('fails unavailable when the unique fence is missing and converges duplicate first writes',async()=>{
    const fence=db.model(LPR_TENANT_FENCE_MODEL);
    await fence.collection.dropIndex(LPR_TENANT_FENCE_INDEX);
    try{await expect(withLprTenantWrite(db,'no-index',async()=>true)).rejects.toThrow('LPR_TENANT_FENCE_UNAVAILABLE');}
    finally{await fence.collection.createIndex({tenantId:1},{name:LPR_TENANT_FENCE_INDEX,unique:true});}
    const attempts=await Promise.allSettled([withLprTenantWrite(db,'race',async()=>true),withLprTenantWrite(db,'race',async()=>true)]);
    expect(attempts.map(result=>result.status)).toEqual(['fulfilled','fulfilled']);
    expect(await fence.countDocuments({tenantId:'race'})).toBe(1);
  });

  it('refuses malformed retained rows without normalizing or deleting them',async()=>{
    const fence=db.model(LPR_TENANT_FENCE_MODEL);
    await fence.collection.insertOne({tenantId:'malformed',state:'unknown',writeFence:1} as never);
    await expect(withLprTenantWrite(db,'malformed',async()=>true)).rejects.toThrow('LPR_TENANT_FENCE_UNAVAILABLE');
    await expect(markLprTenantPurged(db,'malformed')).rejects.toThrow('LPR_PURGE_FENCE_UNAVAILABLE');
    expect(await fence.collection.findOne({tenantId:'malformed'})).toMatchObject({state:'unknown',writeFence:1});
  });

  it('serializes an in-flight accepted write against purge and rejects later writes',async()=>{
    const facts=db.model('fixture-facts');
    let release!:()=>void,started!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;}),entered=new Promise<void>(resolve=>{started=resolve;});
    const writer=withLprTenantWrite(db,'concurrent',async session=>{started();await gate;return facts.create([{tenantId:'concurrent',id:'accepted'}],{session});});
    await entered;
    const purge=markLprTenantPurged(db,'concurrent');
    await new Promise(resolve=>setTimeout(resolve,100));release();
    await writer;await purge;
    await expect(withLprTenantWrite(db,'concurrent',session=>facts.create([{tenantId:'concurrent',id:'after'}],{session}))).rejects.toThrow('LPR_TENANT_PURGED');
    expect(await facts.countDocuments({tenantId:'concurrent',id:'after'})).toBe(0);
  },30000);

  it('actual purge blocks new owner outbox and projection writes while preserving another tenant',async()=>{
    const events=db.model('fixture-events'),visits=db.model('fixture-visits'),policies=db.model('fixture-policies'),purposes=db.model('fixture-purposes');
    const outbox=db.model('fixture-outbox'),workflow=db.model('fixture-workflow'),projections=db.model('fixture-projections');
    const purge=new LprTenantPurgeService(events as never,visits as never,policies as never,purposes as never);
    const owner=new LprOutboxService(outbox as never),store=new LprWorkflowStore(workflow as never,projections as never);
    await events.create({tenantId:'tenant-purge',id:'event'});await visits.create({tenantId:'tenant-purge',id:'visit'});
    await events.create({tenantId:'tenant-foreign',id:'kept'});
    const result=await purge.purgeTenant('tenant-purge');expect(result.ok).toBe(true);
    await expect(owner.append({tenantId:'tenant-purge',eventType:'fixture',aggregateType:'fixture',aggregateId:'x',payload:{}})).rejects.toThrow('LPR_TENANT_PURGED');
    await expect(store.upsertProjection({tenantId:'tenant-purge',projectionKey:'fixture',sourceCursor:'x',payload:{}})).rejects.toThrow('LPR_TENANT_PURGED');
    expect(await events.countDocuments({tenantId:'tenant-purge'})).toBe(0);
    expect(await events.countDocuments({tenantId:'tenant-foreign'})).toBe(1);
    expect(await db.model(LPR_TENANT_FENCE_MODEL).countDocuments({tenantId:'tenant-purge',state:'purged'})).toBe(1);
  });

  it('fences actual purpose replacement and rejects it after purge',async()=>{
    const visits=db.model('fixture-visits'),policies=db.model('fixture-policies'),purposes=db.model('fixture-purposes');
    const owner=new LprAuthorityService(visits as never,policies as never,purposes as never,{send:jest.fn()} as never);
    await owner.replacePurposes({tenantId:'tenant-purpose',items:[{label:'Test purpose'}]});
    expect(await purposes.countDocuments({tenantId:'tenant-purpose'})).toBe(1);
    await markLprTenantPurged(db,'tenant-purpose');
    await expect(owner.replacePurposes({tenantId:'tenant-purpose',items:[{label:'Late'}]})).rejects.toThrow('LPR_TENANT_PURGED');
    expect(await purposes.countDocuments({tenantId:'tenant-purpose'})).toBe(1);
  });

  it('does not let a purged tenant at the global outbox head hide another tenant',async()=>{
    const outbox=db.model<Record<string,unknown>>('fixture-outbox'),owner=new LprOutboxService(outbox as never),now=new Date();
    await markLprTenantPurged(db,'queue-purged');
    await outbox.insertMany([
      {eventId:'old',tenantId:'queue-purged',eventType:'lpr.analytics-summary-fact.v1',status:'pending',nextAttemptAt:new Date(now.getTime()-2000),occurredAt:new Date(now.getTime()-2000),attemptCount:0},
      {eventId:'current',tenantId:'queue-active',eventType:'lpr.analytics-summary-fact.v1',status:'pending',nextAttemptAt:new Date(now.getTime()-1000),occurredAt:new Date(now.getTime()-1000),attemptCount:0},
    ]);
    const claimed=await owner.claimPendingAnalyticsSummaryFact(now);
    expect(claimed?.eventId).toBe('current');
    expect((await outbox.findOne({eventId:'old'}).lean().exec())?.status).toBe('pending');
  });

  it('holds purge while a claimed or unknown external effect remains and preserves other tenants',async()=>{
    const visits=db.model('fixture-visits');
    await visits.create({tenantId:'tenant-unknown',id:'visit',operatorActions:[{id:'action',notificationIntent:{status:'unknown'}}]});
    await expect(markLprTenantPurged(db,'tenant-unknown')).rejects.toThrow('LPR_PURGE_EFFECT_RECONCILIATION_REQUIRED');
    expect(await db.model(LPR_TENANT_FENCE_MODEL).countDocuments({tenantId:'tenant-unknown',state:'purged'})).toBe(0);
    await visits.updateOne({tenantId:'tenant-unknown',id:'visit'},{$set:{'operatorActions.0.notificationIntent.status':'emitted'}}).exec();
    await markLprTenantPurged(db,'tenant-unknown');
    expect(await db.model(LPR_TENANT_FENCE_MODEL).countDocuments({tenantId:'tenant-unknown',state:'purged'})).toBe(1);
    const outbox=db.model('fixture-outbox');
    await outbox.create({tenantId:'tenant-outbox',eventId:'uncertain',status:'unknown'});
    await expect(markLprTenantPurged(db,'tenant-outbox')).rejects.toThrow('LPR_PURGE_EFFECT_RECONCILIATION_REQUIRED');
    expect(await outbox.countDocuments({tenantId:'tenant-outbox',status:'unknown'})).toBe(1);
  });

  it('keeps a notify acknowledgement unresolved and blocks purge',async()=>{
    const visits=db.model<Record<string,unknown>>('fixture-visits'),policies=db.model('fixture-policies'),purposes=db.model('fixture-purposes');
    await visits.create({tenantId:'tenant-notify',id:'visit-notify',cameraId:'camera-a',plateText:'TEST123'});
    const send=jest.fn((_command:unknown,payload:{id:string})=>of({acknowledged:true,alertId:payload.id}));
    const owner=new LprAuthorityService(visits as never,policies as never,purposes as never,{send} as never);
    const result=await owner.flagVisitToAuthorities({tenantId:'tenant-notify',id:'visit-notify',allowedCameraIds:['camera-a']});
    expect(result.notificationOutcome).toBe('unknown');
    expect(send).toHaveBeenCalledTimes(1);
    const stored=await visits.findOne({tenantId:'tenant-notify',id:'visit-notify'}).lean().exec();
    expect(stored?.operatorActions).toEqual(expect.arrayContaining([expect.objectContaining({notificationIntent:expect.objectContaining({status:'unknown'})})]));
    await expect(owner.flagVisitToAuthorities({tenantId:'tenant-notify',id:'visit-notify',allowedCameraIds:['camera-a']})).rejects.toThrow('LPR_AUTHORITY_FLAG_INTENT_NOT_RECORDED');
    expect(send).toHaveBeenCalledTimes(1);
    await expect(markLprTenantPurged(db,'tenant-notify')).rejects.toThrow('LPR_PURGE_EFFECT_RECONCILIATION_REQUIRED');
  });

  it('preserves legacy authority flags with no outcome and refuses a duplicate send',async()=>{
    const visits=db.model('fixture-visits'),policies=db.model('fixture-policies'),purposes=db.model('fixture-purposes');
    await visits.create({tenantId:'tenant-legacy-flag',id:'legacy-visit',cameraId:'camera-a',plateText:'TEST123',operatorActions:[{action:'authority_flag'}]});
    const send=jest.fn();
    const owner=new LprAuthorityService(visits as never,policies as never,purposes as never,{send} as never);
    await expect(owner.flagVisitToAuthorities({tenantId:'tenant-legacy-flag',id:'legacy-visit',allowedCameraIds:['camera-a']})).rejects.toThrow('LPR_AUTHORITY_FLAG_INTENT_NOT_RECORDED');
    expect(send).not.toHaveBeenCalled();
    await expect(markLprTenantPurged(db,'tenant-legacy-flag')).rejects.toThrow('LPR_PURGE_EFFECT_RECONCILIATION_REQUIRED');
    expect(await visits.countDocuments({tenantId:'tenant-legacy-flag'})).toBe(1);
  });

  it('does not replay a workflow failure whose external outcome is unknown',async()=>{
    const workflow=db.model<Record<string,unknown>>('fixture-workflow'),projections=db.model('fixture-projections');
    const [row]=await workflow.create([{tenantId:'tenant-workflow-unknown',status:'claimed',attemptCount:1,maxAttempts:8}]);
    const store=new LprWorkflowStore(workflow as never,projections as never);
    await store.markFailed({_id:row._id,tenantId:'tenant-workflow-unknown',attemptCount:1,maxAttempts:8},new Error('outcome unavailable'));
    expect((await workflow.findById(row._id).lean().exec())?.status).toBe('unknown');
    await expect(store.replayFailed('tenant-workflow-unknown')).rejects.toThrow('LPR_WORKFLOW_RECONCILIATION_REQUIRED');
    expect((await workflow.findById(row._id).lean().exec())?.status).toBe('unknown');
    await expect(markLprTenantPurged(db,'tenant-workflow-unknown')).rejects.toThrow('LPR_PURGE_EFFECT_RECONCILIATION_REQUIRED');
  });

  it('does not replay legacy failed rows while running the scoped proof',async()=>{
    const workflow=db.model('fixture-workflow'),projections=db.model('fixture-projections');
    await workflow.create({tenantId:'tenant-legacy-failed',eventType:'legacy-event',status:'failed'});
    const store=new LprWorkflowStore(workflow as never,projections as never);
    await expect(store.replayFailed('tenant-legacy-failed')).rejects.toThrow('LPR_WORKFLOW_RECONCILIATION_REQUIRED');
    const proof=await store.runReplayFailedProof({tenantId:'tenant-legacy-failed'});
    expect(proof.status).toBe('pass');
    expect(await workflow.countDocuments({tenantId:'tenant-legacy-failed',eventType:'legacy-event',status:'failed'})).toBe(1);
    await expect(markLprTenantPurged(db,'tenant-legacy-failed')).rejects.toThrow('LPR_PURGE_EFFECT_RECONCILIATION_REQUIRED');
  });

  it('commits recognition and visit together, pairs exact gate scope, and leaves replay harmless after re-entry', async () => {
    const tenantId = 'tenant-gate-visit';
    const events = db.model<Record<string, unknown>>('authored-events-fixture', createLprLnprEventSchema(), 'events');
    await events.createIndexes();
    const visits = db.model<Record<string, unknown>>('fixture-visits');
    const policies = db.model<Record<string, unknown>>('fixture-policies');
    const capturedAt = 1_781_222_400_000;
    const send = jest.fn((_pattern: unknown, payload: { query: { cameraRef: string } }) => {
      const cameraId = payload.query.cameraRef;
      const flowRole = cameraId === 'exit-gate' ? 'exit' : 'entry';
      return of({ data: [{ id: cameraId, cameraId, agentId: 'mock-agent', tenantId, siteId: 'site-a', lprFlowRole: flowRole,
        lprFlowRoleConfig: { flowRole, updatedAt: capturedAt - 1000 } }], meta: { page: 1, limit: 2 } });
    });
    const materializer = new LprRecognitionMaterializer(events, visits, policies, { send } as never);
    const entry = { tenantId, cameraId: 'entry-gate', agentId: 'mock-agent', plateText: 'FIXTURE01', direction: 'inbound',
      sourceEventId: 'first-entry', ts: capturedAt };
    await expect(materializer.materialize(entry, async () => { throw new Error('fixture snapshot claim unavailable'); }))
      .rejects.toThrow('fixture snapshot claim unavailable');
    expect(await events.countDocuments({ tenantId })).toBe(0);
    expect(await visits.countDocuments({ tenantId })).toBe(0);

    await materializer.materialize(entry);
    await materializer.materialize({ ...entry, sourceEventId: 'second-entry-read', ts: capturedAt + 1000 });
    const exit = { ...entry, cameraId: 'exit-gate', direction: 'outbound', sourceEventId: 'first-exit', ts: capturedAt + 6000 };
    await materializer.materialize(exit);
    expect(await events.countDocuments({ tenantId })).toBe(3);
    expect(await visits.find({ tenantId }).lean()).toMatchObject([{ id: 'first-entry', status: 'closed',
      entryAt: capturedAt, exitAt: exit.ts, durationSeconds: 6, detectionCount: 3, exitCameraId: 'exit-gate' }]);

    await materializer.materialize({ ...entry, sourceEventId: 'next-entry', ts: capturedAt + 8000 });
    await expect(materializer.materialize(exit)).resolves.toMatchObject({ lnprUpserted: 0, visitSessionUpserted: 0 });
    expect(await visits.findOne({ tenantId, id: 'next-entry' }).lean()).toMatchObject({ status: 'open', detectionCount: 1 });
    expect(await visits.countDocuments({ tenantId })).toBe(2);
  });
});
