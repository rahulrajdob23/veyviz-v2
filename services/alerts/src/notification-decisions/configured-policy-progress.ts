import {ServiceUnavailableException} from '@nestjs/common';
import {z} from 'zod';
import type {Connection,Model} from 'mongoose';
import {RuleMilestoneReceiptV1Schema} from '@veyviz/contracts/dist/rule-milestone-v1';
import {policyHash,ResponsePolicyV1Schema,type CaseState,type Head,type PolicyTransaction} from '../response-policy/response-policy.contract';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import {PolicyCandidateSnapshotSchema,snapshotPolicyCandidatesInSession,type PolicyCandidateSnapshot} from './source-owner/notification-policy-manifest';
import {sourceControlPolicyId} from './source-owner/notification-source-owner.contract';

const ref=z.string().min(1).max(200),hash=z.string().regex(/^[a-f0-9]{64}$/);
export const PolicyProgressIdentitySchema=z.object({tenantId:ref,registryId:ref,causalActionId:ref,policyId:ref,
  actionId:ref,receiptHash:hash,decisionId:ref,decisionHash:hash,milestoneId:ref,milestoneHash:hash}).strict();
export type PolicyProgressIdentity=z.infer<typeof PolicyProgressIdentitySchema>;
const writeSchema=z.object({kind:z.enum(['case','trace','actionable']),key:ref,beforeHash:hash,afterHash:hash}).strict();
const entryBody=z.object({version:z.literal(1),identity:PolicyProgressIdentitySchema,sequence:z.number().int().positive().max(1000),
  originalSnapshotHash:hash,beforeSnapshotHash:hash,afterSnapshotHash:hash,previousEntryHash:hash,
  policyRevision:z.number().int().positive(),caseId:ref.nullable(),receipt:RuleMilestoneReceiptV1Schema,
  writes:z.array(writeSchema).max(512),disposition:z.enum(['evaluated','held'])}).strict();
const entrySchema=entryBody.extend({entryHash:hash}).strict();
const headSchema=z.object({version:z.literal(1),identityHash:hash,originalSnapshotHash:hash,
  sequence:z.number().int().positive().max(1000),lastEntryHash:hash,snapshot:PolicyCandidateSnapshotSchema}).strict();
const chainIdentity=(i:PolicyProgressIdentity)=>policyHash([i.tenantId,i.registryId,i.causalActionId,i.actionId,i.receiptHash]);
const resultKey=(i:PolicyProgressIdentity)=>policyHash(i);
const unavailable=()=>new ServiceUnavailableException('prepared_policy_progress_unavailable');

