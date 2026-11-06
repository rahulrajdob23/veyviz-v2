import {ForbiddenException} from '@nestjs/common';
import type {ClientSession,Connection,Model} from 'mongoose';
import {z} from 'zod';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from './response-policy.store';
import {sourceControlPolicyId} from '../notification-decisions/source-owner/notification-source-owner.contract';
import {CountReaderAdmissionSchema,CountReaderCohortSchema,CountReaderRevokeSchema,
  type CountReaderAdmission,type CountReaderRevoke,type CountReaderReleaseAuthority} from './count-reader-compatibility.owner';

const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
export const CountReaderReleaseRequestSchema=z.object({version:z.literal(1),tenantId:ref,permitId:z.string().uuid(),
  admissionId:ref,generation:z.number().int().positive().safe(),action:z.enum(['admit','revoke']),commandId:ref.optional()}).strict()
  .refine(value=>value.action==='revoke'?!!value.commandId:value.commandId===undefined);
const evidenceReference=z.object({ref,hash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const CountReaderCapabilityScopeSchema=z.object({tenantId:ref,registryIds:z.array(ref).min(1).max(2).refine(ids=>new Set(ids).size===ids.length&&ids.every((id,i)=>i===0||ids[i-1]<id))}).strict();
/** C is the verified reader cohort; S is its permit-only successor, not a new cohort. */
const continuityFields={cohortId:z.string().regex(/^[a-f0-9]{64}$/),
  predecessor:z.object({helmRevision:z.number().int().positive().safe(),sourceRevision:z.string().regex(/^[a-f0-9]{40}$/)}).strict(),
  successor:z.object({helmRevision:z.number().int().positive().safe(),sourceRevision:z.string().regex(/^[a-f0-9]{40}$/)}).strict(),
  permitId:z.string().uuid(),tenantId:ref,admissionId:ref,generation:z.number().int().positive().safe(),qualification:evidenceReference};
export const CountReaderContinuitySchema=z.discriminatedUnion('version',[
  z.object({...continuityFields,version:z.literal(1),installedSmoke:evidenceReference}).strict(),
  z.object({...continuityFields,version:z.literal(2),capabilityQualification:evidenceReference}).strict(),
]);
const base={version:z.literal(1),permitId:z.string().uuid(),expiresAt:z.number().int().positive().safe()};
export const CountReaderReleasePermitSchema=z.discriminatedUnion('action',[
  z.object({...base,action:z.literal('admit'),admission:CountReaderAdmissionSchema,continuity:CountReaderContinuitySchema}).strict(),
  z.object({...base,action:z.literal('revoke'),revocation:CountReaderRevokeSchema,continuity:CountReaderContinuitySchema.optional()}).strict(),
]);
const envelope=z.object({request:CountReaderReleaseRequestSchema,internalToken:z.string().min(1)}).strict();
type Permit=z.infer<typeof CountReaderReleasePermitSchema>;
type Lease={permit:Permit;inputHash:string;configurationHash:string;active:boolean};
const denied=()=>new ForbiddenException('count_reader_release_permit_required');
const installed=z.object({generation:z.number().int().positive().safe(),admissionId:ref,admissionHash:z.string().regex(/^[a-f0-9]{64}$/),
  status:z.enum(['active','revoked']),cohort:CountReaderCohortSchema,continuityHash:z.string().regex(/^[a-f0-9]{64}$/).optional(),continuity:CountReaderContinuitySchema.optional()}).strict();

/** Only the installed release configuration supplies admission facts; RPC callers select its exact operation. */
export class ConfiguredCountReaderReleaseAuthority implements CountReaderReleaseAuthority{
  private readonly issued=new WeakMap<object,Lease>();
  private readonly rows:Model<ResponsePolicyRecord>;
  constructor(connection:Connection){this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  private configuration(){
    try{const rawScope=process.env.D4_COUNT_READER_CAPABILITY_SCOPE;return {permit:CountReaderReleasePermitSchema.parse(JSON.parse(process.env.D4_COUNT_READER_PERMIT??'null')),
      cohort:CountReaderCohortSchema.parse(JSON.parse(process.env.D4_COUNT_READER_COHORT??'null')),...(rawScope?{scope:CountReaderCapabilityScopeSchema.parse(JSON.parse(rawScope))}:{})};}
    catch{throw denied();}
  }
  selected(raw:unknown){
    const context=envelope.parse(raw);requireInternalServiceToken(context,'Count reader release owner');
    const {permit,cohort,scope}=this.configuration(),continuity=permit.continuity,request=context.request,input=permit.action==='admit'?permit.admission:permit.revocation;
    const generation='generation' in input?input.generation:input.expectedGeneration;
    if(continuity&&(continuity.permitId!==permit.permitId||continuity.cohortId!==cohort.cohortId||continuity.predecessor.sourceRevision!==cohort.sourceRevision||continuity.successor.sourceRevision!==cohort.sourceRevision||continuity.predecessor.helmRevision<cohort.helmRevision||continuity.successor.helmRevision!==continuity.predecessor.helmRevision+1||continuity.tenantId!==input.tenantId||continuity.admissionId!==input.admissionId||continuity.generation!==generation))throw denied();
    if(permit.action==='admit'){
      const admitted=permit.admission,proof=permit.continuity;
      if(admitted.mode==='controlled_detection_rows_v1'&&(!scope||scope.tenantId!==admitted.capabilityQualification.tenantId||ruleEpisodeHash(scope.registryIds)!==ruleEpisodeHash(admitted.capabilityQualification.registryIds)))throw denied();
      if(proof.permitId!==permit.permitId||proof.tenantId!==admitted.tenantId||proof.admissionId!==admitted.admissionId||proof.generation!==admitted.generation||ruleEpisodeHash(proof.qualification)!==ruleEpisodeHash(admitted.qualification))throw denied();
      if(admitted.mode==='canonical_detection_rows_v1'?(proof.version!==1||ruleEpisodeHash(proof.installedSmoke)!==ruleEpisodeHash(admitted.installedSmoke)):(proof.version!==2||ruleEpisodeHash(proof.capabilityQualification)!==ruleEpisodeHash(admitted.capabilityQualification.reference)))throw denied();
    }
    if(permit.expiresAt<=Date.now()||request.permitId!==permit.permitId||request.action!==permit.action||request.tenantId!==input.tenantId||
      request.admissionId!==input.admissionId||request.generation!==generation||
      (permit.action==='revoke'&&request.commandId!==permit.revocation.commandId))throw denied();
    return {input,context};
  }
  async prepare(input:CountReaderAdmission|CountReaderRevoke,context:unknown){
    const selected=this.selected(context),configuration=this.configuration();
    if(ruleEpisodeHash(input)!==ruleEpisodeHash(selected.input)||
      ('cohort' in input&&ruleEpisodeHash(input.cohort)!==ruleEpisodeHash(configuration.cohort)))throw denied();
    const proof={};this.issued.set(proof,{permit:configuration.permit,inputHash:ruleEpisodeHash(input),configurationHash:ruleEpisodeHash(configuration),active:false});return proof;
  }
  private lease(proof:unknown){
    const value=proof&&typeof proof==='object'?this.issued.get(proof):undefined;
    if(!value||value.permit.expiresAt<=Date.now()||value.configurationHash!==ruleEpisodeHash(this.configuration()))throw denied();return value;
  }
  async withPrepared<T>(proof:unknown,work:()=>Promise<T>):Promise<T>{
    const lease=this.lease(proof);if(lease.active)throw denied();lease.active=true;
    try{const result=await work();this.lease(proof);return result;}
    finally{lease.active=false;if(proof&&typeof proof==='object')this.issued.delete(proof);}
  }
  async assertInSession(session:ClientSession,proof:unknown,input:CountReaderAdmission|CountReaderRevoke){
    const lease=this.lease(proof);if(!session.inTransaction()||!lease.active||lease.inputHash!==ruleEpisodeHash(input))return false;
    const key={tenantId:input.tenantId,policyId:sourceControlPolicyId(input.tenantId),kind:'d4.reader-installed-cohort',key:'head'},
      row=await this.rows.findOne(key).session(session).lean().exec(),old=row?installed.parse(row.data):null;
    let next:z.infer<typeof installed>;
    if('cohort' in input){
      next={generation:input.generation,admissionId:input.admissionId,admissionHash:input.bodyHash,status:'active',cohort:input.cohort,continuity:this.configuration().permit.continuity,continuityHash:ruleEpisodeHash(this.configuration().permit.continuity)};
      if(old&&ruleEpisodeHash(old)!==ruleEpisodeHash(next)&&(old.status!=='revoked'||input.generation!==old.generation+1))return false;
      if(!old&&input.generation!==1)return false;
    }else{
      if(!old||old.admissionId!==input.admissionId||old.admissionHash!==input.admissionHash)return false;
      const config=this.configuration();
      if(old.continuityHash===undefined){if(ruleEpisodeHash(old.cohort)!==ruleEpisodeHash(config.cohort))return false;}
      else if(!old.continuity||old.continuityHash!==ruleEpisodeHash(old.continuity)||ruleEpisodeHash(old.cohort)!==ruleEpisodeHash(config.cohort)||!config.permit.continuity)return false;
      if(old.status==='revoked'&&old.generation===input.expectedGeneration+1)next=old;
      else{if(old.status!=='active'||old.generation!==input.expectedGeneration)return false;next={...old,status:'revoked',generation:old.generation+1};}
    }
    const changed=await this.rows.updateOne({...key,...(row?{_id:row._id,data:row.data}:{})},{$set:{data:next},$inc:{fence:1}},{session,upsert:!row});
    return changed.matchedCount+changed.upsertedCount===1;
  }
  async currentCohortInSession(session:ClientSession,tenantId:string,cohort:z.infer<typeof CountReaderCohortSchema>){
    if(!session.inTransaction()||!tenantId)return false;
    // The shared record fences old pods; rollout must revoke admission before changing the installed cohort.
    let configured:z.infer<typeof CountReaderCohortSchema>;
    try{configured=CountReaderCohortSchema.parse(JSON.parse(process.env.D4_COUNT_READER_COHORT??'null'));}catch{return false;}
    if(ruleEpisodeHash(cohort)!==ruleEpisodeHash(configured))return false;
    const row=await this.rows.findOne({tenantId,policyId:sourceControlPolicyId(tenantId),kind:'d4.reader-installed-cohort',key:'head'}).session(session).lean().exec();
    const value=installed.safeParse(row?.data);if(!value.success||value.data.status!=='active')return false;const continuity=value.data.continuity;
    if(!continuity||value.data.continuityHash!==ruleEpisodeHash(continuity)||continuity.cohortId!==configured.cohortId||continuity.tenantId!==tenantId||continuity.predecessor.sourceRevision!==configured.sourceRevision||continuity.successor.sourceRevision!==configured.sourceRevision||continuity.predecessor.helmRevision<configured.helmRevision||continuity.successor.helmRevision!==continuity.predecessor.helmRevision+1||value.data.admissionId!==continuity.admissionId||value.data.generation!==continuity.generation||ruleEpisodeHash(value.data.cohort)!==ruleEpisodeHash(cohort))return false;
    return (await this.rows.updateOne({_id:row!._id,data:row!.data},{$inc:{fence:1}},{session})).matchedCount===1;
  }
}
