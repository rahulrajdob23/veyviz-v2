import {ExternalPolicyEvidenceOwner} from './external-policy-evidence-owner';
import {externalFact,policy,T0} from '../response-policy/response-policy.test-fixtures';
import type {SourceActionableReference} from './notification-decisions.contract';

// Synthetic owner-port mechanics only. These fixtures establish no health or clock provider capability.
const source:SourceActionableReference={kind:'source_actionable',contractVersion:'alerts.source-actionable.v1',tenantId:'tenant',registryId:'camera-b',id:'source-fact',hash:'a'.repeat(64)};
const request={source,sourceSnapshotHash:'b'.repeat(64),policy:policy()};
const unverified=()=>({input:{fact:externalFact({clockVerified:false}),authorityRef:'synthetic-unverified-owner',validUntil:T0+60000},source,
  classification:{sourceId:'obstruction',revision:'synthetic-revision',typeKey:'obstruction-type',domainClass:'operational',registryId:'camera-b',location:policy().location},
  observation:{ownerRef:'synthetic-owner',recordRef:'synthetic-record',recordHash:'c'.repeat(64),sourceTs:T0,receivedAt:T0+1,onsetLowerAt:T0,onsetUpperAt:T0,confirmedLowerAt:T0,confirmedUpperAt:T0}});
it('does not deserialize payload completeness/clock flags into an owner capability',async()=>{
  const owner=new ExternalPolicyEvidenceOwner(async()=>({clockVerified:true,complete:true,occurredAt:T0}));
  expect(await owner.prepare(request)).toBeNull();expect(owner.inspect({})).toBeNull();
});
it('privately retains owner results, rejects cloned capabilities and never upgrades unverified clock state',async()=>{
  const evidence=unverified(),owner=new ExternalPolicyEvidenceOwner(async()=>evidence),capability=await owner.prepare(request);
  if(!capability)throw new Error('synthetic port fixture unavailable');
  expect(owner.inspect(capability)?.input.fact.clockVerified).toBe(false);expect(owner.inspect({...capability})).toBeNull();
  evidence.input.fact.clockVerified=true;expect(owner.inspect(capability)?.input.fact.clockVerified).toBe(false);
  const retained=owner.inspect(capability);if(!retained)throw new Error('retained fixture unavailable');retained.input.fact.clockVerified=true;
  expect(owner.inspect(capability)?.input.fact.clockVerified).toBe(false);
});
it('holds owner source-reference mismatch and unavailable source',async()=>{
  const bad=unverified();bad.source={...source,tenantId:'foreign'};
  expect(await new ExternalPolicyEvidenceOwner(async()=>bad).prepare(request)).toBeNull();
  expect(await new ExternalPolicyEvidenceOwner(async()=>null).prepare(request)).toBeNull();
});
