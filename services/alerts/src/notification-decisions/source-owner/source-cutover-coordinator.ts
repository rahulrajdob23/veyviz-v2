import {ConflictException,ServiceUnavailableException} from '@nestjs/common';
import {Types,type ClientSession,type Connection,type Model} from 'mongoose';
import {z} from 'zod';
import {AlertTriageGenerationEntity} from '../../models/alert-triage.model';
import {AlertsIncidentJournalCursorEntity,AlertsIncidentJournalEntity} from '../../models/alerts-incident-journal.model';
import {DeliveryJobEntity} from '../../models/delivery-job.model';
import {AlertEntity} from '../../models/alert.model';
import type {NotificationService} from '../../notification.service';
import {ALERTS_OUTBOX_MODEL} from '../../workflow/alerts-outbox.store';
import {RESPONSE_POLICY_MODEL} from '../../response-policy/response-policy.store';
import {ruleEpisodeHash} from '../../dto/rule-episode.dto';
import {touchActiveAlertsTenant} from '../alerts-tenant-fence';
import {sourceControlPolicyId,SOURCE_CONTROL_KIND,SOURCE_DRAIN_KIND,LEGACY_ADMISSION_KIND,PendingSourceControlSchema,SourceControlSchema,SourceDrainReceiptSchema} from './notification-source-owner.contract';

