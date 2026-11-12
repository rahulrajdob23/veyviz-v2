import {randomUUID} from 'node:crypto';
import type {ClientSession} from 'mongoose';
import {RuleActionableOperationV1Schema,ruleActionableOperationHash,type RuleActionablePinV1,type RuleActionableOperationV1,type RuleActionableCutOperationV1} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';
import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {ClosedOccurrenceSchema,occurrenceId,type Trigger,type ActionableReference,type ClosedOccurrence,type OwnerActionableFact,type NotificationTransaction,type NotificationDecision,type OccurrenceAuthority} from './notification-decisions.contract';
import type {MongoNotificationDecisionStore} from './notification-decisions.store';
import type {ConfiguredPolicyCut} from './configured-policy-cut';
import type {PreparedPolicyOperation} from './prepared-policy-operation';
import type {HistoricalConfiguredExecution} from './historical-configured-execution';
import type {ConfiguredProviderBinding} from './configured-provider-execution';

const hash=(cut:ClosedOccurrence)=>ruleEpisodeHash({trigger:cut.trigger,reasonCut:cut.reasonCut,reasons:cut.reasons});
type Current=Awaited<ReturnType<ConfiguredPolicyCut['prepareCurrent']>>;
type Admission={kind:'admission';current:Current;cut:ClosedOccurrence;operation:RuleActionableOperationV1|RuleActionableCutOperationV1;pin:RuleActionablePinV1;decisionKey:string;
  check?: (session:ClientSession)=>Promise<boolean>;session?:ClientSession;used:boolean};
type ProviderLease={kind:'provider'}&Pick<Admission,'current'|'cut'|'check'|'session'>;
type CurrentLease=Admission|ProviderLease;

