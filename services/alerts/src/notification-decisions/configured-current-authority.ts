import {randomUUID} from 'node:crypto';
import type {ClientSession} from 'mongoose';
import {RuleActionableOperationV1Schema,ruleActionableOperationHash,type RuleActionablePinV1,type RuleActionableOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {ClosedOccurrenceSchema,type Trigger,type ActionableReference,type ClosedOccurrence,type OwnerActionableFact,type NotificationTransaction,type NotificationDecision,type OccurrenceAuthority} from './notification-decisions.contract';
import type {ConfiguredPolicyCut} from './configured-policy-cut';
import type {PreparedPolicyOperation} from './prepared-policy-operation';

const hash=(cut:ClosedOccurrence)=>ruleEpisodeHash({trigger:cut.trigger,reasonCut:cut.reasonCut,reasons:cut.reasons});
type Current=Awaited<ReturnType<ConfiguredPolicyCut['prepareCurrent']>>;
type Admission={current:Current;cut:ClosedOccurrence;operation:RuleActionableOperationV1;pin:RuleActionablePinV1;decisionKey:string;
  check?: (session:ClientSession)=>Promise<boolean>;session?:ClientSession;used:boolean};

/** Current I3 readback is reconstructed by the real cut owner, using pre-read evidence only. */
export class ConfiguredCurrentAuthority implements OccurrenceAuthority{
  private readonly currents=new Map<string,Current>();private readonly admissions=new WeakMap<object,Admission>();private readonly active=new Map<string,Admission>();
  constructor(private readonly owner:ConfiguredPolicyCut,private readonly operations:PreparedPolicyOperation,
    private readonly source:OccurrenceAuthority,private readonly retained:(trigger:Trigger)=>Promise<ClosedOccurrence|null>){}
  assertTriggerInSession(tx:NotificationTransaction,fact:OwnerActionableFact,trigger:Trigger){return this.source.assertTriggerInSession(tx,fact,trigger);}
  async current(trigger:Trigger,references:ActionableReference[],now:number):Promise<ClosedOccurrence|null>{
    if(!references.some(ref=>ref.kind==='i3_actionable')){const source=ClosedOccurrenceSchema.safeParse(await this.source.current(trigger,references,now));return source.success?source.data:null;}
    try{
      const cut=await this.retained(trigger);if(!cut||ruleEpisodeHash(cut.trigger)!==ruleEpisodeHash(trigger))return null;
      const proof=await this.owner.prepareCurrent(cut,now);
      for(const [key,value]of this.currents)if(value.cut.validUntil<=Date.now())this.currents.delete(key);
      if(this.currents.size>=128)return null;this.currents.set(hash(proof.cut),proof);return proof.cut;
    }catch{return null;}
  }
  async assertCutInSession(tx:NotificationTransaction,cut:ClosedOccurrence){
    if(!cut.reasons.some(reason=>'actionable' in reason))return this.source.assertCutInSession(tx,cut);
    const admission=this.active.get(hash(cut));if(!admission?.check||(admission.session&&admission.session!==tx.session))return false;
    admission.session??=tx.session;return this.owner.assertCurrentInSession(tx,admission.current,cut,admission.check);
  }
  async prepareDispatch(decision:NotificationDecision,cut:ClosedOccurrence){
    const current=this.currents.get(hash(cut)),fact=cut.reasons.find(reason=>'actionable' in reason);
    if(!current||!fact||!('actionable' in fact)||current.cut.validUntil<=Date.now())throw new Error('notification_current_dispatch_unavailable');
    const body={version:1 as const,tenantId:decision.tenantId,operationId:`configured-dispatch:${randomUUID()}`,inputHash:'0'.repeat(64),
      sourceCausalActionId:cut.trigger.causalActionId,policyId:fact.actionable.policyId,caseId:fact.actionable.caseId,
      notificationAttemptHash:ruleEpisodeHash(['i4-current-actionable',decision.tenantId,cut.trigger.causalActionId,decision.key]),heads:current.heads};
    const operation=RuleActionableOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
    await this.operations.enroll(operation,decision.key);
    try{const pin=await this.operations.acquire(operation),token={};this.admissions.set(token,{current,cut,operation,pin,decisionKey:decision.key,used:false});return token;}
    catch(error){try{await this.operations.abort(operation);await this.operations.release(operation);}catch{/* Durable recovery owns an unconfirmed release. */}throw error;}
  }
  async withAdmission<T>(token:object,work:()=>Promise<T>):Promise<T>{
    const admission=this.admissions.get(token),key=admission&&hash(admission.cut);
    if(!admission||!key||admission.used)throw new Error('notification_current_dispatch_lease_unavailable');
    if(this.active.has(key)){
      this.admissions.delete(token);try{await this.operations.abort(admission.operation);await this.operations.release(admission.operation);}catch{/* Durable recovery retains the authentic obligation. */}
      throw new Error('notification_current_dispatch_lease_unavailable');
    }
    admission.used=true;let committed=false;
    try{return await this.owner.withCurrentEvidence(admission.current,admission.operation,async check=>{
      admission.check=check;this.active.set(key,admission);const result=await work();committed=result!==null;return result;
    });}finally{
      this.active.delete(key);this.admissions.delete(token);this.currents.delete(key);
      if(!committed)try{await this.operations.abort(admission.operation);}catch{/* A lost commit reply retains its genuine terminal. */}
      try{await this.operations.release(admission.operation);}catch{/* Durable release obligation remains. */}
    }
  }
  async consumeAdmission<T>(token:object,session:ClientSession,decisionKey:string,work:()=>Promise<T>){
    const admission=this.admissions.get(token);if(!admission?.check||!admission.used||admission.decisionKey!==decisionKey||
      this.active.get(hash(admission.cut))!==admission||(admission.session&&admission.session!==session)||!await admission.check(session))throw new Error('notification_current_dispatch_lease_unavailable');
    admission.session??=session;let result:T|undefined;
    await this.operations.consumeInSession(session,admission.operation,admission.pin,decisionKey,async()=>{result=await work();if(!await admission.check!(session))throw new Error('notification_current_dispatch_changed');});
    return result as T;
  }
}
