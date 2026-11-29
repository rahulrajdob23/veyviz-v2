import type { MeasurementWorkReadinessAuthority } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { createConnection } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { CameraCalibrationReadinessService } from './camera-calibration-readiness.service';
import { CameraCalibrationReadinessEntity, CameraCalibrationReadinessSchema, CameraCalibrationAssignmentReadinessEntity, CameraCalibrationAssignmentReadinessSchema } from '../models/camera-calibration-readiness.model';
const uri=process.env.TOPOLOGY_D1_MONGO_URI;
(uri ? describe : describe.skip)('isolated native assignment readiness collections',()=>{
  it('preserves the old unique index, retains siblings and finds current generation despite 4100 old rows',async()=>{
    const parsed=new URL(uri!);expect(['localhost','127.0.0.1','[::1]']).toContain(parsed.hostname);
    const dbName=`d1_readiness_${randomUUID().replaceAll('-','')}`;expect(dbName).toMatch(/^d1_readiness_[a-f0-9]{32}$/);
    const db=await createConnection(uri!,{dbName}).asPromise();
    try {
      const legacy=db.model(CameraCalibrationReadinessEntity.name,CameraCalibrationReadinessSchema);
      const assigned=db.model(CameraCalibrationAssignmentReadinessEntity.name,CameraCalibrationAssignmentReadinessSchema);
      const installedLegacyIndex = {tenantId:1,registryId:1,calibrationVersion:1,streamVariant:1} as const;
      await legacy.collection.createIndex(installedLegacyIndex,{unique:true});
      await legacy.createIndexes();await assigned.createIndexes();
      const indexes=await legacy.collection.indexes();
      expect(indexes.some(index=>index.unique===true&&JSON.stringify(index.key)===JSON.stringify(installedLegacyIndex))).toBe(true);
      const common={tenantId:'fixture',siteId:'site',agentId:'agent',cameraId:'camera',registryId:'registry',status:'ready',calibrationVersion:1,topologyCursor:'1',streamVariant:'hd_ai',checkedAt:new Date(),receivedAt:new Date()};
      await legacy.create(common);
      await expect(legacy.create({...common,workerId:'other'})).rejects.toMatchObject({code:11000});
      const record=(assignmentId:string,workGeneration:number)=>({...common,assignmentId,workGeneration,publisherId:`worker-${assignmentId}`,measurementBindingIds:[assignmentId],assignmentExpiresAt:new Date(Date.now()+60000),assignmentProjectionSeq:1,writerFenceAckId:`ack-${assignmentId}-${workGeneration}`,appliedAt:new Date(Date.now()-1000),processorGeneration:'fixture-processor'});
      await assigned.insertMany(Array.from({length:4100},(_,i)=>record('queue',i+1)));
      await assigned.insertMany([record('queue',4101),record('entrance',1)]);
      const filter={tenantId:'fixture',siteId:'site',registryId:'registry',assignmentId:'queue',workGeneration:4101,streamVariant:'hd_ai',calibrationVersion:1};
      const explain=await assigned.find(filter).sort({checkedAt:-1,receivedAt:-1,_id:-1}).explain('executionStats');
      expect(JSON.stringify(explain)).toMatch(/camera_assignment_readiness_(identity|current)_v1/);
      expect((explain as any).executionStats.totalDocsExamined).toBeLessThan(100);
      const current=[{registryId:'registry',assignmentId:'queue',workGeneration:4101,streamVariant:'hd_ai',calibrationVersion:1},
        {registryId:'registry',assignmentId:'entrance',workGeneration:1,streamVariant:'hd_ai',calibrationVersion:1}];
      const pipeline:any[]=[{$match:{tenantId:'fixture',siteId:'site',$or:current}},
        {$sort:{registryId:1,assignmentId:1,workGeneration:1,streamVariant:1,checkedAt:-1,receivedAt:-1,_id:-1}},
        {$group:{_id:{registryId:'$registryId',assignmentId:'$assignmentId',workGeneration:'$workGeneration',streamVariant:'$streamVariant'},row:{$first:'$$ROOT'}}},{$limit:4097}];
      const plan=await assigned.aggregate(pipeline).explain('executionStats');
      expect(JSON.stringify(plan)).toMatch(/camera_assignment_readiness_(identity|current)_v1/);
      expect(JSON.stringify(plan)).not.toContain('COLLSCAN');
      expect(await assigned.aggregate(pipeline)).toHaveLength(2);
      expect(await assigned.countDocuments({...filter})).toBe(1);
      expect(await assigned.countDocuments({tenantId:'fixture',registryId:'registry',assignmentId:'entrance'})).toBe(1);
      expect(await legacy.countDocuments({tenantId:'fixture',registryId:'registry'})).toBe(1);
      const currentRows=await assigned.find({tenantId:'fixture',registryId:'registry',$or:[{assignmentId:'queue',workGeneration:4101},{assignmentId:'entrance',workGeneration:1}]}).lean();
      const authority=(row:any):MeasurementWorkReadinessAuthority=>({fence:{tenantId:'fixture',registryId:'registry',assignmentId:row.assignmentId,measurementBindingIds:row.measurementBindingIds,
        publisherId:row.publisherId,installationRef:'install',sessionEpoch:1,sourceInstanceId:'source',expiresAt:new Date(row.assignmentExpiresAt).toISOString(),workGeneration:row.workGeneration,state:'active'},
        authorityEventId:row.writerFenceAckId,projectionSeq:1,calibrationVersion:1,streamVariant:'hd_ai'});
      const camera={findOne:(filter:any)=>({lean:()=>({exec:async()=>filter.tenantId==='fixture'&&(filter.id==='registry'||filter.cameraId==='alias')?{id:'registry',tenantId:'fixture'}:null})})};
      const service=new CameraCalibrationReadinessService(legacy as never,camera as never,{} as never,{} as never,{} as never,assigned as never);
      const authorities=currentRows.map(authority);expect((await service.getForAssignments('fixture','registry',authorities)).data.status).toBe('ready');
      await expect(service.getForAssignments('fixture','alias',authorities)).rejects.toThrow();
      const stale={...authorities[0],fence:{...authorities[0].fence,expiresAt:new Date(Date.now()-1000).toISOString()}};
      expect((await service.getForAssignments('fixture','registry',[stale,authorities[1]])).data.status).not.toBe('ready');
      const missing={...authorities[0],fence:{...authorities[0].fence,workGeneration:4102}};
      expect((await service.getForAssignments('fixture','registry',[missing,authorities[1]])).data.status).not.toBe('ready');
      expect((await service.getForAssignments('fixture','registry',[{...authorities[0],projectionSeq:2},authorities[1]])).data.status).not.toBe('ready');
    } finally {await db.dropDatabase();await db.close();}
  },120000);
});
