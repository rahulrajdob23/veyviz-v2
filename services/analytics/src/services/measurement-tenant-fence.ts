import {GoneException,ServiceUnavailableException} from '@nestjs/common';
import type {ClientSession,Connection} from 'mongoose';

/** Uses the existing uniquely indexed tenant_control owner row; the purge tombstone is retained. */
export async function touchMeasurementTenant(connection:Connection,session:ClientSession,tenantId:string){
  if(!session.inTransaction()||!connection.models.MeasurementWorkFence)throw new ServiceUnavailableException('measurement_tenant_fence_unavailable');
  const model=connection.model<Record<string,any>>('MeasurementWorkFence');
  const row=await model.findOneAndUpdate({tenantId,kind:'tenant_control'},[{$set:{tenantId:{$literal:tenantId},kind:'tenant_control',
    state:{$ifNull:['$state','legacy']},planGeneration:{$ifNull:['$planGeneration',0]},usageFence:{$add:[{$ifNull:['$usageFence',0]},1]}}}],
    {upsert:true,new:true,session,setDefaultsOnInsert:false,maxTimeMS:10000}).lean().exec();
  if(!row)throw new ServiceUnavailableException('measurement_tenant_fence_unavailable');
  if(row.purgedAt)throw new GoneException('measurement_tenant_purged');
}
export async function markMeasurementTenantPurged(connection:Connection,tenantId:string){
  if(!connection.models.MeasurementWorkFence)throw new ServiceUnavailableException('measurement_tenant_fence_unavailable');
  const session=await connection.startSession();try{
    const result=await session.withTransaction(async()=>{
      await connection.model<Record<string,any>>('MeasurementWorkFence').findOneAndUpdate({tenantId,kind:'tenant_control'},[
        {$set:{tenantId:{$literal:tenantId},kind:'tenant_control',state:'purged',purgedAt:{$ifNull:['$purgedAt','$$NOW']},usageFence:{$add:[{$ifNull:['$usageFence',0]},1]}}},
        {$unset:['planGeneration','authorityEventId','payloadHash','fence','commercialAuthority']}],
        {upsert:true,new:true,session,setDefaultsOnInsert:false,maxTimeMS:10000}).lean().exec();
      if(connection.models.MeasurementRuleActionableOperation&&await connection.model('MeasurementRuleActionableOperation')
        .exists({tenantId,state:'active'}).session(session))throw new ServiceUnavailableException('measurement_rule_actionable_pin_drain_required');
      return {completed:session.inTransaction()};
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
    if(!result?.completed)throw new ServiceUnavailableException('measurement_purge_commit_unconfirmed');
  }finally{await session.endSession();}
}
