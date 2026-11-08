import {ServiceUnavailableException} from '@nestjs/common';
import type {ClientSession,Connection} from 'mongoose';
import {AlertTriageGenerationEntity} from '../models/alert-triage.model';
import {assertWorkspaceActive} from '../services/alerts-workspace.store';

/** Contend on the same retained Alerts workspace row that purge tombstones. */
export async function touchActiveAlertsTenant(connection:Connection,session:ClientSession,tenantId:string,options?:{allowQuiescing?:boolean}){
  if(!session.inTransaction()||!connection.models[AlertTriageGenerationEntity.name])
    throw new ServiceUnavailableException('notification_tenant_fence_unavailable');
  const generations=connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);
  const row=await generations.findOneAndUpdate({tenantId},[{$set:{tenantId:{$literal:tenantId},
    generation:{$ifNull:['$generation',0]},concurrencyVersion:{$add:[{$ifNull:['$concurrencyVersion',0]},1]}}}],
    {upsert:true,new:true,session,setDefaultsOnInsert:false,maxTimeMS:10000}).lean().exec();
  if(!row)throw new ServiceUnavailableException('notification_tenant_fence_unavailable');
  assertWorkspaceActive(row,options);
}
