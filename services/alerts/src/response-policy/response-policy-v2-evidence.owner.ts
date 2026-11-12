import {z} from 'zod';
import type {Connection} from 'mongoose';
import {ResponsePolicyV2Schema,type ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
import {policyHash,ref,locationKey,policyWithdrawalCutoff,ResponseV2SimulatedGrantRefSchema,type CaseState,type Head,type PolicyTransaction} from './response-policy.contract';
import {validateV2CaseProgress} from './response-policy.store';
import type {ResponseV2OwnerContext} from './response-policy-evaluator';

const time=z.number().int().nonnegative().safe(),hash=z.string().regex(/^[a-f0-9]{64}$/);
const bounds=z.object({lower:time,upper:time}).strict().refine(value=>value.lower<=value.upper);
const factSchema=z.object({id:ref,payloadHash:hash,selectorId:ref,occurrenceId:ref,tenantId:ref,registryId:ref,
  locationHash:hash,sourceId:ref,sourceKind:z.enum(['rule','alert_type','external_alert','ledger_overdue']),sourceRevision:ref,
  domainClass:z.enum(['operational','security','health']),ruleRevisionId:ref.optional(),predicateIndex:z.number().int().min(0).max(15).optional(),
  entityKey:ref.optional(),caseCorrelationKey:ref.optional(),producerId:ref.optional(),onset:bounds.nullable(),kind:z.enum(['point','state']),
  stateCoverage:z.object({through:time,throughInclusive:z.boolean(),proofRef:ref}).strict().optional()}).strict();
const completenessSchema=z.object({selectorId:ref,sourceId:ref,registryId:ref,scopeHash:hash,sourceContract:ref,sourceRevision:ref,
  epoch:ref,checkpointId:ref,proofRef:ref,entityKey:ref.optional(),caseCorrelationKey:ref.optional(),gapFree:z.literal(true),clockErrorMs:time,origin:z.literal('simulated').optional(),observedNowLowerAt:time.optional(),simulatedGrantRef:ResponseV2SimulatedGrantRefSchema.optional(),
  lower:time,upper:time,lowerInclusive:z.boolean(),upperInclusive:z.boolean(),watermark:time}).strict().refine(value=>value.lower<=value.upper&&(value.origin!=='simulated'?!value.simulatedGrantRef:value.observedNowLowerAt!==undefined&&!!value.simulatedGrantRef&&value.simulatedGrantRef.registryId===value.registryId&&value.simulatedGrantRef.checkpointDigest===value.proofRef));
const contextSchema=z.object({tenantId:ref,policyId:ref,policyRevision:z.number().int().positive().safe(),policyHash:hash,locationHash:hash,
  sourceRevisions:z.record(ref),facts:z.array(factSchema).max(256),completeness:z.array(completenessSchema).max(256),
  orderProofs:z.array(z.object({beforeOccurrenceId:ref,afterOccurrenceId:ref,producerId:ref,proofRef:ref}).strict()).max(256),
  retainedFactHashes:z.set(hash).max(256),nextEvidenceRetryAt:time.optional()}).strict().refine(value=>value.completeness.every(proof=>!proof.simulatedGrantRef||proof.simulatedGrantRef.tenantId===value.tenantId));
const common=z.object({policy:ResponsePolicyV2Schema,caseId:ref,caseVersion:time,caseHash:hash});
const requestSchema=z.union([
  common.extend({operation:z.literal('event'),eventRef:ref}).strict(),
  common.extend({operation:z.literal('timer'),timerGeneration:time,dueAt:time}).strict(),
]);
const cutSchema=z.object({context:contextSchema,facts:z.array(z.object({factId:ref,payloadHash:hash,incidentId:ref,registryId:ref}).strict()).max(256),validUntil:time}).strict();
export type ResponsePolicyV2EvidenceRequest={policy:ResponsePolicyV2;caseId:string;caseVersion:number;caseHash:string;operation:'event'|'timer';eventRef?:string;timerGeneration?:number;dueAt?:number};
export type ResponsePolicyV2EvidenceCut={context:ResponseV2OwnerContext;facts:Array<{factId:string;payloadHash:string;incidentId:string;registryId:string}>;validUntil:number};
type CurrentEventCheck=(tx:PolicyTransaction,request:ResponsePolicyV2EvidenceRequest,fact:ResponsePolicyV2EvidenceCut['facts'][number])=>Promise<boolean>;
type Issued={tx:PolicyTransaction;request:ResponsePolicyV2EvidenceRequest;requestHash:string;before:CaseState;cut:ResponsePolicyV2EvidenceCut;cutHash:string};
const cutHash=(cut:ResponsePolicyV2EvidenceCut)=>policyHash({...cut,context:{...cut.context,retainedFactHashes:[...cut.context.retainedFactHashes].sort()}});

/** A genuine owner reader is composed by Alerts runtime; transport payloads never issue capabilities. */
export class ResponsePolicyV2EvidenceOwner{
  private readonly issued=new WeakMap<object,Issued>();
  constructor(private readonly connection:Connection,
    private readonly readCurrent:(tx:PolicyTransaction,request:ResponsePolicyV2EvidenceRequest)=>Promise<unknown>,
    private readonly clock:()=>number=Date.now,private readonly currentEvent?:CurrentEventCheck){}
  private active(tx:PolicyTransaction){return !!tx.session?.inTransaction()&&Reflect.get(tx.session,'client')===this.connection.getClient();}
  private validate(request:ResponsePolicyV2EvidenceRequest,raw:unknown):ResponsePolicyV2EvidenceCut|null{
    const parsed=cutSchema.safeParse(raw);if(!parsed.success)return null;
    const cut=parsed.data,context=cut.context,policy=request.policy;
    if(cut.validUntil<=this.clock()||context.tenantId!==policy.tenantId||context.policyId!==policy.policyId||context.policyRevision!==policy.revision||
      context.policyHash!==policyHash(policy)||context.locationHash!==locationKey(policy.location)||
      Object.keys(context.sourceRevisions).length!==policy.selectors.length||
      policy.selectors.some(selector=>!context.sourceRevisions[selector.id]||selector.sourceRevision!==undefined&&selector.sourceRevision!==context.sourceRevisions[selector.id])||
      new Set(context.facts.map(fact=>fact.id)).size!==context.facts.length||new Set(cut.facts.map(fact=>fact.factId)).size!==cut.facts.length||cut.facts.length!==context.facts.length)return null;
    for(const fact of context.facts){
      const selector=policy.selectors.find(value=>value.id===fact.selectorId),metadata=cut.facts.find(value=>value.factId===fact.id);
      if(!selector||fact.tenantId!==policy.tenantId||fact.locationHash!==context.locationHash||fact.sourceKind!==selector.kind||fact.sourceId!==selector.sourceId||
        fact.sourceRevision!==context.sourceRevisions[selector.id]||fact.domainClass!==selector.domainClass||!selector.registryIds.includes(fact.registryId)||
        !context.retainedFactHashes.has(fact.payloadHash)||metadata?.payloadHash!==fact.payloadHash||metadata.registryId!==fact.registryId)return null;
    }
    if(request.operation==='event'&&!context.facts.some(fact=>fact.id===request.eventRef))return null;
    return cut;
  }
  async prepareInSession(tx:PolicyTransaction,raw:ResponsePolicyV2EvidenceRequest):Promise<Readonly<object>|null>{
    if(!this.active(tx))return null;
    const parsed=requestSchema.safeParse(raw);if(!parsed.success)return null;
    const request=parsed.data,before=await tx.get<CaseState>('case',request.caseId);
    if(!before||before.id!==request.caseId||before.tenantId!==request.policy.tenantId||before.policyId!==request.policy.policyId||
      before.revision!==request.policy.revision||before.version!==request.caseVersion||policyHash(before)!==request.caseHash||
      before.locationKey!==locationKey(request.policy.location)||!validateV2CaseProgress(before))return null;
    const cut=this.validate(request,await this.readCurrent(tx,structuredClone(request)));
    if(!cut||!this.active(tx))return null;
    const capability=Object.freeze({});
    this.issued.set(capability,{tx,request:structuredClone(request),requestHash:policyHash(request),before:structuredClone(before),cut:structuredClone(cut),cutHash:cutHash(cut)});
    return capability;
  }
  inspect(capability:Readonly<object>){
    const issued=this.issued.get(capability);
    return issued&&this.active(issued.tx)&&issued.cut.validUntil>this.clock()?structuredClone(issued.cut):null;
  }
  async currentInSession(tx:PolicyTransaction,capability:Readonly<object>,request:ResponsePolicyV2EvidenceRequest){
    const issued=this.issued.get(capability);
    if(!issued||issued.tx!==tx||!this.active(tx)||issued.requestHash!==policyHash(request)||issued.cut.validUntil<=this.clock())return null;
    const current=this.validate(issued.request,await this.readCurrent(tx,structuredClone(issued.request)));
    return current&&this.active(tx)&&cutHash(current)===issued.cutHash?structuredClone(current):null;
  }
  async currentAfterTransitionInSession(tx:PolicyTransaction,capability:Readonly<object>,request:ResponsePolicyV2EvidenceRequest,expectedAfter:CaseState){
    const issued=this.issued.get(capability);
    if(!issued||issued.tx!==tx||!this.active(tx)||issued.requestHash!==policyHash(request)||issued.cut.validUntil<=this.clock())return null;
    const after=structuredClone(expectedAfter),before=issued.before,policy=issued.request.policy;
    if(!after||after.id!==before.id||after.id!==request.caseId||after.tenantId!==before.tenantId||after.tenantId!==policy.tenantId||
      after.policyId!==before.policyId||after.policyId!==policy.policyId||after.revision!==before.revision||after.revision!==policy.revision||
      after.locationKey!==before.locationKey||after.locationKey!==locationKey(policy.location)||after.openedAt!==before.openedAt||after.status!==before.status||
      !Number.isSafeInteger(after.version)||after.version!==before.version+1||!Number.isSafeInteger(after.timerGeneration)||after.timerGeneration!==before.timerGeneration+1||
      !Number.isSafeInteger(after.updatedAt)||after.updatedAt<before.updatedAt||after.dueAt!==undefined&&(!Number.isSafeInteger(after.dueAt)||after.dueAt<0)||
      !Array.isArray(after.registryIds)||after.registryIds.some(id=>!ref.safeParse(id).success)||new Set(after.registryIds).size!==after.registryIds.length||!validateV2CaseProgress(after))return null;
    const stillCurrent=async()=>{
      if(!this.active(tx)||issued.cut.validUntil<=this.clock())return false;
      const persisted=await tx.get<CaseState>('case',request.caseId),head=await tx.get<Head>('head','head'),revision=await tx.get<unknown>('revision',String(policy.revision));
      const parsed=ResponsePolicyV2Schema.safeParse(revision);
      return !!persisted&&policyHash(persisted)===policyHash(after)&&!!head?.enabled&&Number.isSafeInteger(head.revision)&&head.revision>=policy.revision&&
        policy.revision>policyWithdrawalCutoff(head)&&parsed.success&&policyHash(parsed.data)===policyHash(policy)&&this.active(tx)&&issued.cut.validUntil>this.clock();
    };
    if(!await stillCurrent())return null;
    const afterRequest={...structuredClone(issued.request),caseVersion:after.version,caseHash:policyHash(after)};
    const current=this.validate(afterRequest,await this.readCurrent(tx,structuredClone(afterRequest)));
    if(!current||!this.active(tx)||issued.cut.validUntil<=this.clock()||cutHash(current)!==issued.cutHash)return null;
    if(issued.request.operation==='event'&&policy.selectors.some(selector=>selector.kind==='alert_type')){
      const eventRef=issued.request.eventRef,metadata=issued.cut.facts.filter(fact=>fact.factId===eventRef);
      if(!eventRef||before.v2?.acceptedFacts.some(fact=>fact.id===eventRef)||metadata.length!==1||!this.currentEvent)return null;
      try{if(!await this.currentEvent(tx,structuredClone(issued.request),structuredClone(metadata[0])))return null;}catch{return null;}
    }
    return await stillCurrent()?structuredClone(current):null;
  }
}
