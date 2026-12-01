import { GoneException, ServiceUnavailableException } from '@nestjs/common';
import { Schema, type ClientSession, type Connection } from 'mongoose';
import { LPR_SNAPSHOT_ADMISSION_MODEL, LPR_SNAPSHOT_UPLOAD_MODEL } from '../uploads/lpr-snapshot-upload.model';

export const LPR_TENANT_FENCE_MODEL = 'LprTenantFence';
export const LPR_TENANT_FENCE_INDEX = 'lpr_tenant_fence_identity_v1';
export function createLprTenantFenceSchema() {
  const schema = new Schema({ tenantId: { type:String, required:true, immutable:true }, state: { type:String, required:true },
    purgedAt: { type:Date }, writeFence: { type:Number, required:true } },
  { collection:'lpr_tenant_fences', autoCreate:false, autoIndex:false, strict:'throw', versionKey:false });
  schema.index({tenantId:1},{name:LPR_TENANT_FENCE_INDEX,unique:true});
  return schema;
}

async function checkedModel(connection:Connection) {
  if (!connection.models[LPR_TENANT_FENCE_MODEL]) throw new ServiceUnavailableException('LPR_TENANT_FENCE_UNAVAILABLE');
  const model=connection.model<Record<string,any>>(LPR_TENANT_FENCE_MODEL);
  let indexes: Awaited<ReturnType<typeof model.collection.indexes>>;
  try { indexes=await model.collection.indexes(); } catch { throw new ServiceUnavailableException('LPR_TENANT_FENCE_UNAVAILABLE'); }
  if (!indexes.some(index=>index.name===LPR_TENANT_FENCE_INDEX && index.unique && JSON.stringify(index.key)===JSON.stringify({tenantId:1}) &&
    !index.sparse && !index.partialFilterExpression && !index.collation && index.hidden!==true && index.expireAfterSeconds===undefined))
    throw new ServiceUnavailableException('LPR_TENANT_FENCE_UNAVAILABLE');
  return model;
}

function requireTenant(tenantId:string) {
  if (typeof tenantId!=='string' || !tenantId || tenantId!==tenantId.trim() || tenantId.length>200)
    throw new ServiceUnavailableException('LPR_TENANT_FENCE_UNAVAILABLE');
}
function validExistingFence(row: Record<string, any> | null, tenantId: string) {
  if (!row) return true;
  if (row.tenantId !== tenantId || !['legacy', 'purged'].includes(row.state) ||
      !Number.isSafeInteger(row.writeFence) || row.writeFence < 1) return false;
  if (row.state === 'legacy') return row.purgedAt === undefined;
  return row.purgedAt instanceof Date && Number.isFinite(row.purgedAt.getTime());
}
class LprFenceBootstrapRace extends Error {}
const isDuplicateFence = (error: unknown) => Boolean(error && typeof error === 'object' &&
  (error as {code?:number}).code === 11000 && JSON.stringify((error as {keyPattern?:unknown}).keyPattern) === JSON.stringify({tenantId:1}));

/** Mirrors Analytics' local legacy bootstrap; a retained purge tombstone is never cleared. */
export async function touchLprTenant(connection:Connection,session:ClientSession,tenantId:string) {
  requireTenant(tenantId);
  if (!session.inTransaction()) throw new ServiceUnavailableException('LPR_TENANT_FENCE_UNAVAILABLE');
  const model=await checkedModel(connection);
  const existing = await model.findOne({ tenantId }).session(session).lean().exec();
  if (!validExistingFence(existing, tenantId)) throw new ServiceUnavailableException('LPR_TENANT_FENCE_UNAVAILABLE');
  let row: Record<string,any> | null;
  try { row=await model.findOneAndUpdate({tenantId},[{$set:{tenantId:{$literal:tenantId},state:{$ifNull:['$state','legacy']},
    writeFence:{$add:[{$ifNull:['$writeFence',0]},1]}}}],{upsert:true,new:true,session,setDefaultsOnInsert:false,maxTimeMS:10000}).lean().exec(); }
  catch(error) { if (isDuplicateFence(error)) throw new LprFenceBootstrapRace(); throw error; }
  if (!row || !['legacy','purged'].includes(row.state) || !Number.isSafeInteger(row.writeFence) || row.writeFence<1)
    throw new ServiceUnavailableException('LPR_TENANT_FENCE_UNAVAILABLE');
  if (row.state==='purged') throw new GoneException('LPR_TENANT_PURGED');
  if (row.purgedAt !== undefined) throw new ServiceUnavailableException('LPR_TENANT_FENCE_UNAVAILABLE');
}

