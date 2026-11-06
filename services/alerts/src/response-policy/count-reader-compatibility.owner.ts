import {z} from 'zod';
import type {ClientSession,Connection,Model} from 'mongoose';
import {ServiceUnavailableException} from '@nestjs/common';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {AlertIncidentEntity} from '../models/alert-incident.model';
import {AlertEntity} from '../models/alert.model';
import {AlertTriageGenerationEntity} from '../models/alert-triage.model';
import {assertWorkspaceActive} from '../services/alerts-workspace.store';
import {touchActiveAlertsTenant} from '../notification-decisions/alerts-tenant-fence';
import {SourceControlSchema,SourceDrainReceiptSchema,SOURCE_CONTROL_KIND,SOURCE_DRAIN_KIND,sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import type {CountScope} from '../measurement-rule-counts/measurement-rule-counts.contract';
const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
const hash=z.string().regex(/^[a-f0-9]{64}$/),digest=z.string().regex(/^sha256:[a-f0-9]{64}$/),positive=z.number().int().positive().safe(),integer=z.number().int().nonnegative().safe();
const images=z.object({'alerts-service':digest,'analytics-service':digest,'topology-service':digest,'api-gateway':digest,web:digest,
  'redis-publisher-lifecycle-service':digest,'device-identity-service':digest,signaling:digest,'tenancy-service':digest,'iam-service':digest}).strict();
export const CountReaderCohortSchema=z.object({cohortId:hash,sourceRevision:z.string().regex(/^[a-f0-9]{40}$/),helmRevision:positive,
  images,chartDigest:digest,valuesHash:hash}).strict().refine(value=>{const {cohortId,...body}=value;return ruleEpisodeHash(body)===cohortId;});
const reference=z.object({ref,hash}).strict();
const source=z.object({prepareId:ref,writerGeneration:positive,throughJournalRevision:integer,drainReceiptHash:hash}).strict();
const commonAdmission={version:z.literal(1),tenantId:ref,admissionId:ref,generation:positive,cohort:CountReaderCohortSchema,qualification:reference,source,issuedAt:integer};
const controlledEvidence=z.object({version:z.literal(1),kind:z.literal('installed_reader_capability_qualification'),reference,tenantId:ref,
  registryIds:z.array(ref).min(1).max(2).refine(ids=>new Set(ids).size===ids.length&&ids.every((id,i)=>i===0||ids[i-1]<id))}).strict();
const legacyAdmission=z.object({...commonAdmission,mode:z.literal('canonical_detection_rows_v1'),installedSmoke:reference,bodyHash:hash}).strict();
const controlledAdmission=z.object({...commonAdmission,mode:z.literal('controlled_detection_rows_v1'),capabilityQualification:controlledEvidence,bodyHash:hash}).strict();
export const CountReaderAdmissionSchema=z.discriminatedUnion('mode',[legacyAdmission,controlledAdmission]).refine(value=>{
  const {bodyHash,...body}=value;return ruleEpisodeHash(body)===bodyHash&&(value.mode!=='controlled_detection_rows_v1'||value.capabilityQualification.tenantId===value.tenantId);});
export type CountReaderAdmission=z.infer<typeof CountReaderAdmissionSchema>;
export const CountReaderRevokeSchema=z.object({version:z.literal(1),tenantId:ref,commandId:ref,expectedGeneration:positive,
  admissionId:ref,admissionHash:hash}).strict();
export type CountReaderRevoke=z.infer<typeof CountReaderRevokeSchema>;
const headSchema=z.object({generation:positive,status:z.enum(['active','revoked']),admissionId:ref,admissionHash:hash,cohortHash:hash}).strict();
/** Root supplies actual installed-cohort and release-record verification, never a caller boolean. */
export interface CountReaderReleaseAuthority{
  prepare(input:CountReaderAdmission|CountReaderRevoke,context:unknown):Promise<unknown>;
  withPrepared<T>(proof:unknown,work:()=>Promise<T>):Promise<T>;
  assertInSession(session:ClientSession,proof:unknown,input:CountReaderAdmission|CountReaderRevoke):Promise<boolean>;
  currentCohortInSession(session:ClientSession,tenantId:string,cohort:z.infer<typeof CountReaderCohortSchema>):Promise<boolean>;
}
const unavailable=()=>new ServiceUnavailableException('count_reader_compatibility_unavailable');
/** Private owner; local head, SOURCE cut and release authority contend in the same Alerts transaction. */
export class CountReaderCompatibilityOwner{
  private readonly rows:Model<ResponsePolicyRecord>;
  constructor(private readonly connection:Connection,private readonly release?:CountReaderReleaseAuthority){this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  private scope(tenantId:string){return {tenantId,policyId:sourceControlPolicyId(tenantId)};}
  private async sourceInSession(session:ClientSession,admission:CountReaderAdmission){
    const scope=this.scope(admission.tenantId),controlRow=await this.rows.findOne({...scope,kind:SOURCE_CONTROL_KIND,key:'head'}).session(session).lean().exec();
    const control=SourceControlSchema.safeParse(controlRow?.data),drainRow=await this.rows.findOne({...scope,kind:SOURCE_DRAIN_KIND,key:admission.source.prepareId}).session(session).lean().exec();
    const drain=SourceDrainReceiptSchema.safeParse(drainRow?.data);
    if(!control.success||!drain.success||control.data.prepareId!==admission.source.prepareId||control.data.writerGeneration!==admission.source.writerGeneration||
      control.data.throughJournalRevision!==admission.source.throughJournalRevision||control.data.drainReceiptHash!==admission.source.drainReceiptHash||
      drain.data.tenantId!==admission.tenantId||drain.data.prepareId!==admission.source.prepareId||drain.data.writerGeneration!==admission.source.writerGeneration||
      drain.data.throughJournalRevision!==admission.source.throughJournalRevision||ruleEpisodeHash(drain.data)!==admission.source.drainReceiptHash)throw unavailable();
    const changed=await this.rows.updateOne({_id:controlRow!._id,data:controlRow!.data},{$inc:{fence:1}},{session});if(changed.matchedCount!==1)throw unavailable();
  }
  private async transact<T>(tenantId:string,work:(session:ClientSession)=>Promise<T>){const session=await this.connection.startSession();try{
    const result=await session.withTransaction(async()=>{await touchActiveAlertsTenant(this.connection,session,tenantId);return {value:await work(session),active:session.inTransaction()};},
      {readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});if(!result?.active)throw unavailable();return result.value;
  }finally{await session.endSession();}}
  /** Read-only installed owner capability; no canonical row, admission or physical observation is created. */
  async capability(scope:{tenantId:string;registryIds:string[]},prepareId:string){
    const incident=this.connection.models[AlertIncidentEntity.name],alert=this.connection.models[AlertEntity.name],registeredGenerations=this.connection.models[AlertTriageGenerationEntity.name];
    if(!incident?.schema.path('sourceAssociationMode')||!alert?.schema.path('id')||!alert.schema.path('cameraId')||!registeredGenerations)throw unavailable();
    const generations=this.connection.model<AlertTriageGenerationEntity>(AlertTriageGenerationEntity.name);
    const session=await this.connection.startSession();try{
      const result=await session.withTransaction(async()=>{
        const tenant=await generations.findOne({tenantId:scope.tenantId}).session(session).lean().exec();if(!tenant||tenant.i4EverAdmitted!==true)throw unavailable();assertWorkspaceActive(tenant);
        const partition=this.scope(scope.tenantId),row=await this.rows.findOne({...partition,kind:SOURCE_CONTROL_KIND,key:'head'}).session(session).lean().exec();
        const control=SourceControlSchema.safeParse(row?.data);if(!control.success||control.data.prepareId!==prepareId)throw unavailable();
        const dr=await this.rows.findOne({...partition,kind:SOURCE_DRAIN_KIND,key:prepareId}).session(session).lean().exec(),drain=SourceDrainReceiptSchema.safeParse(dr?.data);
        if(!drain.success||drain.data.tenantId!==scope.tenantId||drain.data.prepareId!==prepareId||drain.data.writerGeneration!==control.data.writerGeneration||drain.data.throughJournalRevision!==control.data.throughJournalRevision||ruleEpisodeHash(drain.data)!==control.data.drainReceiptHash)throw unavailable();
        const history=await this.rows.findOne({...partition,kind:'i4.historical-exclusion-progress',key:prepareId}).session(session).lean().exec();
        if(history?.data?.mode!=='paused_historical_v1'||history.data.complete!==true)throw unavailable();
        const headRow=await this.rows.findOne({...partition,kind:'d4.reader-head',key:'head'}).session(session).lean().exec(),installedRow=await this.rows.findOne({...partition,kind:'d4.reader-installed-cohort',key:'head'}).session(session).lean().exec();
        if(!!headRow!==!!installedRow)throw unavailable();let headStatus:'absent'|'revoked'='absent';
        if(headRow&&installedRow){const head=headSchema.safeParse(headRow.data),installed=installedRow.data as {status?:unknown;generation?:unknown;admissionId?:unknown;admissionHash?:unknown};
          if(!head.success||head.data.status!=='revoked'||installed.status!=='revoked'||installed.generation!==head.data.generation||installed.admissionId!==head.data.admissionId||installed.admissionHash!==head.data.admissionHash)throw unavailable();headStatus='revoked';}
        const ownerEvidenceHash=ruleEpisodeHash({version:1,tenantId:scope.tenantId,registryIds:scope.registryIds,incidentAssociationField:'sourceAssociationMode',alertIdField:'id',alertCameraField:'cameraId',headStatus});
        return {version:1 as const,kind:'d4-installed-reader-capability-v1' as const,tenantId:scope.tenantId,registryIds:scope.registryIds,ownerEvidenceHash,sourceEvidenceHash:ruleEpisodeHash({control:control.data,drain:drain.data,history:history.data}),materializerOutcome:'held' as const};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});if(!result)throw unavailable();return result;
    }finally{await session.endSession();}
  }
  async admit(raw:unknown,context:unknown){
    const input=CountReaderAdmissionSchema.parse(raw);if(!this.release)throw unavailable();const capability=await this.release.prepare(input,context);
    return this.release.withPrepared(capability,()=>this.transact(input.tenantId,async session=>{
      if(!await this.release!.assertInSession(session,capability,input)||!await this.release!.currentCohortInSession(session,input.tenantId,input.cohort))throw unavailable();
      await this.sourceInSession(session,input);const scope=this.scope(input.tenantId),key={...scope,kind:'d4.reader-admission',key:input.admissionId};
      const previous=await this.rows.findOne(key).session(session).lean().exec(),headRow=await this.rows.findOne({...scope,kind:'d4.reader-head',key:'head'}).session(session).lean().exec();
      const head=headRow?headSchema.parse(headRow.data):null;
      if(previous){if(ruleEpisodeHash(previous.data)!==ruleEpisodeHash(input)||!head||head.status!=='active'||head.generation!==input.generation||head.admissionId!==input.admissionId||head.admissionHash!==input.bodyHash)throw unavailable();return {status:'duplicate' as const};}
      if(head&&head.status!=='revoked')throw unavailable();if(input.generation!==(head?.generation??0)+1)throw unavailable();
      await this.rows.create([{...key,data:input}],{session});
      const next={generation:input.generation,status:'active',admissionId:input.admissionId,admissionHash:input.bodyHash,cohortHash:ruleEpisodeHash(input.cohort)};
      const changed=await this.rows.updateOne({...scope,kind:'d4.reader-head',key:'head',...(headRow?{_id:headRow._id,data:headRow.data}:{})},
        {$set:{data:next},$inc:{fence:1}},{upsert:!headRow,session});if(changed.matchedCount+changed.upsertedCount!==1)throw unavailable();return {status:'admitted' as const};
    }));
  }
  async revoke(raw:unknown,context:unknown){
    const input=CountReaderRevokeSchema.parse(raw);if(!this.release)throw unavailable();const capability=await this.release.prepare(input,context);
    return this.release.withPrepared(capability,()=>this.transact(input.tenantId,async session=>{
      if(!await this.release!.assertInSession(session,capability,input))throw unavailable();const scope=this.scope(input.tenantId),headRow=await this.rows.findOne({...scope,kind:'d4.reader-head',key:'head'}).session(session).lean().exec();
      const head=headSchema.parse(headRow?.data),old=await this.rows.findOne({...scope,kind:'d4.reader-revocation',key:input.commandId}).session(session).lean().exec();
      if(old){if(ruleEpisodeHash(old.data)!==ruleEpisodeHash({...input,nextGeneration:input.expectedGeneration+1})||head.status!=='revoked'||head.generation!==input.expectedGeneration+1||head.admissionId!==input.admissionId||head.admissionHash!==input.admissionHash)throw unavailable();return {status:'duplicate' as const};}
      if(head.status!=='active'||head.generation!==input.expectedGeneration||head.admissionId!==input.admissionId||head.admissionHash!==input.admissionHash||head.generation>=Number.MAX_SAFE_INTEGER)throw unavailable();
      const record=await this.rows.findOne({...scope,kind:'d4.reader-admission',key:head.admissionId}).session(session).lean().exec(),admission=CountReaderAdmissionSchema.parse(record?.data);
      await this.sourceInSession(session,admission);const receipt={...input,nextGeneration:head.generation+1};
      await this.rows.create([{...scope,kind:'d4.reader-revocation',key:input.commandId,data:receipt}],{session});
      const changed=await this.rows.updateOne({_id:headRow!._id,data:headRow!.data},{$set:{data:{...head,generation:head.generation+1,status:'revoked'}},$inc:{fence:1}},{session});
      if(changed.matchedCount!==1)throw unavailable();return {status:'revoked' as const};
    }));
  }
  async assertInSession(session:ClientSession,scope:CountScope){
    if(!this.release||!session.inTransaction())return false;
    await touchActiveAlertsTenant(this.connection,session,scope.tenantId);const tenant=this.scope(scope.tenantId),row=await this.rows.findOne({...tenant,kind:'d4.reader-head',key:'head'}).session(session).lean().exec(),head=headSchema.parse(row?.data);
      if(head.status!=='active')return false;
      const saved=await this.rows.findOne({...tenant,kind:'d4.reader-admission',key:head.admissionId}).session(session).lean().exec(),admission=CountReaderAdmissionSchema.parse(saved?.data);
      if(admission.mode==='controlled_detection_rows_v1'&&!admission.capabilityQualification.registryIds.includes(scope.registryId))return false;
      if(admission.tenantId!==scope.tenantId||admission.generation!==head.generation||admission.bodyHash!==head.admissionHash||ruleEpisodeHash(admission.cohort)!==head.cohortHash||
        !await this.release.currentCohortInSession(session,scope.tenantId,admission.cohort))return false;
    await this.sourceInSession(session,admission);const touched=await this.rows.updateOne({_id:row!._id,data:row!.data},{$inc:{fence:1}},{session});return touched.matchedCount===1;
  }
}
