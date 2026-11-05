// Real type owner rows and defaults; Topology context is a labelled fixture boundary, not current provider proof.
import {createConnection,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {AlertTypeEntity,AlertTypeSchema} from '../models/alert-type.model';
import {PolicyNotificationTypes} from './policy-notification-types';
const uri=(()=>{const value=process.env.ALERTS_INTEGRATION_MONGO_URI;if(!value||!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');return value;})();
describe('actual all-contributor type defaults choices',()=>{
  let connection:Connection,owner:PolicyNotificationTypes;const dbName=`i4_type_defaults_${randomUUID().replaceAll('-','')}`;
  beforeAll(async()=>{connection=await createConnection(uri,{dbName}).asPromise();await connection.model(AlertTypeEntity.name,AlertTypeSchema).createIndexes();
    owner=new PolicyNotificationTypes(connection,{currentCameraContext:async(tenantId,registryId)=>({tenantId,registryId,siteId:'site-a',cameraId:registryId,agentId:'connector'})});},30000);
  beforeEach(async()=>{await connection.model(AlertTypeEntity.name).deleteMany({});await connection.model(AlertTypeEntity.name).create({tenantId:'tenant-a',key:'security-response',label:'Security response',category:'suspicious',enabled:true,defaultSeverity:'high',notifications:{email:['configured@example.invalid'],whatsapp:['whatsapp:+15550001111'],notifyOnSeverities:['high','critical']}});});
  afterAll(async()=>{if(connection){try{if(connection.name!==dbName||!/^i4_type_defaults_[a-f0-9]{32}$/.test(dbName))throw new Error('foreign cleanup refused');await connection.dropDatabase();}finally{await connection.close();}}});
  it('returns contact counts and current snapshot identity, never a destination or principal',async()=>{
    const result=await owner.choices('tenant-a',['camera-a','camera-b'],new Set(['camera-a','camera-b']),'high');expect(result).toHaveLength(1);
    expect(result[0].defaults).toMatchObject({emailCount:1,whatsappCount:1,notifyOnSeverities:['high','critical']});
    expect(JSON.stringify(result)).not.toContain('configured@example.invalid');expect(JSON.stringify(result)).not.toContain('15550001111');
    expect(result[0].defaults.hash).toMatch(/^[a-f0-9]{64}$/);
  });
  it('requires every contributor and honors disabled/site override and severity defaults',async()=>{
    await expect(owner.choices('tenant-a',['camera-a','camera-b'],new Set(['camera-a']),'high')).rejects.toThrow('response_policy_denied');
    expect((await owner.resolve('tenant-a',['camera-a'],'security-response','low'))?.email).toEqual([]);
    await connection.model(AlertTypeEntity.name).create({tenantId:'tenant-a',key:'security-response',label:'Off for B',category:'suspicious',enabled:false,scope:{cameraIds:['camera-b']},defaultSeverity:'high'});
    expect(await owner.resolve('tenant-a',['camera-a','camera-b'],'security-response','high')).toBeNull();
  });
  it('stale snapshots and foreign type rows cannot become defaults',async()=>{
    const before=await owner.resolve('tenant-a',['camera-a'],'security-response','high');
    await connection.model(AlertTypeEntity.name).updateOne({tenantId:'tenant-a'},{$set:{'notifications.email':[]}});
    const after=await owner.resolve('tenant-a',['camera-a'],'security-response','high');expect(after?.hash).not.toBe(before?.hash);
    expect(await owner.resolve('tenant-b',['camera-a'],'security-response','high')).toBeNull();
  });
  it('intersects per-camera type consent rather than borrowing one camera destination for a combined response',async()=>{
    await connection.model(AlertTypeEntity.name).create({tenantId:'tenant-a',key:'security-response',label:'B response',category:'suspicious',enabled:true,scope:{cameraIds:['camera-b']},defaultSeverity:'high',notifications:{email:['different@example.invalid'],whatsapp:['whatsapp:+15550001111'],notifyOnSeverities:['high']}});
    const result=await owner.resolve('tenant-a',['camera-a','camera-b'],'security-response','high');expect(result?.email).toEqual([]);expect(result?.whatsapp).toHaveLength(1);expect(result?.notifyOnSeverities).toEqual(['high']);
  });

});
