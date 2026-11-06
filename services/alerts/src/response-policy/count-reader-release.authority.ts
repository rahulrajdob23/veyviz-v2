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
const base={version:z.literal(1),permitId:z.string().uuid(),expiresAt:z.number().int().positive().safe()};
export const CountReaderReleasePermitSchema=z.discriminatedUnion('action',[
  z.object({...base,action:z.literal('admit'),admission:CountReaderAdmissionSchema}).strict(),
  z.object({...base,action:z.literal('revoke'),revocation:CountReaderRevokeSchema}).strict(),
]);
const envelope=z.object({request:CountReaderReleaseRequestSchema,internalToken:z.string().min(1)}).strict();
type Permit=z.infer<typeof CountReaderReleasePermitSchema>;
type Lease={permit:Permit;inputHash:string;configurationHash:string;active:boolean};
const denied=()=>new ForbiddenException('count_reader_release_permit_required');
const installed=z.object({generation:z.number().int().positive().safe(),admissionId:ref,admissionHash:z.string().regex(/^[a-f0-9]{64}$/),
  status:z.enum(['active','revoked']),cohort:CountReaderCohortSchema}).strict();

/** Only the installed release configuration supplies admission facts; RPC callers select its exact operation. */
export class ConfiguredCountReaderReleaseAuthority implements CountReaderReleaseAuthority{
  private readonly issued=new WeakMap<object,Lease>();
  private readonly rows:Model<ResponsePolicyRecord>;
  constructor(connection:Connection){this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  private configuration(){
    try{return {permit:CountReaderReleasePermitSchema.parse(JSON.parse(process.env.D4_COUNT_READER_PERMIT??'null')),
      cohort:CountReaderCohortSchema.parse(JSON.parse(process.env.D4_COUNT_READER_COHORT??'null'))};}
    catch{throw denied();}
  }
  selected(raw:unknown){
    const context=envelope.parse(raw);requireInternalServiceToken(context,'Count reader release owner');
    const {permit}=this.configuration(),request=context.request,input=permit.action==='admit'?permit.admission:permit.revocation;
    const generation='generation' in input?input.generation:input.expectedGeneration;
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
      next={generation:input.generation,admissionId:input.admissionId,admissionHash:input.bodyHash,status:'active',cohort:input.cohort};
      if(old&&ruleEpisodeHash(old)!==ruleEpisodeHash(next)&&input.generation!==old.generation+1)return false;
      if(!old&&input.generation!==1)return false;
    }else{
      if(!old||old.admissionId!==input.admissionId||old.admissionHash!==input.admissionHash)return false;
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
    const value=installed.safeParse(row?.data);if(!value.success||value.data.status!=='active'||ruleEpisodeHash(value.data.cohort)!==ruleEpisodeHash(cohort))return false;
    return (await this.rows.updateOne({_id:row!._id,data:row!.data},{$inc:{fence:1}},{session})).matchedCount===1;
  }
}
