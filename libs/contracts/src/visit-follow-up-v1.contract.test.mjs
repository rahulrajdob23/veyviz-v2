import test from 'node:test';
import assert from 'node:assert/strict';
import {VisitFollowUpBindingSchema,VisitFollowUpReceiptSchema,VisitFollowUpReceiptReadSchema,VisitFollowUpCreateReceiptSchema} from '../dist/visit-follow-up-v1.js';
const binding={sourceId:'approved-source',sourceRevision:1,sourceApprovalHash:'b'.repeat(64),policyId:'policy',policyRevision:2,policyHash:'a'.repeat(64),label:'Visitor response',
  location:{kind:'camera',id:'camera',siteId:'site',revision:'location-revision'},typeKey:'visit-missed',registryId:'camera',registryIds:['camera'],siteId:'site'};
const sample={version:1,state:'synchronized',bootId:'00000000-0000-4000-8000-000000000000',realtimeNs:'1000000000',monotonicBeforeNs:'1',monotonicAfterNs:'2',maxErrorUs:100,precisionUs:1,resolutionNs:1};
const receipt={version:1,tenantId:'tenant',factId:'fact',visitId:'visit',areaId:'area',cycleId:'cycle',visitVersion:2,deadlineAt:100,occurredAt:200,clockProof:{before:sample,after:sample},binding};
test('accepts the exact owner visit binding and immutable missed receipt',()=>{
  assert.deepEqual(VisitFollowUpBindingSchema.parse(binding),binding);assert.deepEqual(VisitFollowUpReceiptSchema.parse(receipt),receipt);
  assert.deepEqual(VisitFollowUpReceiptReadSchema.parse({tenantId:'tenant',factId:'fact',internalToken:'token'}),{tenantId:'tenant',factId:'fact',internalToken:'token'});
});
test('rejects foreign site, invalid deadline and caller-supplied extra facts',()=>{
  assert.equal(VisitFollowUpBindingSchema.safeParse({...binding,siteId:'other'}).success,false);
  assert.equal(VisitFollowUpReceiptSchema.safeParse({...receipt,deadlineAt:201}).success,false);
  assert.equal(VisitFollowUpReceiptSchema.safeParse({...receipt,sourceEventId:'invented'}).success,false);
});

test('Visit create acknowledgement is exact and rejects extra fields and empty identities',()=>{
 const value={accepted:true,tenantId:'tenant',factId:'fact',eventId:'event'};
 assert.deepEqual(VisitFollowUpCreateReceiptSchema.parse(value),value);
 for(const invalid of [{...value,accepted:false},{...value,tenantId:''},{...value,eventId:'event',internalToken:'unexpected'}])assert.equal(VisitFollowUpCreateReceiptSchema.safeParse(invalid).success,false);
});
