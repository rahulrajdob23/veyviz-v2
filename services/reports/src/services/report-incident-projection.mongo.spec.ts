import mongoose from 'mongoose';
import {randomUUID} from 'node:crypto';
import {ReportIncidentProjectionService} from './report-incident-projection.service';
import * as projectionModels from '../models/incident-projection.model';
import {AlertsIncidentChangesService} from '../../../alerts/src/services/alerts-incident-changes.service';
import {AlertsIncidentChangeSchema,AlertsIncidentChangeCursorSchema} from '../../../alerts/src/models/alerts-incident-change.model';
import type {ReportIncidentChange} from './report-incident-facts';

const uri=process.env.REPORTS_PROJECTION_MONGO_URI;
const describeMongo=uri?describe:describe.skip;
describeMongo('Reports real Mongo detection mutation contract (controlled owner writer)',()=>{
  it('applies correction/reassignment/deletion once and aborts buckets/detection/receipt/cursor together',async()=>{
    const dbName=`workflow_report_projection_${randomUUID().replaceAll('-','')}`;
    const connection=await mongoose.createConnection(uri!,{dbName,serverSelectionTimeoutMS:3000}).asPromise();
    try{
      const model=(name:keyof typeof projectionModels,schema:keyof typeof projectionModels)=>connection.model((projectionModels[name] as {name:string}).name,projectionModels[schema] as mongoose.Schema);
      const cursor=model('ReportIncidentProjectionCursorEntity','ReportIncidentProjectionCursorSchema');
      const detections=model('ReportIncidentDetectionEntity','ReportIncidentDetectionSchema');
      const mutations=model('ReportIncidentMutationEntity','ReportIncidentMutationSchema');
      const buckets=model('ReportIncidentTimeBucketEntity','ReportIncidentTimeBucketSchema');
      const bucketCursors=model('ReportIncidentTimeBucketCursorEntity','ReportIncidentTimeBucketCursorSchema');
      // Source writes below are an explicit fixture owner seam, not a public mutation API claim.
      const source=connection.model('FixtureOwnerSource',new mongoose.Schema({tenantId:String,id:String,incidentId:String,ts:Number},{strict:false}), 'alerts');
      const changesModel=connection.model('Changes',AlertsIncidentChangeSchema);
      const ownerCursor=connection.model('ChangesCursor',AlertsIncidentChangeCursorSchema);
      const owner=new AlertsIncidentChangesService(changesModel as any,ownerCursor as any,source as any);
      const projection=new ReportIncidentProjectionService(cursor as any,detections as any,mutations as any,buckets as any,bucketCursors as any);
      await projection.onModuleInit();await owner.onModuleInit();
      const tenantId='fixture-tenant',scope={tenantId,siteId:'site-a',cameraIds:['camera-a'],from:Date.parse('2026-03-01T00:00:00Z'),to:Date.parse('2026-03-04T00:00:00Z'),timezone:'UTC'};
      const reader={readSnapshot:(tenant:string)=>owner.readSnapshot(tenant),readPage:(input:{tenantId:string;afterRevision:number;limit:number;throughRevision?:number})=>owner.readPage(input.tenantId,input.afterRevision,input.limit,input.throughRevision)};
      const capturedAt='2026-03-04T12:00:00.000Z';
      type Facts=NonNullable<ReportIncidentChange['after']>;
      const event=(sourceEventId:string,incidentId:string,day:number):Facts=>({sourceEventId,incidentId,occurredAt:scope.from+day*86400_000+3600_000,cameraId:'camera-a',siteId:'site-a',floorId:'floor-a',type:'synthetic',category:'operational',severity:'medium'});
      const mutate=async(operation:ReportIncidentChange['operation'],before:Facts|null,after:Facts|null)=>{
        const sourceEventId=(after??before)!.sourceEventId;
        const session=await connection.startSession();let result:unknown;
        try{await session.withTransaction(async()=>{
          if(after)await source.replaceOne({tenantId,id:sourceEventId},{tenantId,id:sourceEventId,...after,ts:after.occurredAt},{upsert:true,session});
          else await source.deleteOne({tenantId,id:sourceEventId},{session});
          result=await owner.appendInSession({tenantId,sourceEventId,operation,before,after},session);
        });}finally{await session.endSession();}
        return result as ReportIncidentChange;
      };
      let a=event('source-a','incident-a',0),b=event('source-b','incident-a',0);
      await mutate('create',null,a);await mutate('create',null,b);
      let facts=await projection.readFacts(scope,capturedAt,reader);
      expect(facts).toMatchObject({total:1,detectionTotal:2,completeness:'complete'});
      const corrected={...a,occurredAt:scope.from+86400_000+3600_000,floorId:'floor-corrected'};
      await mutate('correct',a,corrected);a=corrected;
      facts=await projection.readFacts(scope,capturedAt,reader);
      expect(facts.daily!.map(row=>[row.incidentCount,row.detectionCount])).toEqual([[1,1],[1,1]]);
      expect(facts.total).toBe(1);expect(facts.byFloor.map(row=>row.id)).toContain('floor-corrected');
      const reassigned={...b,incidentId:'incident-b'};await mutate('reassign',b,reassigned);b=reassigned;
      facts=await projection.readFacts(scope,capturedAt,reader);expect(facts.total).toBe(2);
      await mutate('delete',b,null);facts=await projection.readFacts(scope,capturedAt,reader);
      expect(facts).toMatchObject({total:1,detectionTotal:1});expect(facts.daily).toHaveLength(1);
      const repeated=await projection.readFacts(scope,capturedAt,reader);
      expect(repeated.daily).toEqual(facts.daily);expect(await mutations.countDocuments({tenantId})).toBe(3);
      // A staff report advances the owner cursor but is not an AI detection or a queue mutation.
      const manual:Facts={...event('manual-event','manual-incident',0),sourceKind:'manual',type:'manual_incident'};
      const manualSession=await connection.startSession();
      try { await manualSession.withTransaction(async()=>{
        await source.create([{tenantId,id:manual.sourceEventId,...manual,ts:manual.occurredAt,manualOrigin:{actorId:'user-a'}}],{session:manualSession});
        await owner.appendInSession({tenantId,sourceEventId:manual.sourceEventId,operation:'create',before:null,after:manual,queueOperation:'no_queue_change',queueBefore:null,queueAfter:null},manualSession);
      }); } finally { await manualSession.endSession(); }
      const afterManual=await projection.readFacts(scope,capturedAt,reader);
      expect(afterManual).toMatchObject({total:1,detectionTotal:1,journalCursor:{throughRevision:6}});
      expect(await detections.countDocuments({tenantId,sourceEventId:manual.sourceEventId})).toBe(0);
      expect(await mutations.countDocuments({tenantId})).toBe(4);
      const afterRestart=await new ReportIncidentProjectionService(cursor as any,detections as any,mutations as any,buckets as any,bucketCursors as any).readFacts(scope,capturedAt,reader);
      expect(afterRestart).toEqual(afterManual);
      expect(await mutations.countDocuments({tenantId})).toBe(4);
      const leaving={...a,siteId:'site-b',cameraId:'camera-b'};await mutate('correct',a,leaving);
      expect(await projection.readFacts(scope,capturedAt,reader)).toMatchObject({total:0,detectionTotal:0,daily:[]});
      expect(await projection.readFacts({...scope,siteId:'site-b',cameraIds:['camera-b']},capturedAt,reader)).toMatchObject({total:1,detectionTotal:1});
      a=leaving;
      const previous=(await cursor.findOne({tenantId}).lean()) as any;
      const next={...a,siteId:'site-a',cameraId:'camera-a',occurredAt:scope.from+2*86400_000+3600_000};
      const change=await mutate('correct',a,next);
      const savedDetection=await detections.findOne({tenantId,sourceEventId:a.sourceEventId}).lean();
      const savedBuckets=await buckets.find({tenantId}).sort({_id:1}).lean();
      const savedReceipts=await mutations.countDocuments({tenantId});
      const write=jest.spyOn(cursor,'updateOne').mockImplementationOnce(()=>({exec:async()=>{throw new Error('injected cursor acknowledgement failure');}}) as any);
      try{await expect((projection as any).applyPage(tenantId,previous.ownerRevision,[change])).rejects.toThrow('injected cursor acknowledgement failure');}finally{write.mockRestore();}
      expect((await cursor.findOne({tenantId}).lean() as any).ownerRevision).toBe(previous.ownerRevision);
      expect(await detections.findOne({tenantId,sourceEventId:a.sourceEventId}).lean()).toEqual(savedDetection);
      expect(await buckets.find({tenantId}).sort({_id:1}).lean()).toEqual(savedBuckets);
      expect(await mutations.countDocuments({tenantId})).toBe(savedReceipts);
      const restarted=new ReportIncidentProjectionService(cursor as any,detections as any,mutations as any,buckets as any,bucketCursors as any);
      const repaired=await restarted.readFacts(scope,capturedAt,reader);
      expect(repaired).toMatchObject({total:1,detectionTotal:1,journalCursor:{throughRevision:change.revision}});
      expect(repaired.daily![0].from).toBe(scope.from+2*86400_000);
      await bucketCursors.updateOne({tenantId,timezone:'UTC'},{$set:{sourceRevision:change.revision-1}});
      expect((await restarted.readFacts(scope,capturedAt,reader)).daily).toEqual(repaired.daily);
      // No fixture deletion: retain the UUID database for evidence inspection.
    }finally{await connection.close();}
  },30000);
});