export async function withLprTenantWrite<T>(connection:Connection,tenantId:string,operation:(session:ClientSession)=>Promise<T>):Promise<T> {
  const session=await connection.startSession();
  try {
    for(let attempt=0;attempt<2;attempt++) {
      try {
        const result=await session.withTransaction(async()=>{await touchLprTenant(connection,session,tenantId);return { value: await operation(session) };},
          {readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
        if (result===undefined) throw new ServiceUnavailableException('LPR_WRITE_COMMIT_UNCONFIRMED');
        return result.value;
      } catch(error) { if (!(error instanceof LprFenceBootstrapRace) || attempt!==0) throw error; }
    }
    throw new ServiceUnavailableException('LPR_TENANT_FENCE_UNAVAILABLE');
  } finally { await session.endSession(); }
}

/** Commit the retained owner tombstone before deletion. Never reactivates a purged tenant. */
export async function markLprTenantPurged(connection:Connection,tenantId:string) {
  requireTenant(tenantId);const model=await checkedModel(connection);const session=await connection.startSession();
  try {
    for(let attempt=0;attempt<2;attempt++) {
      try {
        const result=await session.withTransaction(async()=>{
          const existing = await model.findOne({ tenantId }).session(session).lean().exec();
          if (!validExistingFence(existing, tenantId)) throw new ServiceUnavailableException('LPR_PURGE_FENCE_UNAVAILABLE');
          let row: Record<string,any> | null;
          try { row=await model.findOneAndUpdate({tenantId},[{$set:{tenantId:{$literal:tenantId},state:'purged',
            purgedAt:{$ifNull:['$purgedAt','$$NOW']},writeFence:{$add:[{$ifNull:['$writeFence',0]},1]}}}],
            {upsert:true,new:true,session,setDefaultsOnInsert:false,maxTimeMS:10000}).lean().exec(); }
          catch(error) { if (isDuplicateFence(error)) throw new LprFenceBootstrapRace(); throw error; }
          if (!row || row.state!=='purged' || !Number.isSafeInteger(row.writeFence) || row.writeFence<1 ||
              !(row.purgedAt instanceof Date) || !Number.isFinite(row.purgedAt.getTime()))
            throw new ServiceUnavailableException('LPR_PURGE_FENCE_UNAVAILABLE');
          // The shared owner-row transaction serializes this check against
          // claim acquisition. A claimed or unknown external effect must settle
          // or be explicitly reconciled before purge can commit.
          for (const name of ['LprOutboxEvent','LprWorkflowOutbox','LprVisitSession'])
            if (!connection.models[name]) throw new ServiceUnavailableException('LPR_PURGE_EFFECTS_UNAVAILABLE');
          const outbox=await connection.model('LprOutboxEvent').exists({tenantId,status:{$in:['pending','processing','unknown','dead']}}).session(session).exec();
          const workflow=await connection.model('LprWorkflowOutbox').exists({tenantId,status:{$in:['pending','claimed','unknown','failed']}}).session(session).exec();
          const effects=await connection.model('LprVisitSession').exists({tenantId,operatorActions:{$elemMatch:{$or:[
            {'notificationIntent.status':{$in:['processing','unknown']}},
            {action:'authority_flag','notificationIntent.status':{$ne:'emitted'}},
          ]}}}).session(session).exec();
          if (outbox || workflow || effects) throw new ServiceUnavailableException('LPR_PURGE_EFFECT_RECONCILIATION_REQUIRED');
          const uploadModel = connection.models[LPR_SNAPSHOT_UPLOAD_MODEL];
          const admissionModel = connection.models[LPR_SNAPSHOT_ADMISSION_MODEL];
          if (uploadModel || admissionModel) {
            if (!uploadModel || !admissionModel) throw new ServiceUnavailableException('LPR_PURGE_EFFECTS_UNAVAILABLE');
            const reservedMedia = await uploadModel.exists({ tenantId }).session(session).exec();
            const pendingAdmission = await admissionModel.exists({ tenantId, 'grantIds.0': { $exists: true } }).session(session).exec();
            // Keep the tenant tombstone and new snapshot reservations ordered on the same fence.
            if (reservedMedia || pendingAdmission) throw new ServiceUnavailableException('LPR_PRIVATE_MEDIA_RECONCILIATION_REQUIRED');
          }
          return true;
        },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
        if (result!==true) throw new ServiceUnavailableException('LPR_PURGE_FENCE_UNAVAILABLE');
        return;
      } catch(error) { if (!(error instanceof LprFenceBootstrapRace) || attempt!==0) throw error; }
    }
    throw new ServiceUnavailableException('LPR_PURGE_FENCE_UNAVAILABLE');
  } finally { await session.endSession(); }
}
