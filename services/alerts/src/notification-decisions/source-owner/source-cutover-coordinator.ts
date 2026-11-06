import {SourceLegacyGate} from './source-legacy-gate';
import type {ResponsePolicyRecord} from '../../response-policy/response-policy.store';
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
import {SourceReleaseStatusSchema} from './source-cutover-release.contract';

const historicalRecordSchema=z.object({value:z.record(z.unknown()),recordedAt:z.number().int().nonnegative().safe(),hash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
import {LEGACY_CUTOVER_INDEX,LEGACY_CUTOVER_KEYS,LEGACY_INVENTORY_INDEX,LEGACY_INVENTORY_KEYS} from './source-cutover-indexes';
export {LEGACY_CUTOVER_INDEX,LEGACY_CUTOVER_KEYS,LEGACY_INVENTORY_INDEX,LEGACY_INVENTORY_KEYS};
/** Private owner coordinator. Mount/authorization and release convergence are separate review gates. */
export class SourceCutoverCoordinator{
  private readonly records:Model<ResponsePolicyRecord>;private readonly jobs:Model<DeliveryJobEntity>;private readonly alerts:Model<AlertEntity>;
  constructor(private readonly connection:Connection,private readonly notification:NotificationService){this.records=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);this.jobs=connection.model<DeliveryJobEntity>(DeliveryJobEntity.name);this.alerts=connection.model<AlertEntity>(AlertEntity.name);}
  private key(tenantId:string){return {tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_CONTROL_KIND,key:'head'};}
  private async transaction<T>(tenantId:string,work:(session:ClientSession)=>Promise<T>){
    const session=await this.connection.startSession();try{
      const result=await session.withTransaction(async()=>{await touchActiveAlertsTenant(this.connection,session,tenantId);const value=await work(session);return {value,completed:session.inTransaction()};},
        {readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result?.completed)throw new ServiceUnavailableException('source_cutover_commit_unconfirmed');return result.value;
    }finally{await session.endSession();}
  }
  /** One read-only snapshot; no fence, mutation, or caller-supplied readiness. */
  async status(tenantValue:unknown,prepareValue:unknown){
    const tenantId=ref.parse(tenantValue),prepareId=ref.parse(prepareValue),session=await this.connection.startSession();
    try{
      const result=await session.withTransaction(async()=>{
        const workspace=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId}).session(session).lean().exec();
        const row=await this.records.findOne(this.key(tenantId)).session(session).lean().exec();
        const drain=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_DRAIN_KIND,key:prepareId}).session(session).lean().exec();
        const progress=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.historical-exclusion-progress',key:prepareId}).session(session).lean().exec();
        if(workspace?.purgedAt)return {status:'recovery_held' as const,reason:'workspace_unavailable' as const};
        if(workspace?.i4EverAdmitted!==true&&!row)return {status:'legacy_available' as const};
        if(workspace?.i4EverAdmitted!==true||!row)return {status:'recovery_held' as const,reason:'control_unavailable' as const};
        const pending=PendingSourceControlSchema.safeParse(row.data);
        if(pending.success){
          if(pending.data.prepareId!==prepareId)return {status:'recovery_held' as const,reason:'scope_mismatch' as const};
          return {status:'recovery_held' as const,reason:pending.data.attemptsPaused?'pending_paused' as const:'pending_unpaused' as const};
        }
        const active=SourceControlSchema.safeParse(row.data);
        if(!active.success)return {status:'recovery_held' as const,reason:'control_unavailable' as const};
        if(active.data.prepareId!==prepareId)return {status:'recovery_held' as const,reason:'scope_mismatch' as const};
        const receipt=SourceDrainReceiptSchema.safeParse(drain?.data);
        if(!receipt.success||receipt.data.tenantId!==tenantId||receipt.data.prepareId!==prepareId||receipt.data.writerGeneration!==active.data.writerGeneration||
          receipt.data.throughJournalRevision!==active.data.throughJournalRevision||ruleEpisodeHash(receipt.data)!==active.data.drainReceiptHash)
          return {status:'recovery_held' as const,reason:'receipt_unavailable' as const};
        if(progress?.data?.mode!=='paused_historical_v1'||progress.data.complete!==true)return {status:'recovery_held' as const,reason:'history_unavailable' as const};
        return {status:'active' as const,prepareId:active.data.prepareId,writerGeneration:active.data.writerGeneration,
          throughJournalRevision:active.data.throughJournalRevision,drainReceiptHash:active.data.drainReceiptHash};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      return SourceReleaseStatusSchema.parse(result);
    }finally{await session.endSession();}
  }
  /** Both sender paths touch the same retained row as prepare/drain; no remote call in this transaction. */
  legacyAdmissionInSession(session:ClientSession,tenantValue:unknown,mode:'enqueue'|'attempt'|'retry',eventId?:string){
    return new SourceLegacyGate(this.connection).legacyAdmissionInSession(session,ref.parse(tenantValue),mode,eventId);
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
  async prepare(tenantValue:unknown,prepareValue:unknown,pauseAttempts=false){
    const tenantId=ref.parse(tenantValue),prepareId=ref.parse(prepareValue);await this.assertIndex();
    const result=await this.transaction(tenantId,async session=>{
      const generations=this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);
      const workspace=await generations.findOne({tenantId}).session(session).lean().exec(),existing=await this.records.findOne(this.key(tenantId)).session(session).lean().exec();
      if(existing){const pending=PendingSourceControlSchema.safeParse(existing.data),active=SourceControlSchema.safeParse(existing.data);
        if(workspace?.i4EverAdmitted===true&&pending.success&&pending.data.prepareId===prepareId){
          if(pauseAttempts)this.requireReleaseMode(pending.data);return pending.data;
        }
        if(workspace?.i4EverAdmitted===true&&active.success&&active.data.prepareId===prepareId){
          if(pauseAttempts)await this.requireReleaseHistory(tenantId,prepareId,session);
          if(!await this.verifyActiveReceipt(tenantId,active.data,session))throw new ServiceUnavailableException('source_cutover_drain_unavailable');return active.data;
        }
        throw new ConflictException('source_cutover_already_admitted');}
      if(workspace?.i4EverAdmitted===true)throw new ServiceUnavailableException('source_cutover_control_missing');
      if(pauseAttempts&&!await this.quiescent(tenantId,session))return null;
      const cursor=await this.connection.model<AlertsIncidentJournalCursorEntity>(AlertsIncidentJournalCursorEntity.name).findOne({tenantId}).session(session).lean().exec();
      if(!cursor&&await this.connection.model<AlertsIncidentJournalEntity>(AlertsIncidentJournalEntity.name).exists({tenantId}).session(session))
        throw new ServiceUnavailableException('source_cutover_watermark_unavailable');
      const throughJournalRevision=cursor?.revision??0;if(!Number.isSafeInteger(throughJournalRevision)||throughJournalRevision<0)throw new ServiceUnavailableException('source_cutover_watermark_unavailable');
      const last=pauseAttempts?await this.alerts.findOne({tenantId}).sort({_id:-1}).hint(LEGACY_INVENTORY_INDEX).session(session).lean().exec():null;
      const pending=PendingSourceControlSchema.parse({version:2,writerGeneration:1,throughJournalRevision,prepareId,scanComplete:false,status:'pending',
        ...(pauseAttempts?{attemptsPaused:true,legacyAlertCut:{through:last?String(last._id):null}}:{})});
      await generations.updateOne({tenantId},{$set:{i4EverAdmitted:true}},{session}).exec();
      await this.records.create([{...this.key(tenantId),data:pending}],{session});return pending;
    });
    // Commit bounded terminal-job proofs even while SOURCE admission remains held.
    if(!result)throw new ServiceUnavailableException('source_cutover_legacy_not_quiescent');
    return result;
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
  private alertIdentity(alert:AlertEntity&{_id:unknown}){
    return ruleEpisodeHash({id:alert.id,mongoId:String(alert._id),tenantId:alert.tenantId,cameraId:alert.cameraId,
      incidentId:alert.incidentId??null,revision:alert.incidentJournalRevision??null,type:alert.type,severity:alert.severity,ts:alert.ts,
      notifications:alert.notifications??{},payloadHash:ruleEpisodeHash(alert.payload??null),ruleEpisodeOperation:alert.ruleEpisodeOperation??null});
  }
  private async historicalJobs(tenantId:string,eventId:string,session:ClientSession){
    const jobs=await this.jobs.find({tenantId,sourceDomain:'alerts',sourceId:eventId}).sort({_id:1}).limit(201).session(session).lean().exec();
    if(jobs.length>200)return null;
    for(const job of jobs){
      if(job.i4Reference)return null;
      const terminal=job.status==='sent'&&(job.providerAcceptanceState==='accepted'||job.providerAcceptanceState==='not_started'&&job.dryRun===true)||
        ['failed','retry_dead'].includes(job.status)&&['rejected','not_started'].includes(job.providerAcceptanceState??'');
      if(!terminal)return null;
    }
    return jobs.map(job=>({id:String(job._id),status:job.status,acceptance:job.providerAcceptanceState,dryRun:job.dryRun===true,
      recipientHash:job.recipientHash,channel:job.channel,provider:job.provider}));
  }
  private async historicalValue(tenantId:string,pending:z.infer<typeof PendingSourceControlSchema>,alert:AlertEntity&{_id:unknown},session:ClientSession){
    const cut=pending.legacyAlertCut?.through;
    if(!pending.attemptsPaused||!cut||String(alert._id)>cut||!alert.id||alert.i4SourceCapture||
      alert.incidentJournalRevision!==undefined&&(!Number.isSafeInteger(alert.incidentJournalRevision)||alert.incidentJournalRevision!<1||alert.incidentJournalRevision!>pending.throughJournalRevision))return null;
    const jobs=await this.historicalJobs(tenantId,alert.id,session);if(!jobs)return null;
    return {version:1,tenantId,prepareId:pending.prepareId,writerGeneration:pending.writerGeneration,watermark:pending.throughJournalRevision,
      legacyAlertCut:cut,eventId:alert.id,alertIdentityHash:this.alertIdentity(alert),jobProofs:jobs,disposition:'historical_only'};
  }
  private async historicalValid(tenantId:string,pending:z.infer<typeof PendingSourceControlSchema>,alert:AlertEntity&{_id:unknown},session:ClientSession){
    const row=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.historical-exclusion',key:alert.id}).session(session).lean().exec();
    if(!row)return false;const parsed=historicalRecordSchema.safeParse(row.data);if(!parsed.success)return false;
    const value=await this.historicalValue(tenantId,pending,alert,session),data=parsed.data;
    return !!value&&data.hash===ruleEpisodeHash([data.value,data.recordedAt])&&ruleEpisodeHash(data.value)===ruleEpisodeHash(value);
  }
  /** Audited historical exclusion only: never creates SOURCE, admission, job or provider work. */
  async recordHistoricalBaseline(tenantValue:unknown,prepareValue:unknown){
    const tenantId=ref.parse(tenantValue),prepareId=ref.parse(prepareValue);await this.assertIndex();
    return this.transaction(tenantId,async session=>{
      await this.requireMarker(tenantId,session);
      const control=await this.records.findOne(this.key(tenantId)).session(session).lean().exec(),parsed=PendingSourceControlSchema.safeParse(control?.data);
      if(!control||!parsed.success||parsed.data.prepareId!==prepareId||parsed.data.attemptsPaused!==true||!parsed.data.legacyAlertCut)
        throw new ServiceUnavailableException('source_cutover_release_baseline_required');
      const pending=parsed.data;if(!await this.quiescent(tenantId,session))return {status:'held' as const,reason:'source_cutover_legacy_not_quiescent'};
      const touched=await this.records.updateOne({_id:control._id,data:control.data},{$inc:{fence:1}},{session});if(touched.matchedCount!==1)throw new ConflictException('source_cutover_control_changed');
      const progressScope={tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.historical-exclusion-progress',key:prepareId};
      const progress=await this.records.findOne(progressScope).session(session).lean().exec(),after=progress?.data?.after;
      if(progress&&progress.data?.mode!=='paused_historical_v1')throw new ConflictException('source_cutover_baseline_progress_invalid');
      if(progress?.data?.complete===true)return {status:'complete' as const};
      if(after!==undefined&&!/^[a-f0-9]{24}$/.test(String(after)))throw new ServiceUnavailableException('source_cutover_baseline_progress_invalid');
      const through=pending.legacyAlertCut?.through;if(through===undefined)throw new ServiceUnavailableException('source_cutover_release_baseline_required');
      const alerts=through?await this.alerts.find({tenantId,_id:{$lte:new Types.ObjectId(through),...(after?{$gt:new Types.ObjectId(String(after))}:{})}}).sort({_id:1}).hint(LEGACY_INVENTORY_INDEX).limit(100).session(session).lean().exec():[];
      for(const alert of alerts){
        if(alert.ruleEpisodeOperation==='observe'||alert.i4SourceCapture)continue;
        if(await this.records.exists({tenantId,policyId:sourceControlPolicyId(tenantId),kind:LEGACY_ADMISSION_KIND,key:alert.id}).session(session))continue;
        if(alert.payload&&typeof alert.payload==='object'&&Object.prototype.hasOwnProperty.call(alert.payload,'measurementRuleCounts'))continue;
        const value=await this.historicalValue(tenantId,pending,alert,session);if(!value)return {status:'held' as const,reason:'source_cutover_historical_proof_unavailable'};
        const scope={tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.historical-exclusion',key:alert.id};
        const existing=await this.records.findOne(scope).session(session).lean().exec();
        if(existing){if(!await this.historicalValid(tenantId,pending,alert,session))throw new ConflictException('source_cutover_history_changed');}
        else{const recordedAt=Date.now();await this.records.create([{...scope,data:{value,recordedAt,hash:ruleEpisodeHash([value,recordedAt])}}],{session});}
      }
      const complete=alerts.length<100,last=alerts.at(-1);
      await this.records.updateOne(progressScope,{$set:{data:{mode:'paused_historical_v1',...(last?{after:String(last._id)}:after?{after}:{}),complete}}},{upsert:true,session});
      return {status:complete?'complete' as const:'more' as const};
    });
  }
  private requireReleaseMode(pending:z.infer<typeof PendingSourceControlSchema>){
    if(pending.attemptsPaused!==true||!pending.legacyAlertCut)throw new ServiceUnavailableException('source_cutover_release_mode_required');
  }
  private async requireReleaseHistory(tenantId:string,prepareId:string,session:ClientSession){
    const row=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'i4.historical-exclusion-progress',key:prepareId}).session(session).lean().exec();
    if(row?.data?.mode!=='paused_historical_v1'||row.data.complete!==true)throw new ServiceUnavailableException('source_cutover_release_mode_required');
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
      if(await this.historicalValid(tenantId,pending,alert,session))continue;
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
  async pauseAndDrain(tenantValue:unknown,prepareValue:unknown,releaseMode=false){
    const tenantId=ref.parse(tenantValue),prepareId=ref.parse(prepareValue);await this.assertIndex();
    return this.transaction(tenantId,async session=>{
      await this.requireMarker(tenantId,session);
      const row=await this.records.findOne(this.key(tenantId)).session(session).lean().exec(),pending=PendingSourceControlSchema.safeParse(row?.data);
      if(!pending.success||pending.data.prepareId!==prepareId)throw new ServiceUnavailableException('source_cutover_pending_unavailable');
      if(releaseMode){this.requireReleaseMode(pending.data);await this.requireReleaseHistory(tenantId,prepareId,session);}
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
  async complete(tenantValue:unknown,prepareValue:unknown,releaseMode=false){
    const tenantId=ref.parse(tenantValue),prepareId=ref.parse(prepareValue);await this.assertIndex();
    return this.transaction(tenantId,async session=>{
      await this.requireMarker(tenantId,session);
      const row=await this.records.findOne(this.key(tenantId)).session(session).lean().exec(),active=SourceControlSchema.safeParse(row?.data);
      if(active.success&&active.data.prepareId===prepareId){
        if(releaseMode)await this.requireReleaseHistory(tenantId,prepareId,session);
        const workspace=await this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name).findOne({tenantId}).session(session).lean().exec();
        if(workspace?.i4EverAdmitted!==true||!await this.verifyActiveReceipt(tenantId,active.data,session))throw new ServiceUnavailableException('source_cutover_drain_unavailable');return active.data;
      }
      const pending=PendingSourceControlSchema.safeParse(row?.data);
      if(releaseMode&&pending.success)this.requireReleaseMode(pending.data);
      if(!row||!pending.success||pending.data.prepareId!==prepareId||!pending.data.scanComplete)throw new ServiceUnavailableException('source_cutover_pending_unavailable');
      if(releaseMode)await this.requireReleaseHistory(tenantId,prepareId,session);
      const drain=await this.records.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:SOURCE_DRAIN_KIND,key:prepareId}).session(session).lean().exec();
      const receipt=SourceDrainReceiptSchema.safeParse(drain?.data);
      if(!receipt.success||receipt.data.tenantId!==tenantId||receipt.data.prepareId!==prepareId||receipt.data.writerGeneration!==pending.data.writerGeneration||
        receipt.data.throughJournalRevision!==pending.data.throughJournalRevision||!await this.quiescent(tenantId,session))
        throw new ServiceUnavailableException('source_cutover_drain_unavailable');
      const {scanAfter:_after,scanComplete:_complete,attemptsPaused:_paused,legacyAlertCut:_legacy,...identity}=pending.data;
      const next=SourceControlSchema.parse({...identity,status:'active',drainReceiptHash:ruleEpisodeHash(receipt.data)});
      const changed=await this.records.updateOne({_id:row._id,data:row.data},{$set:{data:next},$inc:{fence:1}},{session}).exec();
      if(changed.matchedCount!==1)throw new ServiceUnavailableException('source_cutover_control_changed');return next;
    });
  }
}

