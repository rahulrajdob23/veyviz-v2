import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import {validCoverageChain} from './policy-coverage-chain';
import {StateSchema} from './policy-coverage-observer';

const id='11111111-1111-4111-8111-111111111111', boot='22222222-2222-4222-8222-222222222222';
const bound=(at:number)=>({lowerAt:at,upperAt:at+1,errorMs:1,bootId:boot,monotonicNs:String(at)});
const scope={tenantId:'tenant',registryId:'camera',siteId:'site',agentId:'agent',cameraId:'camera',streamPolicyVersion:1,streamPolicyHash:'a'.repeat(64),variant:'sd',expectedPublishing:'continuous'};
const body={version:1,tenantId:'tenant',registryId:'camera',sequence:1,observationId:id,
  observation:{version:1,tenantId:'tenant',registryId:'camera',state:'not_ready',scope},bound:bound(100),lastGood:bound(90),firstBad:bound(100),confirmedThrough:bound(100),episodeId:id,openingObservationId:id,previousHash:'0'.repeat(64)};
const opening=StateSchema.parse({...body,cutHash:ruleEpisodeHash({...body,cutHash:undefined})});
const envelope=()=>({tenantId:'tenant',registryId:'camera',sequence:1,observationId:id,data:structuredClone(opening)});

describe('coverage journal chain integrity',()=>{
  it('accepts only an anchored, intact row with matching envelope',()=>{
    expect(validCoverageChain([envelope()],opening,opening)).toBe(true);
    for(const field of ['tenantId','registryId','sequence','observationId'] as const){
      expect(validCoverageChain([{...envelope(),[field]:'foreign'}],opening,opening)).toBe(false);
    }
    expect(validCoverageChain([{...envelope(),data:{...opening,sequence:2}}],opening,opening)).toBe(false);
    expect(validCoverageChain([envelope()],{...opening,cutHash:'f'.repeat(64)},opening)).toBe(false);
  });
  it('rejects gaps, reordered observations and changed scope',()=>{
    const make=(at:number,changes:Record<string,unknown>={})=>{
      const next={...body,...changes,sequence:2,observationId:'33333333-3333-4333-8333-333333333333',bound:bound(at),confirmedThrough:bound(at),previousHash:opening.cutHash};
      const data=StateSchema.parse({...next,cutHash:ruleEpisodeHash({...next,cutHash:undefined})});
      return {tenantId:data.tenantId,registryId:data.registryId,sequence:data.sequence,observationId:data.observationId,data};
    };
    const good=make(110);expect(validCoverageChain([envelope(),good],opening,good.data)).toBe(true);
    const gap=make(30101);expect(validCoverageChain([envelope(),gap],opening,gap.data)).toBe(false);
    const backwards=make(99);expect(validCoverageChain([envelope(),backwards],opening,backwards.data)).toBe(false);
    const foreign=make(110,{observation:{...body.observation,scope:{...scope,streamPolicyVersion:2}}});
    expect(validCoverageChain([envelope(),foreign],opening,foreign.data)).toBe(false);
  });
});