/** Attributes evaluator writes; this journal never seals a notification reason cut. */
export class ConfiguredPolicyProgress{
  private readonly rows:Model<ResponsePolicyRecord>;
  constructor(connection:Connection){this.rows=connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);}
  private scope(i:PolicyProgressIdentity){return {tenantId:i.tenantId,policyId:sourceControlPolicyId(i.tenantId)};}
  async assertManifest(tx:Pick<PolicyTransaction,'session'>,raw:PolicyProgressIdentity,rawOriginal:PolicyCandidateSnapshot){
    const i=PolicyProgressIdentitySchema.parse(raw),original=PolicyCandidateSnapshotSchema.parse(rawOriginal);
    if(!tx.session?.inTransaction()||original.tenantId!==i.tenantId||original.registryId!==i.registryId||original.causalActionId!==i.causalActionId||
      ![...original.candidates,...original.pinnedCases].some(value=>value.policyId===i.policyId))throw unavailable();
    const scope=this.scope(i),originalHash=policyHash(original);
    const row=await this.rows.findOne({...scope,kind:'i4.policy-progress-head',key:i.causalActionId}).session(tx.session).lean().exec();
    const current=await snapshotPolicyCandidatesInSession(this.rows,tx.session,i.tenantId,i.registryId,i.causalActionId);
    if(!row){if(policyHash(current)!==originalHash)throw new ServiceUnavailableException('prepared_policy_manifest_changed');return current;}
    const parsed=headSchema.safeParse(row.data);
    if(!parsed.success||parsed.data.identityHash!==chainIdentity(i)||parsed.data.originalSnapshotHash!==originalHash||
      policyHash(parsed.data.snapshot)!==policyHash(current))throw unavailable();
    const entries=await this.rows.find({...scope,kind:'i4.policy-progress-entry','data.identity.causalActionId':i.causalActionId})
      .sort({'data.sequence':1}).limit(1001).session(tx.session).lean().exec();
    if(entries.length!==parsed.data.sequence)throw unavailable();
    let previous=originalHash,before=originalHash;
    for(let index=0;index<entries.length;index++){
      const result=entrySchema.safeParse(entries[index].data);if(!result.success)throw unavailable();
      const {entryHash,...body}=result.data;
      if(body.sequence!==index+1||body.originalSnapshotHash!==originalHash||body.previousEntryHash!==previous||
        body.beforeSnapshotHash!==before||chainIdentity(body.identity)!==chainIdentity(i)||policyHash(body)!==entryHash||
        ![...original.candidates,...original.pinnedCases].some(value=>value.policyId===body.identity.policyId))throw unavailable();
      previous=entryHash;before=body.afterSnapshotHash;
    }
    if(previous!==parsed.data.lastEntryHash||before!==policyHash(current))throw unavailable();
    return current;
  }
  async resultInSession(tx:Pick<PolicyTransaction,'session'>,raw:PolicyProgressIdentity,original:PolicyCandidateSnapshot){
    const i=PolicyProgressIdentitySchema.parse(raw);
    await this.assertManifest(tx,i,original);
    const scope=this.scope(i);
    const row=await this.rows.findOne({...scope,kind:'i4.policy-progress-result',key:resultKey(i)}).session(tx.session!).lean().exec();
    if(!row)return null;
    const parsed=entrySchema.safeParse(row.data);if(!parsed.success)throw unavailable();
    const {entryHash,...body}=parsed.data;
    const authoritative=await this.rows.findOne({...scope,kind:'i4.policy-progress-entry',key:`${i.causalActionId}:${body.sequence}`}).session(tx.session!).lean().exec();
    if(body.receipt.data.status!=='accepted'||policyHash(body.identity)!==policyHash(i)||policyHash(body)!==entryHash||
      policyHash(authoritative?.data)!==policyHash(parsed.data))throw unavailable();
    return parsed.data;
  }
  async run<T>(tx:PolicyTransaction,raw:PolicyProgressIdentity,original:PolicyCandidateSnapshot,callback:(wrapped:PolicyTransaction)=>Promise<T>):Promise<T>{
    return this.record(tx,raw,original,callback,false);
  }
  /** A timer extends its original evaluator chain; it never replaces the original result. */
  async continueTimer(tx:PolicyTransaction,identity:PolicyProgressIdentity,original:PolicyCandidateSnapshot,callback:(wrapped:PolicyTransaction)=>Promise<void>){
    const result=await this.resultInSession(tx,identity,original);
    if(!result||result.disposition!=='evaluated'||!result.caseId)throw unavailable();
    return this.record(tx,identity,original,async wrapped=>{await callback(wrapped);return result.receipt;},true);
  }
  private async record<T>(tx:PolicyTransaction,raw:PolicyProgressIdentity,original:PolicyCandidateSnapshot,callback:(wrapped:PolicyTransaction)=>Promise<T>,continuation:boolean):Promise<T>{
    const i=PolicyProgressIdentitySchema.parse(raw),before=await this.assertManifest(tx,i,original),session=tx.session!;
    const scope=this.scope(i),key=resultKey(i);
    const previous=await this.rows.findOne({...scope,kind:'i4.policy-progress-result',key}).session(session).lean().exec();
    const changes=new Map<string,{kind:'case'|'trace'|'actionable';key:string;beforeHash:string;afterHash:string;data:unknown}>();
    const record=async(kind:string,key:string,data:unknown)=>{
      if(kind!=='case'&&kind!=='trace'&&kind!=='actionable')return;
      const identity=policyHash([kind,key]),old=changes.get(identity);
      changes.set(identity,{kind,key,beforeHash:old?.beforeHash??policyHash(await tx.get(kind,key)),afterHash:policyHash(data),data});
    };
    const wrapped:PolicyTransaction={...tx,
      put:async(kind,key,data)=>{await record(kind,key,data);await tx.put(kind,key,data);},
      append:async(kind,key,data)=>{await record(kind,key,data);await tx.append(kind,key,data);}};
    const result=await callback(wrapped),parsed=RuleMilestoneReceiptV1Schema.safeParse(result);
    if(!parsed.success||parsed.data.data.tenantId!==i.tenantId||parsed.data.data.registryId!==i.registryId||
      parsed.data.data.milestoneId!==i.milestoneId||parsed.data.data.payloadHash!==i.milestoneHash)throw unavailable();
    const after=await snapshotPolicyCandidatesInSession(this.rows,session,i.tenantId,i.registryId,i.causalActionId);
    if(before.catalogHash!==after.catalogHash||policyHash(before.candidates)!==policyHash(after.candidates))throw unavailable();
    const writes=[...changes.values()].filter(value=>value.beforeHash!==value.afterHash);
    for(const write of writes)if(policyHash(await tx.get(write.kind,write.key))!==write.afterHash)throw unavailable();
    // A replay must find its original atomic result; an accepted return alone cannot invent one.
    if(parsed.data.data.status==='duplicate'){
      const prior=await this.resultInSession(tx,i,original);
      if(!prior||writes.length||policyHash(before)!==policyHash(after))throw unavailable();
      return result;
    }
    if(previous&&!continuation)throw unavailable();
    const selectedHead=await tx.get<Head>('head','head');
    const caseWrites=writes.filter(value=>value.kind==='case');
    if(caseWrites.length>1)throw unavailable();
    const selected=caseWrites[0]?.data as CaseState|undefined;
    const policyRevision=selected?.revision??selectedHead?.publishedRevision;
    if(!Number.isSafeInteger(policyRevision)||Number(policyRevision)<1)throw unavailable();
    if(selected&&(selected.tenantId!==i.tenantId||selected.policyId!==i.policyId||selected.id!==caseWrites[0].key))throw unavailable();
    const enrollment=[...original.candidates,...original.pinnedCases].filter(value=>value.policyId===i.policyId&&value.revision===policyRevision);
    if(!enrollment.length||selected&&original.pinnedCases.some(value=>value.policyId===i.policyId)&&
      !original.pinnedCases.some(value=>value.policyId===i.policyId&&value.caseId===selected.id&&value.revision===policyRevision))throw unavailable();
    const rawPolicy=await tx.get('revision',String(policyRevision)),policy=ResponsePolicyV1Schema.safeParse(rawPolicy);
    if(!policy.success||policy.data.tenantId!==i.tenantId||policy.data.policyId!==i.policyId||policyHash(policy.data)!==enrollment[0].policyHash)throw unavailable();
    const trace=writes.filter(value=>value.kind==='trace');
    const reasons=trace.length===1?(trace[0].data as {reasons?:unknown}).reasons:undefined;
    const determinate=z.array(z.object({stageId:ref,state:z.enum(['qualified','not_matched']),code:ref,factIds:z.array(ref)})).safeParse(reasons);
    const evaluated=parsed.data.data.status==='accepted'&&!!selected&&trace.length===1&&trace[0].key===`${selected.id}:${selected.version}`&&
      determinate.success&&determinate.data.length===policy.data.stages.length&&
      policy.data.stages.every(stage=>determinate.data.filter(reason=>reason.stageId===stage.id).length===1);
    const currentReasons=z.array(z.object({stageId:ref,state:z.enum(['qualified','not_matched','unknown']),code:ref,factIds:z.array(ref)})).safeParse(reasons);
    const attributedContinuation=parsed.data.data.status==='accepted'&&!!selected&&trace.length===1&&trace[0].key===`${selected.id}:${selected.version}`&&
      currentReasons.success&&currentReasons.data.length===policy.data.stages.length&&policy.data.stages.every(stage=>
        currentReasons.data.filter(reason=>reason.stageId===stage.id).length===1);
    if(continuation&&(!attributedContinuation||!previous||previous.data.caseId!==selected?.id||previous.data.policyRevision!==policyRevision||
      policyHash(previous.data.identity)!==policyHash(i)||policyHash(previous.data.receipt)!==policyHash(parsed.data)))throw unavailable();
    const headRow=await this.rows.findOne({...scope,kind:'i4.policy-progress-head',key:i.causalActionId}).session(session).lean().exec();
    const head=headRow?headSchema.parse(headRow.data):null;
    const sequence=(head?.sequence??0)+1;
    if(sequence>1000)throw new ServiceUnavailableException('prepared_policy_progress_bound_exceeded');
    const body=entryBody.parse({version:1,identity:i,sequence,originalSnapshotHash:policyHash(original),
      beforeSnapshotHash:policyHash(before),afterSnapshotHash:policyHash(after),previousEntryHash:head?.lastEntryHash??policyHash(original),
      policyRevision,caseId:selected?.id??null,receipt:parsed.data,writes:writes.map(({data,...write})=>write),disposition:evaluated?'evaluated':'held'});
    const entry=entrySchema.parse({...body,entryHash:policyHash(body)});
    if(Buffer.byteLength(JSON.stringify(entry))>512*1024)throw unavailable();
    await this.rows.create([{...scope,kind:'i4.policy-progress-entry',key:`${i.causalActionId}:${sequence}`,data:entry}],{session});
    if(parsed.data.data.status==='accepted'&&!continuation)await this.rows.create([{...scope,kind:'i4.policy-progress-result',key,data:entry}],{session});
    await this.rows.updateOne({...scope,kind:'i4.policy-progress-head',key:i.causalActionId},{$set:{data:headSchema.parse({version:1,
      identityHash:chainIdentity(i),originalSnapshotHash:policyHash(original),sequence,lastEntryHash:entry.entryHash,snapshot:after})}},{upsert:true,session}).exec();
    return result;
  }
}
