import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import {StateSchema,type PolicyCoverageState} from './policy-coverage-observer';
const MAX_GAP_MS=30000;
export function validCoverageChain(chain:Array<{tenantId:unknown;registryId:unknown;sequence:unknown;observationId:unknown;data:unknown}>,opening:PolicyCoverageState,state:PolicyCoverageState){
 if(chain.length!==state.sequence-opening.sequence+1)return false;
 let previous:PolicyCoverageState|undefined;
 for(const row of chain){const parsed=StateSchema.safeParse(row.data);if(!parsed.success)return false;const value=parsed.data;
  if(row.tenantId!==value.tenantId||row.registryId!==value.registryId||row.sequence!==value.sequence||row.observationId!==value.observationId||
    !previous&&(value.sequence!==opening.sequence||value.cutHash!==opening.cutHash||value.observationId!==opening.observationId)||
    ruleEpisodeHash({...value,cutHash:undefined})!==value.cutHash||value.tenantId!==state.tenantId||value.registryId!==state.registryId||value.episodeId!==state.episodeId||value.openingObservationId!==opening.observationId||value.observation.state!=='not_ready'||!value.bound||!value.firstBad||!value.lastGood||!value.confirmedThrough||
    ruleEpisodeHash(value.observation.scope)!==ruleEpisodeHash(state.observation.scope)||ruleEpisodeHash(value.firstBad)!==ruleEpisodeHash(opening.firstBad)||ruleEpisodeHash(value.lastGood)!==ruleEpisodeHash(opening.lastGood)||
    ruleEpisodeHash(value.confirmedThrough)!==ruleEpisodeHash(value.bound)||
    previous&&(!previous.bound||value.sequence!==previous.sequence+1||value.previousHash!==previous.cutHash||value.bound.bootId!==previous.bound.bootId||BigInt(value.bound.monotonicNs)<=BigInt(previous.bound.monotonicNs)||value.bound.lowerAt<previous.bound.lowerAt||value.bound.upperAt-previous.bound.lowerAt>MAX_GAP_MS))return false;
  previous=value;
 }
 return previous?.cutHash===state.cutHash;
}