const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
export const LEGACY_CUTOVER_INDEX='i4_legacy_cutover_status_v1';
export const LEGACY_CUTOVER_KEYS={tenantId:1,sourceDomain:1,'i4Reference.decisionKey':1,status:1,providerAcceptanceState:1,dryRun:1,_id:1} as const;
export const LEGACY_INVENTORY_INDEX='i4_legacy_alert_inventory_v1';
export const LEGACY_INVENTORY_KEYS={tenantId:1,_id:1} as const;
/** Private owner coordinator. Mount/authorization and release convergence are separate review gates. */
export class SourceCutoverCoordinator{
  private readonly records:Model<any>;private readonly jobs:Model<DeliveryJobEntity>;private readonly alerts:Model<AlertEntity>;
  constructor(private readonly connection:Connection,private readonly notification:NotificationService){this.records=connection.model(RESPONSE_POLICY_MODEL);this.jobs=connection.model(DeliveryJobEntity.name);this.alerts=connection.model(AlertEntity.name);}
  private key(tenantId:string){return {tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_CONTROL_KIND,key:'head'};}
  private async transaction<T>(tenantId:string,work:(session:ClientSession)=>Promise<T>){
    const session=await this.connection.startSession();try{
      const result=await session.withTransaction(async()=>{await touchActiveAlertsTenant(this.connection,session,tenantId);const value=await work(session);return {value,completed:session.inTransaction()};},
        {readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new ServiceUnavailableException('source_cutover_commit_unconfirmed');return result.value;
    }finally{await session.endSession();}
  }
  /** Both sender paths touch the same retained row as prepare/drain; no remote call in this transaction. */
  async legacyAdmissionInSession(session:ClientSession,tenantValue:unknown,mode:'enqueue'|'attempt'|'retry',eventId?:string){
    const tenantId=ref.parse(tenantValue);await touchActiveAlertsTenant(this.connection,session,tenantId);
    const workspace=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId}).session(session).lean().exec();
    const row=await this.records.findOne(this.key(tenantId)).session(session).lean().exec();
    if(workspace?.i4EverAdmitted!==true&&!row)return true;
    if(workspace?.i4EverAdmitted!==true||!row)return false;
    const pending=PendingSourceControlSchema.safeParse(row.data);
    if(pending.success){
      if(mode==='attempt')return true;
      if(mode==='enqueue'&&eventId){
        const admission=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:LEGACY_ADMISSION_KIND,key:eventId,'data.status':'pending'}).session(session).lean().exec();
        return !!admission&&(admission.data?.immutable?.unlinked===true||Number.isSafeInteger(admission.data?.immutable?.revision)&&admission.data.immutable.revision<=pending.data.throughJournalRevision);
      }
      return false;
    }
    return false; // Active or malformed cutover cannot admit a legacy send.
  }
  private async requireMarker(tenantId:string,session:ClientSession){
    const row=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId}).session(session).lean().exec();
    if(row?.i4EverAdmitted!==true)throw new ServiceUnavailableException('source_cutover_marker_unavailable');
  }
  private async verifyActiveReceipt(tenantId:string,active:z.infer<typeof SourceControlSchema>,session:ClientSession){
    const row=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_DRAIN_KIND,key:active.prepareId}).session(session).lean().exec();
    const receipt=SourceDrainReceiptSchema.safeParse(row?.data);
    return receipt.success&&receipt.data.tenantId===tenantId&&receipt.data.prepareId===active.prepareId&&
      receipt.data.writerGeneration===active.writerGeneration&&receipt.data.throughJournalRevision===active.throughJournalRevision&&ruleEpisodeHash(receipt.data)===active.drainReceiptHash;
  }
  async prepare(tenantValue:unknown,prepareValue:unknown){
    const tenantId=ref.parse(tenantValue),prepareId=ref.parse(prepareValue);await this.assertIndex();
    return this.transaction(tenantId,async session=>{
      const generations=this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);
      const workspace=await generations.findOne({tenantId}).session(session).lean().exec(),existing=await this.records.findOne(this.key(tenantId)).session(session).lean().exec();
      if(existing){const pending=PendingSourceControlSchema.safeParse(existing.data),active=SourceControlSchema.safeParse(existing.data);
        if(workspace?.i4EverAdmitted===true&&pending.success&&pending.data.prepareId===prepareId)return pending.data;
        if(workspace?.i4EverAdmitted===true&&active.success&&active.data.prepareId===prepareId){
          if(!await this.verifyActiveReceipt(tenantId,active.data,session))throw new ServiceUnavailableException('source_cutover_drain_unavailable');return active.data;
        }
        throw new ConflictException('source_cutover_already_admitted');}
      if(workspace?.i4EverAdmitted===true)throw new ServiceUnavailableException('source_cutover_control_missing');
      const cursor=await this.connection.model<AlertsIncidentJournalCursorEntity>(AlertsIncidentJournalCursorEntity.name).findOne({tenantId}).session(session).lean().exec();
      if(!cursor&&await this.connection.model<AlertsIncidentJournalEntity>(AlertsIncidentJournalEntity.name).exists({tenantId}).session(session))
        throw new ServiceUnavailableException('source_cutover_watermark_unavailable');
      const throughJournalRevision=cursor?.revision??0;if(!Number.isSafeInteger(throughJournalRevision)||throughJournalRevision<0)throw new ServiceUnavailableException('source_cutover_watermark_unavailable');
      const pending=PendingSourceControlSchema.parse({version:2,writerGeneration:1,throughJournalRevision,prepareId,scanComplete:false,status:'pending'});
      await generations.updateOne({tenantId},{$set:{i4EverAdmitted:true}},{session}).exec();
      await this.records.create([{...this.key(tenantId),data:pending}],{session});return pending;
    });
  }
  /** Verify real owner jobs or an explicit empty legacy plan; no caller-supplied success boolean. */
  async completeLegacyAdmission(tenantValue:unknown,eventValue:unknown){
    const tenantId=ref.parse(tenantValue),eventId=ref.parse(eventValue);
    return this.transaction(tenantId,async session=>{
      const key={tenantId,policyId:sourceControlPolicyId(tenantId),kind:LEGACY_ADMISSION_KIND,key:eventId};
      const row=await this.records.findOne(key).session(session).lean().exec();
      if(!row)return {status:'held' as const,reason:'legacy_admission_unavailable'};
      if(row.data?.status==='complete'||row.data?.status==='awaiting_jobs')return {status:row.data.status as 'complete'|'awaiting_jobs'};
      if(row.data?.status!=='pending')return {status:'held' as const,reason:'legacy_admission_unavailable'};
      const identity=row.data.immutable,alert=await this.alerts.findOne({tenantId,id:eventId,cameraId:identity?.registryId,
        ...(identity?.unlinked===true?{}:{incidentId:identity?.incidentId,incidentJournalRevision:identity?.revision})}).session(session).lean().exec();
      if(!alert||ruleEpisodeHash(alert.notifications??{})!==identity?.selectionHash)return {status:'held' as const,reason:'legacy_selection_unavailable'};
      const plan=this.notification.legacyDurablePlan(alert);if(!plan)return {status:'held' as const,reason:'legacy_plan_unavailable'};
      const jobIds:string[]=[];
      for(const target of plan){
        const matches=await this.jobs.find({tenantId,sourceDomain:'alerts',sourceId:eventId,channel:target.channel,
          recipientHash:target.recipientHash,provider:target.provider,i4Reference:null}).hint('delivery_job_tenant_source_recipient').limit(2).session(session).lean().exec();
        if(matches.length!==1)return {status:'held' as const,reason:'legacy_job_unavailable'};
        jobIds.push(String(matches[0]._id));
      }
      const status=jobIds.length?'awaiting_jobs':'complete';
      const changed=await this.records.updateOne({_id:row._id,'data.status':'pending','data.immutable':identity},
        {$set:{'data.status':status,'data.disposition':jobIds.length?'admitted':'suppressed','data.jobIds':jobIds}},{session}).exec();
      if(changed.matchedCount!==1)throw new ServiceUnavailableException('legacy_admission_changed');return {status};
    });
  }
  private async assertIndex(){const indexes=await this.jobs.collection.indexes();
    if(!indexes.some(index=>index.name===LEGACY_CUTOVER_INDEX&&JSON.stringify(index.key)===JSON.stringify(LEGACY_CUTOVER_KEYS)))
      throw new ServiceUnavailableException('source_cutover_index_unavailable');
    const alertIndexes=await this.alerts.collection.indexes();
    if(!alertIndexes.some(index=>index.name===LEGACY_INVENTORY_INDEX&&JSON.stringify(index.key)===JSON.stringify(LEGACY_INVENTORY_KEYS)))
      throw new ServiceUnavailableException('source_cutover_inventory_index_unavailable');}
  private async scanLegacyInventory(tenantId:string,row:any,pending:z.infer<typeof PendingSourceControlSchema>,session:ClientSession){
    if(pending.scanComplete)return {status:'complete' as const};
    const filter={tenantId,...(pending.scanAfter?{_id:{$gt:new Types.ObjectId(pending.scanAfter)}}:{})};
    const alerts=await this.alerts.find(filter).sort({_id:1}).hint(LEGACY_INVENTORY_INDEX).limit(100).session(session).lean().exec();
    for(const alert of alerts){
      const payload=alert.payload;
      if(payload&&typeof payload==='object'&&!Array.isArray(payload)&&Object.prototype.hasOwnProperty.call(payload,'measurementRuleCounts')){
        const outbox=this.connection.models[ALERTS_OUTBOX_MODEL];
        if(!alert.id||!outbox||!await outbox.exists({tenantId,eventType:'alerts.rule-count.materialized.v1',aggregateId:alert.id,
          'payload.detectionId':alert.id,'payload.historicalProjection':true,'payload.notificationEligible':false}).session(session))
          return {status:'held' as const,reason:'source_cutover_preinstrumented_ambiguous'};
        continue;
      }
      if(alert.ruleEpisodeOperation==='observe')continue;
      if(!alert.id||alert.i4SourceCapture)return {status:'held' as const,reason:'source_cutover_preinstrumented_ambiguous'};
      const admission=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:LEGACY_ADMISSION_KIND,key:alert.id}).session(session).lean().exec();
      const identity=admission?.data?.immutable;
      if(!identity||identity.eventId!==alert.id||identity.registryId!==alert.cameraId||identity.selectionHash!==ruleEpisodeHash(alert.notifications??{})||
        (identity.unlinked!==true&&(identity.incidentId!==alert.incidentId||identity.revision!==alert.incidentJournalRevision)))
        return {status:'held' as const,reason:'source_cutover_preinstrumented_ambiguous'};
    }
    const last=alerts.at(-1),next={...pending,...(last?{scanAfter:String(last._id)}:{}),scanComplete:alerts.length<100};
    const changed=await this.records.updateOne({_id:row._id,data:row.data},{$set:{data:next},$inc:{fence:1}},{session}).exec();
    if(changed.matchedCount!==1)throw new ServiceUnavailableException('source_cutover_control_changed');
    return {status:next.scanComplete?'complete' as const:'more' as const};
  }
  private async quiescent(tenantId:string,session:ClientSession){
    const scope={tenantId,policyId:sourceControlPolicyId(tenantId)};
    if(await this.records.exists({...scope,kind:LEGACY_ADMISSION_KIND,'data.status':'pending'}).hint('response_policy_held').session(session))return false;
    const waiting=await this.records.find({...scope,kind:LEGACY_ADMISSION_KIND,'data.status':'awaiting_jobs'}).sort({key:1}).hint('response_policy_held').limit(10).session(session).lean().exec();
    for(const admission of waiting){
      const ids=admission.data?.jobIds;if(!Array.isArray(ids)||ids.length<1||ids.length>200)return false;
      const proofs=[];
      for(const id of ids){const job=await this.jobs.findOne({_id:id,tenantId,sourceDomain:'alerts','i4Reference.decisionKey':null}).session(session).lean().exec();
        if(!job)return false;
        const terminal=job.status==='sent'&&(job.providerAcceptanceState==='accepted'||job.providerAcceptanceState==='not_started'&&job.dryRun===true)||
          ['failed','retry_dead'].includes(job.status)&&['rejected','not_started'].includes(job.providerAcceptanceState??'');
        if(!terminal)return false;proofs.push({id:String(job._id),status:job.status,acceptance:job.providerAcceptanceState,dryRun:job.dryRun===true});
      }
      const saved=await this.records.updateOne({_id:admission._id,'data.status':'awaiting_jobs','data.jobIds':ids},
        {$set:{'data.status':'complete','data.jobProofHash':ruleEpisodeHash(proofs),'data.completedAt':Date.now()}},{session}).exec();
      if(saved.matchedCount!==1)throw new ServiceUnavailableException('legacy_admission_changed');
    }
    if(waiting.length===10)return false; // bounded progress; caller repeats until the indexed page is empty
    const base={tenantId,sourceDomain:'alerts','i4Reference.decisionKey':null};
    if(await this.jobs.exists({...base,i4Reference:{$ne:null}}).hint(LEGACY_CUTOVER_INDEX).session(session))return false;
    for(const status of ['queued','sending','retry_scheduled'])
      if(await this.jobs.exists({...base,status}).hint(LEGACY_CUTOVER_INDEX).session(session))return false;
    // Only concrete terminal receipts are quiescent. Missing/malformed/indeterminate acceptance holds.
    if(await this.jobs.exists({...base,status:'sent',providerAcceptanceState:{$nin:['accepted','not_started']}}).hint(LEGACY_CUTOVER_INDEX).session(session))return false;
    if(await this.jobs.exists({...base,status:'sent',providerAcceptanceState:'not_started',dryRun:{$ne:true}}).hint(LEGACY_CUTOVER_INDEX).session(session))return false;
    for(const status of ['failed','retry_dead'])
      if(await this.jobs.exists({...base,status,providerAcceptanceState:{$nin:['rejected','not_started']}}).hint(LEGACY_CUTOVER_INDEX).session(session))return false;
    if(await this.jobs.exists({...base,status:{$nin:['queued','sending','sent','failed','retry_scheduled','retry_dead']}}).hint(LEGACY_CUTOVER_INDEX).session(session))return false;
    return true;
  }
  async pauseAndDrain(tenantValue:unknown,prepareValue:unknown){
    const tenantId=ref.parse(tenantValue),prepareId=ref.parse(prepareValue);await this.assertIndex();
    return this.transaction(tenantId,async session=>{
      await this.requireMarker(tenantId,session);
      const row=await this.records.findOne(this.key(tenantId)).session(session).lean().exec(),pending=PendingSourceControlSchema.safeParse(row?.data);
      if(!pending.success||pending.data.prepareId!==prepareId)throw new ServiceUnavailableException('source_cutover_pending_unavailable');
      const inventory=await this.scanLegacyInventory(tenantId,row,pending.data,session);
      if(inventory.status==='held')return inventory;
      if(inventory.status==='more')return {status:'held' as const,reason:'source_cutover_inventory_in_progress'};
      if(!await this.quiescent(tenantId,session))return {status:'held' as const,reason:'source_cutover_legacy_not_quiescent'};
      const key={tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_DRAIN_KIND,key:prepareId};
      const existing=await this.records.findOne(key).session(session).lean().exec();
      if(existing){const receipt=SourceDrainReceiptSchema.parse(existing.data);
        if(receipt.writerGeneration!==pending.data.writerGeneration||receipt.throughJournalRevision!==pending.data.throughJournalRevision)throw new ConflictException('source_cutover_drain_conflict');
        return {status:'drained' as const,receiptHash:ruleEpisodeHash(receipt)};}
      const receipt=SourceDrainReceiptSchema.parse({version:1,tenantId,prepareId,writerGeneration:pending.data.writerGeneration,
        throughJournalRevision:pending.data.throughJournalRevision,quiescedAt:Date.now()});
      await this.records.create([{...key,data:receipt}],{session});return {status:'drained' as const,receiptHash:ruleEpisodeHash(receipt)};
    });
  }
  async complete(tenantValue:unknown,prepareValue:unknown){
    const tenantId=ref.parse(tenantValue),prepareId=ref.parse(prepareValue);await this.assertIndex();
    return this.transaction(tenantId,async session=>{
      await this.requireMarker(tenantId,session);
      const row=await this.records.findOne(this.key(tenantId)).session(session).lean().exec(),active=SourceControlSchema.safeParse(row?.data);
      if(active.success&&active.data.prepareId===prepareId){
        const workspace=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId}).session(session).lean().exec();
        if(workspace?.i4EverAdmitted!==true||!await this.verifyActiveReceipt(tenantId,active.data,session))throw new ServiceUnavailableException('source_cutover_drain_unavailable');return active.data;
      }
      const pending=PendingSourceControlSchema.safeParse(row?.data);if(!pending.success||pending.data.prepareId!==prepareId||!pending.data.scanComplete)throw new ServiceUnavailableException('source_cutover_pending_unavailable');
      const drain=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_DRAIN_KIND,key:prepareId}).session(session).lean().exec();
      const receipt=SourceDrainReceiptSchema.safeParse(drain?.data);
      if(!receipt.success||receipt.data.tenantId!==tenantId||receipt.data.prepareId!==prepareId||receipt.data.writerGeneration!==pending.data.writerGeneration||
        receipt.data.throughJournalRevision!==pending.data.throughJournalRevision||!await this.quiescent(tenantId,session))
        throw new ServiceUnavailableException('source_cutover_drain_unavailable');
      const {scanAfter:_after,scanComplete:_complete,...identity}=pending.data;
      const next=SourceControlSchema.parse({...identity,status:'active',drainReceiptHash:ruleEpisodeHash(receipt.data)});
      const changed=await this.records.updateOne({_id:row._id,data:row.data},{$set:{data:next},$inc:{fence:1}},{session}).exec();
      if(changed.matchedCount!==1)throw new ServiceUnavailableException('source_cutover_control_changed');return next;
    });
  }
}

