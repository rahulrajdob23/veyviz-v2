import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {reportGenerationScopeSchema, reportGenerationQueueSchema, reportGenerationQuerySchema} from './report-generation-scope';
test('generation authority is explicit, bounded and rejects forged extra fields or duplicate cameras', () => {
  const scope={tenantId:'tenant-a',principalId:'viewer-a',allowedCameraIds:['registry-a'],tenantWideAuthority:false};
  assert.deepEqual(reportGenerationScopeSchema.parse(scope),scope);
  for(const value of [{...scope,tenantWideAuthority:undefined},{...scope,allowedCameraIds:['registry-a','registry-a']},
    {...scope,principalId:''},{...scope,allowedCameraIds:['a'.repeat(257)]},{...scope,permissions:['*']}])
    assert.equal(reportGenerationScopeSchema.safeParse(value).success,false);
});

test('queued report transport preserves the exact window and refuses forged authority and unbounded inputs', () => {
  const input={idempotencyKey:'report-key-1',site:'site-a',from:'2026-10-25T00:00:00.000Z',to:'2026-10-25T03:00:00.000Z',timezone:'Europe/London',targetRevision:7};
  assert.deepEqual(reportGenerationQueueSchema.parse(input),input);
  assert.equal(reportGenerationQuerySchema.safeParse({operation:'queue',input}).success,true);
  for(const value of [{...input,allowedCameraIds:['foreign']},{...input,tenantWideAuthority:true},
    {...input,targetRevision:-1},{...input,targetRevision:1.5},{...input,from:input.to},
    {...input,timezone:'Invalid/Zone'},{...input,from:'2020-01-01T00:00:00.000Z'}])
    assert.equal(reportGenerationQueueSchema.safeParse(value).success,false);
  assert.equal(reportGenerationQuerySchema.safeParse({operation:'read',reportRunId:'run-a',principalId:'other'}).success,false);
});
