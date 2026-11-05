import type {Connection} from 'mongoose';
import {ruleEpisodeHash as hash} from '@veyviz/contracts/dist/rule-episode-v1';
import {PolicyCoverageImmutableRequestSchema,PolicyCoverageImmutableIntervalSchema,PolicyCoverageTransitionRequestSchema,PolicyCoverageTransitionSchema} from '@veyviz/contracts/dist/policy-coverage-immutable-v1';
import {StateSchema,type PolicyCoverageState} from './policy-coverage-observer';
import {POLICY_COVERAGE_JOURNAL_MODEL} from '../models/policy-coverage-observation.model';
import {validCoverageChain} from './policy-coverage-chain';

type Row={tenantId:unknown;registryId:unknown;sequence:unknown;observationId:unknown;data:unknown};
type JournalRow={tenantId:string;registryId:string;sequence:number;observationId:string;data:unknown};
const envelope=(row:Row,value:PolicyCoverageState)=>row.tenantId===value.tenantId&&row.registryId===value.registryId&&row.sequence===value.sequence&&row.observationId===value.observationId;

/** Returns only an immutable observed interval, never current state or dispatch authority. */
export class PolicyCoverageImmutableReader{
 constructor(private readonly connection:Connection){}
 async transition(raw:unknown){
  const request=PolicyCoverageTransitionRequestSchema.parse(raw),{transitionObservationId,transitionCutHash,...intervalRequest}=request;
  const interval=await this.read(intervalRequest);if(!interval)return null;
  const model=this.connection.model<JournalRow>(POLICY_COVERAGE_JOURNAL_MODEL),scope={tenantId:request.tenantId,registryId:request.registryId};
  const terminal=await model.findOne({...scope,observationId:request.terminalObservationId}).readConcern('majority').lean().exec();
  const row=await model.findOne({...scope,observationId:transitionObservationId}).readConcern('majority').lean().exec();
  const prior=StateSchema.safeParse(terminal?.data),next=StateSchema.safeParse(row?.data);
  if(!terminal||!row||!prior.success||!next.success||!envelope(terminal,prior.data)||!envelope(row,next.data)||prior.data.cutHash!==request.terminalCutHash||
    next.data.cutHash!==transitionCutHash||hash({...next.data,cutHash:undefined})!==next.data.cutHash||next.data.sequence!==prior.data.sequence+1||
    next.data.previousHash!==prior.data.cutHash||next.data.tenantId!==request.tenantId||next.data.registryId!==request.registryId||
    !['ready','unknown'].includes(next.data.observation.state))return null;
  if(next.data.observation.state==='unknown')return PolicyCoverageTransitionSchema.parse({interval,transitionObservationId,transitionCutHash,sequence:next.data.sequence,state:'unknown'});
  if(!next.data.approvalEpochs?.some(epoch=>hash(epoch)===hash(request.approvalEpoch))||!next.data.bound||!next.data.recovery||hash(next.data.bound)!==hash(next.data.recovery)||hash(next.data.observation.scope)!==hash(interval.scope)||
    !prior.data.bound||next.data.bound.bootId!==prior.data.bound.bootId||BigInt(next.data.bound.monotonicNs)<=BigInt(prior.data.bound.monotonicNs)||
    next.data.bound.lowerAt<prior.data.bound.lowerAt||next.data.bound.upperAt-prior.data.bound.lowerAt>30000)return null;
  return PolicyCoverageTransitionSchema.parse({interval,transitionObservationId,transitionCutHash,sequence:next.data.sequence,state:'ready',
    observedLowerAt:next.data.bound.lowerAt,observedUpperAt:next.data.bound.upperAt});
 }
 async read(raw:unknown){
  const request=PolicyCoverageImmutableRequestSchema.parse(raw),model=this.connection.model<JournalRow>(POLICY_COVERAGE_JOURNAL_MODEL);
  const tenant=await this.connection.model<{tenantId:string;kind:string;purgedAt?:unknown}>('MeasurementWorkFence').findOne({tenantId:request.tenantId,kind:'tenant_control'}).readConcern('majority').lean().exec();
  if(!tenant||tenant.purgedAt)return null;
  const scope={tenantId:request.tenantId,registryId:request.registryId};
  const rows=await model.find({...scope,observationId:{$in:[request.openingObservationId,request.terminalObservationId]}}).readConcern('majority').lean().exec();
  const openRow=rows.find(row=>row.observationId===request.openingObservationId),endRow=rows.find(row=>row.observationId===request.terminalObservationId);
  if(!openRow||!endRow)return null;
  const open=StateSchema.safeParse(openRow.data),end=StateSchema.safeParse(endRow.data);
  // shortcut: intervals longer than 300 samples hold, upgrade to a bounded owner summary for longer episodes.
  if(!open.success||!end.success||!envelope(openRow,open.data)||!envelope(endRow,end.data)||open.data.cutHash!==request.openingCutHash||end.data.cutHash!==request.terminalCutHash||
    open.data.episodeId!==request.episodeId||open.data.openingObservationId!==open.data.observationId||!open.data.firstBad||!open.data.lastGood||!open.data.bound||
    !end.data.bound||!end.data.confirmedThrough||!end.data.observation.scope||end.data.sequence<open.data.sequence||end.data.sequence-open.data.sequence>300||
    hash(open.data.firstBad)!==hash(open.data.bound))return null;
  const priorRow=await model.findOne({...scope,sequence:open.data.sequence-1}).readConcern('majority').lean().exec();
  const prior=StateSchema.safeParse(priorRow?.data);
  if(!priorRow||!prior.success||!envelope(priorRow,prior.data)||!prior.data.approvalEpochs?.some(epoch=>hash(epoch)===hash(request.approvalEpoch))||prior.data.observation.state!=='ready'||!prior.data.bound||!prior.data.lastGood||
    hash({...prior.data,cutHash:undefined})!==prior.data.cutHash||open.data.previousHash!==prior.data.cutHash||hash(prior.data.bound)!==hash(open.data.lastGood)||
    hash(prior.data.lastGood)!==hash(prior.data.bound)||hash(prior.data.observation.scope)!==hash(open.data.observation.scope)||
    prior.data.bound.bootId!==open.data.bound.bootId||BigInt(prior.data.bound.monotonicNs)>=BigInt(open.data.bound.monotonicNs)||
    open.data.bound.lowerAt<prior.data.bound.lowerAt||open.data.bound.upperAt-prior.data.bound.lowerAt>30000)return null;
  const chain=await model.find({...scope,sequence:{$gte:open.data.sequence,$lte:end.data.sequence}}).sort({sequence:1}).limit(302).readConcern('majority').lean().exec();
  if(!validCoverageChain(chain,open.data,end.data)||chain.some(row=>{const parsed=StateSchema.safeParse(row.data);return !parsed.success||!parsed.data.approvalEpochs?.some(epoch=>hash(epoch)===hash(request.approvalEpoch));}))return null;
  return PolicyCoverageImmutableIntervalSchema.parse({quality:'immutable_observed_interval',tenantId:request.tenantId,registryId:request.registryId,episodeId:request.episodeId,
    openingObservationId:open.data.observationId,openingCutHash:open.data.cutHash,terminalObservationId:end.data.observationId,terminalCutHash:end.data.cutHash,approvalEpoch:request.approvalEpoch,
    scope:end.data.observation.scope,onsetLowerAt:open.data.lastGood.lowerAt,onsetUpperAt:open.data.firstBad.upperAt,firstBadLowerAt:open.data.firstBad.lowerAt,
    positiveSince:open.data.firstBad.upperAt,confirmedThrough:end.data.confirmedThrough.lowerAt,confirmedLowerAt:end.data.confirmedThrough.lowerAt,
    confirmedUpperAt:end.data.confirmedThrough.upperAt,clockErrorMs:Math.max(Math.ceil((open.data.firstBad.upperAt-open.data.lastGood.lowerAt)/2),
      end.data.confirmedThrough.upperAt-end.data.confirmedThrough.lowerAt),maxGapMs:30000});
 }
}
