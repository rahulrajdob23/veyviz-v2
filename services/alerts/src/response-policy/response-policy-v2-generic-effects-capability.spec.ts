import {bindV2GenericInitialEffects,isV2GenericInitialEffects} from './response-policy-v2-generic-capability';

it('rejects caller-created objects and refuses an effect token without the actual point owner',()=>{
  const connection={} as never,forged={};
  expect(isV2GenericInitialEffects(forged,connection)).toBe(false);
  expect(()=>bindV2GenericInitialEffects(connection,forged,{} as never,{} as never,{} as never,{} as never,{} as never)).toThrow('response_policy_v2_generic_effect_capability_unavailable');
});
