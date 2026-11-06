import {z} from 'zod';
import type {ClientSession,Connection,Model} from 'mongoose';
import {ServiceUnavailableException} from '@nestjs/common';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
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
const admissionBody=z.object({version:z.literal(1),tenantId:ref,admissionId:ref,generation:positive,mode:z.literal('canonical_detection_rows_v1'),
  cohort:CountReaderCohortSchema,qualification:reference,installedSmoke:reference,source,issuedAt:integer}).strict();
export const CountReaderAdmissionSchema=admissionBody.extend({bodyHash:hash}).strict().refine(value=>{
  const {bodyHash,...body}=value;return ruleEpisodeHash(body)===bodyHash;});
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
  async admit(raw:unknown,context:unknown){
    const input=CountReaderAdmissionSchema.parse(raw);if(!this.release)throw unavailable();const capability=await this.release.prepare(input,context);
    return this.release.withPrepared(capability,()=>this.transact(input.tenantId,async session=>{
      if(!await this.release!.assertInSession(session,capability,input)||!await this.release!.currentCohortInSession(session,input.tenantId,input.cohort))throw unavailable();
      await this.sourceInSession(session,input);const scope=this.scope(input.tenantId),key={...scope,kind:'d4.reader-admission',key:input.admissionId};
      const previous=await this.rows.findOne(key).session(session).lean().exec(),headRow=await this.rows.findOne({...scope,kind:'d4.reader-head',key:'head'}).session(session).lean().exec();
      const head=headRow?headSchema.parse(headRow.data):null;
      if(previous){if(ruleEpisodeHash(previous.data)!==ruleEpisodeHash(input)||!head||head.status!=='active'||head.generation!==input.generation||head.admissionId!==input.admissionId||head.admissionHash!==input.bodyHash)throw unavailable();return {status:'duplicate' as const};}
      if(input.generation!==(head?.generation??0)+1)throw unavailable();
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
      if(admission.tenantId!==scope.tenantId||admission.generation!==head.generation||admission.bodyHash!==head.admissionHash||ruleEpisodeHash(admission.cohort)!==head.cohortHash||
        !await this.release.currentCohortInSession(session,scope.tenantId,admission.cohort))return false;
    await this.sourceInSession(session,admission);const touched=await this.rows.updateOne({_id:row!._id,data:row!.data},{$inc:{fence:1}},{session});return touched.matchedCount===1;
  }
}