/** Current I3 readback is reconstructed by the real cut owner, using pre-read evidence only. */
export class ConfiguredCurrentAuthority implements OccurrenceAuthority{
  private readonly currents=new Map<string,Current>();private readonly admissions=new WeakMap<object,Admission>();private readonly active=new Map<string,CurrentLease>();
  private readonly providerCurrents=new WeakMap<object,Current>();
  private readonly genericCuts=new Map<string,ClosedOccurrence>();
  private readonly genericAdmissions=new WeakMap<object,{cut:ClosedOccurrence;decisionKey:string;used:boolean}>();
  private readonly genericProviderCurrents=new WeakMap<object,ClosedOccurrence>();
  constructor(private readonly owner:ConfiguredPolicyCut,private readonly operations:PreparedPolicyOperation,
    private readonly source:OccurrenceAuthority,private readonly retained:(trigger:Trigger)=>Promise<ClosedOccurrence|null>,
    private readonly historical?:HistoricalConfiguredExecution,private readonly sourceStore?:MongoNotificationDecisionStore,
    private readonly genericProbe?:(trigger:Trigger,references:ActionableReference[])=>Promise<boolean>){
    if(historical)this.operations.registerHistoricalAdmissionOwner({assertInSession:async(tx,operation,decisionKey,cut)=>{
      const admission=this.active.get(hash(cut));
      if(admission?.kind!=='admission'||!admission.used||!admission.check||!tx.session||admission.decisionKey!==decisionKey||
        ruleEpisodeHash(admission.operation)!==ruleEpisodeHash(operation)||ruleEpisodeHash(admission.cut)!==ruleEpisodeHash(cut)||
        (admission.session&&admission.session!==tx.session))return false;
      admission.session??=tx.session;
      return this.owner.assertCurrentInSession(tx,admission.current,cut,admission.check);
    }});
  }
  assertTriggerInSession(tx:NotificationTransaction,fact:OwnerActionableFact,trigger:Trigger){return this.source.assertTriggerInSession(tx,fact,trigger);}
  supportsGeneric(){return !!this.sourceStore&&!!this.genericProbe;}
  async isGeneric(trigger:Trigger,references:ActionableReference[]){return !!this.genericProbe&&await this.genericProbe(trigger,references);}
  async current(trigger:Trigger,references:ActionableReference[],now:number):Promise<ClosedOccurrence|null>{
    if(!references.some(ref=>ref.kind==='i3_actionable')){const source=ClosedOccurrenceSchema.safeParse(await this.source.current(trigger,references,now));return source.success?source.data:null;}
    const generic=this.genericProbe&&await this.genericProbe(trigger,references)?ClosedOccurrenceSchema.safeParse(await this.source.current(trigger,references,now)):null;
    if(generic?.success&&generic.data.authorityRef.startsWith('i3-generic-source-cut:')&&generic.data.validUntil>Math.max(now,Date.now())){
      for(const [key,value] of this.genericCuts)if(value.validUntil<=Date.now())this.genericCuts.delete(key);
      if(this.genericCuts.size>=128)return null;this.genericCuts.set(hash(generic.data),generic.data);return generic.data;
    }
    const active=[...this.active.values()].find(value=>ruleEpisodeHash(value.cut.trigger)===ruleEpisodeHash(trigger));
    if(active)return active.cut.validUntil>Math.max(now,Date.now())?active.cut:null;
    try{
      const cut=await this.retained(trigger);if(!cut||ruleEpisodeHash(cut.trigger)!==ruleEpisodeHash(trigger))return null;
      const proof=await (this.historical?this.historical.prepareCurrent(cut,now):this.owner.prepareCurrent(cut,now));
      for(const [key,value]of this.currents)if(value.cut.validUntil<=Date.now())this.currents.delete(key);
      if(this.currents.size>=128)return null;this.currents.set(hash(proof.cut),proof);return proof.cut;
    }catch{return null;}
  }
  async assertCutInSession(tx:NotificationTransaction,cut:ClosedOccurrence){
    if(!cut.reasons.some(reason=>'actionable' in reason)||cut.authorityRef.startsWith('i3-generic-source-cut:'))return this.source.assertCutInSession(tx,cut);
    const admission=this.active.get(hash(cut));if(!admission?.check||(admission.session&&admission.session!==tx.session))return false;
    admission.session??=tx.session;return this.owner.assertCurrentInSession(tx,admission.current,cut,admission.check);
  }
  async prepareDispatch(decision:NotificationDecision,cut:ClosedOccurrence){
    if(cut.authorityRef.startsWith('i3-generic-source-cut:')){
      const current=this.genericCuts.get(hash(cut));if(!this.sourceStore||!current||current.validUntil<=Date.now()||decision.tenantId!==cut.trigger.tenantId)throw new Error('notification_current_dispatch_unavailable');
      const token={};this.genericAdmissions.set(token,{cut:current,decisionKey:decision.key,used:false});return token;
    }
    const current=this.currents.get(hash(cut)),fact=cut.reasons.find(reason=>'actionable' in reason);
    if(!current||!fact||!('actionable' in fact)||current.cut.validUntil<=Date.now())throw new Error('notification_current_dispatch_unavailable');
    let operation:RuleActionableOperationV1|RuleActionableCutOperationV1;
    if(this.historical)operation=await this.historical.prepareAdmission(current,decision,cut);
    else{
    const body={version:1 as const,tenantId:decision.tenantId,operationId:`configured-dispatch:${randomUUID()}`,inputHash:'0'.repeat(64),
      sourceCausalActionId:cut.trigger.causalActionId,policyId:fact.actionable.policyId,caseId:fact.actionable.caseId,
      notificationAttemptHash:ruleEpisodeHash(['i4-current-actionable',decision.tenantId,cut.trigger.causalActionId,decision.key]),heads:current.heads};
    operation=RuleActionableOperationV1Schema.parse({...body,inputHash:ruleActionableOperationHash(body)});
    await this.operations.enroll(operation,decision.key);
    }
    try{const pin=await this.operations.acquire(operation),token={};this.admissions.set(token,{kind:'admission',current,cut,operation,pin,decisionKey:decision.key,used:false});return token;}
    catch(error){try{await this.operations.abort(operation);await this.operations.release(operation);}catch{/* Durable recovery owns an unconfirmed release. */}throw error;}
  }
  async prepareProviderCurrent(trigger:Trigger,references:ActionableReference[]){
    const cut=await this.current(trigger,references,Date.now()),current=cut&&this.currents.get(hash(cut));
    if(!cut||!current||!references.some(ref=>ref.kind==='i3_actionable'))throw new Error('notification_provider_current_unavailable');
    const token={};this.providerCurrents.set(token,current);return {token,cut,heads:current.heads};
  }
  /** A generic attempt retains the complete owner cut; it never fabricates a native operation or head. */
  async prepareGenericProviderCurrent(trigger:Trigger,references:ActionableReference[]){
    const cut=await this.current(trigger,references,Date.now());
    if(!cut||!cut.authorityRef.startsWith('i3-generic-source-cut:')||!this.genericCuts.has(hash(cut))||
      !references.some(ref=>ref.kind==='i3_actionable'))throw new Error('notification_provider_current_unavailable');
    const token={};this.genericProviderCurrents.set(token,cut);return {token,cut};
  }
  async assertGenericProviderInSession(token:object,tx:NotificationTransaction,cut:ClosedOccurrence){
    const retained=this.genericProviderCurrents.get(token);
    return !!retained&&retained.validUntil>Date.now()&&hash(retained)===hash(cut)&&await this.source.assertCutInSession(tx,cut);
  }
  releaseGenericProviderCurrent(token:object){this.genericProviderCurrents.delete(token);}
  /** The provider receives no reconstructable Current object; the strategy consumes this owner's private token. */
  prepareHistoricalProvider(token:object,binding:ConfiguredProviderBinding,strategy:HistoricalConfiguredExecution){
    const current=this.providerCurrents.get(token);
    if(!current||!this.historical||strategy!==this.historical)throw new Error('notification_provider_current_unavailable');
    return this.historical.prepareProvider(current,binding);
  }
  async withProviderCurrent<T>(token:object,operation:unknown,work:()=>Promise<T>){
    const current=this.providerCurrents.get(token);if(!current)throw new Error('notification_provider_current_unavailable');this.providerCurrents.delete(token);
    const key=hash(current.cut);if(this.active.has(key))throw new Error('notification_provider_current_busy');
    try{return await this.owner.withCurrentEvidence(current,operation,async check=>{
      this.active.set(key,{kind:'provider',current,cut:current.cut,check});return work();
    });}finally{this.active.delete(key);this.currents.delete(key);}
  }
  async withAdmission<T>(token:object,work:()=>Promise<T>):Promise<T>{
    const generic=this.genericAdmissions.get(token);
    if(generic){if(generic.used||generic.cut.validUntil<=Date.now())throw new Error('notification_current_dispatch_lease_unavailable');
      generic.used=true;try{return await work();}finally{this.genericAdmissions.delete(token);this.genericCuts.delete(hash(generic.cut));}}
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
    const generic=this.genericAdmissions.get(token);
    if(generic){if(!generic.used||!this.sourceStore||generic.decisionKey!==decisionKey||generic.cut.validUntil<=Date.now())throw new Error('notification_current_dispatch_lease_unavailable');
      return this.sourceStore.inSession(generic.cut.trigger.tenantId,occurrenceId(generic.cut.trigger),session,async tx=>{
        if(!await this.source.assertCutInSession(tx,generic.cut))throw new Error('notification_current_dispatch_changed');
        const value=await work();if(!await this.source.assertCutInSession(tx,generic.cut))throw new Error('notification_current_dispatch_changed');return value;
      });}
    const admission=this.admissions.get(token);if(!admission?.check||!admission.used||admission.decisionKey!==decisionKey||
      this.active.get(hash(admission.cut))!==admission||(admission.session&&admission.session!==session)||!await admission.check(session))throw new Error('notification_current_dispatch_lease_unavailable');
    admission.session??=session;let result:T|undefined;
    const consume=async()=>{result=await work();if(!await admission.check!(session))throw new Error('notification_current_dispatch_changed');};
    if('purpose' in admission.operation){
      if(!this.historical)throw new Error('notification_current_dispatch_lease_unavailable');
      await this.historical.consumeAdmission(session,admission.operation,admission.pin,decisionKey,admission.cut,consume);
    }else await this.operations.consumeInSession(session,admission.operation,admission.pin,decisionKey,consume);
    return result as T;
  }
}
