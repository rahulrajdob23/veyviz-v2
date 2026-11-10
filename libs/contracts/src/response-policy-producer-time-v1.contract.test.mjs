import test from 'node:test';
import assert from 'node:assert/strict';
import {GenericHttpTimeAssumptionsSchema,PolicyProducerTimeReadRequestSchema,PolicyProducerTimeSaveRequestSchema,PolicyProducerTimeResultSchema} from '../dist/response-policy-producer-time-v1.js';

const assumptions={version:'veyviz.generic-event-time.v1',configId:'clock-profile',configRevision:'revision-1',
  unit:'unix_epoch_milliseconds',precisionMs:1,clockErrorMs:0,maxFutureSkewMs:1000,maxAdmissionAgeMs:60000};
const scope={registryId:'camera-a',clientId:'producer-a'};
const save={...scope,expectedRevision:0,enabled:true,assumptions};

test('keeps configured producer limits explicit and readback identical without implying runtime availability',()=>{
  assert.deepEqual(PolicyProducerTimeSaveRequestSchema.parse(save),save);
  const profile={...scope,revision:1,enabled:true,assumptions};
  assert.deepEqual(PolicyProducerTimeResultSchema.parse({data:profile,orderedRuntimeAvailable:false}),{data:profile,orderedRuntimeAvailable:false});
  assert.deepEqual(PolicyProducerTimeResultSchema.parse({data:null,orderedRuntimeAvailable:false}),{data:null,orderedRuntimeAvailable:false});
});

test('rejects forged authority, unknown profile fields and invalid compare-and-swap revisions',()=>{
  for(const field of ['tenantId','actorId','actorType','permissionId','allowedCameraIds','internalToken']){
    assert.equal(PolicyProducerTimeReadRequestSchema.safeParse({...scope,[field]:'forged'}).success,false);
    assert.equal(PolicyProducerTimeSaveRequestSchema.safeParse({...save,[field]:'forged'}).success,false);
  }
  for(const expectedRevision of [-1,1.5,Number.MAX_SAFE_INTEGER+1])assert.equal(PolicyProducerTimeSaveRequestSchema.safeParse({...save,expectedRevision}).success,false);
  assert.equal(PolicyProducerTimeResultSchema.safeParse({data:{...scope,revision:1,enabled:true,assumptions,principalId:'private'},orderedRuntimeAvailable:false}).success,false);
});

test('does not invent producer clock limits or accept payload-selected timing authority',()=>{
  for(const field of ['precisionMs','clockErrorMs','maxFutureSkewMs','maxAdmissionAgeMs']){
    for(const invalid of [-1,Infinity,NaN,8_640_000_000_000_001])assert.equal(GenericHttpTimeAssumptionsSchema.safeParse({...assumptions,[field]:invalid}).success,false);
    const missing={...assumptions};delete missing[field];assert.equal(GenericHttpTimeAssumptionsSchema.safeParse(missing).success,false);
  }
  assert.equal(GenericHttpTimeAssumptionsSchema.safeParse({...assumptions,precisionMs:0}).success,false);
  assert.equal(GenericHttpTimeAssumptionsSchema.safeParse({...assumptions,configRevision:' revision-1'}).success,false);
  assert.equal(GenericHttpTimeAssumptionsSchema.safeParse({...assumptions,unit:'seconds'}).success,false);
  assert.equal(GenericHttpTimeAssumptionsSchema.safeParse({...assumptions,conditionWindowMs:0}).success,false);
});
