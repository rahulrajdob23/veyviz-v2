import type {Connection,ClientSession} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {ruleEpisodeHash as hash} from '@veyviz/contracts/dist/rule-episode-v1';
import {z} from 'zod';
import {PolicyCoverageObservationRequestSchema,PolicyCoverageObservationSchema,PolicyCoverageBoundSchema,PolicyCoverageMonitorSchema,type PolicyCoverageObservationRequest,type PolicyCoverageObservation,type PolicyCoverageBound} from '@veyviz/contracts/dist/policy-coverage-observation-v1';
import {readKernelClockSample,captureClockBound,type KernelClockSample} from './capture-clock-sample';
import {touchMeasurementTenant} from './measurement-tenant-fence';
import {POLICY_COVERAGE_CURRENT_MODEL,POLICY_COVERAGE_JOURNAL_MODEL} from '../models/policy-coverage-observation.model';
import {POLICY_COVERAGE_DELIVERY_MODEL} from '../models/policy-coverage-delivery.model';
const MAX_GAP_MS=30000;
const interval=PolicyCoverageBoundSchema;
export const PolicyCoverageApprovalEpochSchema=z.object({sourceId:z.string().min(1).max(200),sourceRevision:z.number().int().positive().safe(),monitorRevision:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const epochsSchema=z.array(PolicyCoverageApprovalEpochSchema).max(64).refine(values=>new Set(values.map(value=>value.sourceId)).size===values.length);
export const StateSchema=z.object({version:z.literal(1),tenantId:z.string(),registryId:z.string(),sequence:z.number().int().positive(),observationId:z.string().uuid(),
  observation:PolicyCoverageObservationSchema,bound:interval.nullable(),lastGood:interval.optional(),firstBad:interval.optional(),confirmedThrough:interval.optional(),
  recovery:interval.optional(),unknownGap:interval.optional(),episodeId:z.string().uuid().optional(),openingObservationId:z.string().uuid().optional(),approvalEpochs:epochsSchema.optional(),previousHash:z.string().regex(/^[a-f0-9]{64}$/),cutHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export type PolicyCoverageState=z.infer<typeof StateSchema>;
export interface PolicyCoverageObservationPort{observe(input:PolicyCoverageObservationRequest):Promise<PolicyCoverageObservation>}
/** Stores observations only: neither a physical outage claim nor a policy duration evaluator. */
export class PolicyCoverageObserver{
  constructor(private readonly connection:Connection,private readonly port:PolicyCoverageObservationPort,
    private readonly kernel:()=>Promise<KernelClockSample|null>=readKernelClockSample){}
  private async indexes(){
    const expected:[string,string,Record<string,number>][]=[[POLICY_COVERAGE_CURRENT_MODEL,'policy_coverage_current_scope_v1',{tenantId:1,registryId:1}],[POLICY_COVERAGE_JOURNAL_MODEL,'policy_coverage_journal_scope_sequence_v1',{tenantId:1,registryId:1,sequence:1}],[POLICY_COVERAGE_JOURNAL_MODEL,'policy_coverage_journal_identity_v1',{tenantId:1,observationId:1}]];
    // Intentionally no caller session: Mongo index metadata commands are forbidden inside transactions.
    for(const [name,index,keys]of expected){const indexes=await this.connection.model(name).collection.indexes();if(!indexes.some(value=>value.name===index&&value.unique===true&&hash(value.key)===hash(keys)&&!value.partialFilterExpression&&!value.sparse))throw new Error('policy_coverage_index_unavailable');}
  }
  async sample(raw:unknown,rawEpochs:unknown=[],rawMonitors:unknown=[]){
    const input=PolicyCoverageObservationRequestSchema.parse(raw),approvalEpochs=epochsSchema.parse(rawEpochs).sort((a,b)=>a.sourceId.localeCompare(b.sourceId)),monitors=z.array(PolicyCoverageMonitorSchema).max(64).parse(rawMonitors);
    if(monitors.some(monitor=>monitor.tenantId!==input.tenantId||monitor.registryId!==input.registryId||!approvalEpochs.some(epoch=>epoch.sourceId===monitor.sourceId&&epoch.sourceRevision===monitor.sourceRevision&&epoch.monitorRevision===monitor.monitorRevision)))throw new Error('policy_coverage_monitor_scope_mismatch');
    await this.indexes();
    if(monitors.length){const indexes=await this.connection.model(POLICY_COVERAGE_DELIVERY_MODEL).collection.indexes();
      if(!indexes.some(value=>value.name==='policy_coverage_delivery_episode_v1'&&value.unique===true&&hash(value.key)===hash({tenantId:1,registryId:1,sourceId:1,episodeId:1})&&!value.partialFilterExpression&&!value.sparse))throw new Error('policy_coverage_delivery_index_unavailable');}
    const before=await this.kernel();let observation:PolicyCoverageObservation;
    try{observation=PolicyCoverageObservationSchema.parse(await this.port.observe(input));}catch{observation={version:1,tenantId:input.tenantId,registryId:input.registryId,state:'unknown',reason:'control_unavailable'};}
    const after=await this.kernel();
    if(observation.tenantId!==input.tenantId||observation.registryId!==input.registryId||observation.state!=='unknown'&&observation.scope&&observation.scope.streamPolicyVersion!==input.expectedStreamPolicyVersion)throw new Error('policy_coverage_scope_mismatch');
    // captureClockBound is reused only as a synchronous observation bracket, never as an AI frame receipt.
    const captured=before?new Date(Number(BigInt(before.realtimeNs)/1000000n)).toISOString():'';
    const bound=before&&after&&before.bootId===after.bootId?captureClockBound(before,after,captured):null;
    const verified=bound&&before&&after?PolicyCoverageBoundSchema.parse({lowerAt:bound.lowerAt,upperAt:bound.upperAt,errorMs:bound.errorMs,bootId:before.bootId,monotonicNs:after.monotonicAfterNs}):null;
    if(!verified)observation={version:1,tenantId:input.tenantId,registryId:input.registryId,state:'unknown',reason:'control_unavailable'};
    const session=await this.connection.startSession();try{
      const result=await session.withTransaction(async()=>{
        await touchMeasurementTenant(this.connection,session,input.tenantId);
        const current=this.connection.model<{tenantId:string;registryId:string;sequence:number;data:unknown}>(POLICY_COVERAGE_CURRENT_MODEL),journal=this.connection.model<{tenantId:string;registryId:string;sequence:number;observationId:string;data:unknown}>(POLICY_COVERAGE_JOURNAL_MODEL),scope={tenantId:input.tenantId,registryId:input.registryId};
        const row=await current.findOne(scope).session(session).lean().exec(),old=row?StateSchema.parse(row.data):undefined;
        const next=this.advance(input,observation,verified,old,approvalEpochs);
        await journal.create([{...scope,sequence:next.sequence,observationId:next.observationId,data:next}],{session});
        if(old){const changed=await current.updateOne({...scope,sequence:old.sequence},{$set:{sequence:next.sequence,data:next}},{session});if(changed.modifiedCount!==1)throw new Error('policy_coverage_cas_conflict');}
        else await current.create([{...scope,sequence:next.sequence,data:next}],{session});
        if(monitors.length&&old?.observation.state==='ready'&&next.observation.state==='not_ready'&&next.openingObservationId===next.observationId&&next.episodeId&&next.firstBad&&next.observation.scope){
          const delivery=this.connection.model(POLICY_COVERAGE_DELIVERY_MODEL);
          for(const monitor of monitors){
            if(monitor.siteId!==next.observation.scope.siteId||!old.approvalEpochs?.some(epoch=>epoch.sourceId===monitor.sourceId&&epoch.sourceRevision===monitor.sourceRevision&&epoch.monitorRevision===monitor.monitorRevision))continue;
            const key={...scope,sourceId:monitor.sourceId,episodeId:next.episodeId};
            const data={status:'opening_pending',monitor,openingObservationId:next.observationId,openingCutHash:next.cutHash,scopeHash:hash(next.observation.scope),sourceTs:next.firstBad.lowerAt};
            await delivery.updateOne(key,{$setOnInsert:{sequence:next.sequence,nextAttemptAt:new Date(Date.now()),data}},{upsert:true,session});
          }
        }
        return {value:next};
      },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
      if(!result)throw new Error('policy_coverage_commit_unconfirmed');return result.value;
    }finally{await session.endSession();}
  }
  private advance(input:PolicyCoverageObservationRequest,observation:PolicyCoverageObservation,bound:PolicyCoverageBound|null,old:PolicyCoverageState|undefined,approvalEpochs:z.infer<typeof epochsSchema>):PolicyCoverageState{
    if(old&&hash({...old,cutHash:undefined})!==old.cutHash)throw new Error('policy_coverage_cut_tampered');
    const sameScope=old?.observation.scope&&observation.scope&&hash(old.observation.scope)===hash(observation.scope);
    const continuous=!!(sameScope&&bound&&old?.bound&&bound.bootId===old.bound.bootId&&BigInt(bound.monotonicNs)>BigInt(old.bound.monotonicNs)&&
      bound.lowerAt>=old.bound.lowerAt&&bound.upperAt-old.bound.lowerAt<=MAX_GAP_MS);
    const next:Omit<PolicyCoverageState,'cutHash'>={version:1,tenantId:input.tenantId,registryId:input.registryId,sequence:(old?.sequence??0)+1,observationId:randomUUID(),observation,bound,approvalEpochs,previousHash:old?.cutHash??'0'.repeat(64)};
    if(observation.state==='unknown'||!bound){if(bound)next.unknownGap=bound;}
    else if(observation.state==='ready'){
      next.lastGood=bound;if(old?.episodeId)next.recovery=bound;
    }else{
      // A gap/boot/current-config change cannot preserve an old loss onset or manufacture continuation.
      if(continuous&&old?.observation.state==='not_ready'&&old.firstBad&&old.episodeId){next.lastGood=old.lastGood;next.firstBad=old.firstBad;next.confirmedThrough=bound;next.episodeId=old.episodeId;next.openingObservationId=old.openingObservationId;}
      else if(continuous&&old?.observation.state==='ready'&&old.lastGood){next.lastGood=old.lastGood;next.firstBad=bound;next.confirmedThrough=bound;next.episodeId=randomUUID();next.openingObservationId=next.observationId;}
      else next.unknownGap=bound; // already absent at startup is not a newly observed loss.
    }
    return StateSchema.parse({...next,cutHash:hash({...next,cutHash:undefined})});
  }
  async lastStreamVersion(tenantId:string,registryId:string){
    const row=await this.connection.model<{tenantId:string;registryId:string;sequence:number;data:unknown}>(POLICY_COVERAGE_CURRENT_MODEL).findOne({tenantId,registryId}).readConcern('majority').lean().exec();
    if(!row)return 1;const state=StateSchema.parse(row.data);if(hash({...state,cutHash:undefined})!==state.cutHash)throw new Error('policy_coverage_cut_tampered');
    return state.observation.scope?.streamPolicyVersion??1;
  }
  async opening(state:PolicyCoverageState){
    if(!state.episodeId||!state.openingObservationId)return null;
    const row=await this.connection.model<{tenantId:string;registryId:string;sequence:number;observationId:string;data:unknown}>(POLICY_COVERAGE_JOURNAL_MODEL).findOne({tenantId:state.tenantId,registryId:state.registryId,observationId:state.openingObservationId}).readConcern('majority').lean().exec();
    if(!row)return null;const opening=StateSchema.parse(row.data);
    return opening.episodeId===state.episodeId&&opening.openingObservationId===opening.observationId&&opening.firstBad&&hash({...opening,cutHash:undefined})===opening.cutHash?opening:null;
  }
  /** Retained journal read only; freshness/config/approval revalidation are mandatory before action. */
  async current(input:PolicyCoverageObservationRequest,session?:ClientSession){
    if(session&&!session.inTransaction())throw new Error('policy_coverage_transaction_required');await this.indexes();
    const row=await this.connection.model<{tenantId:string;registryId:string;sequence:number;data:unknown}>(POLICY_COVERAGE_CURRENT_MODEL).findOne({tenantId:input.tenantId,registryId:input.registryId}).session(session??null).lean().exec();
    if(!row)return null;const value=StateSchema.parse(row.data);if(hash({...value,cutHash:undefined})!==value.cutHash)throw new Error('policy_coverage_cut_tampered');
    if(value.observation.scope?.streamPolicyVersion!==input.expectedStreamPolicyVersion)return null;
    if(session)await touchMeasurementTenant(this.connection,session,input.tenantId);return value;
  }
}
