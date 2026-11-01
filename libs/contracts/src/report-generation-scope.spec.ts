import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {reportGenerationScopeSchema} from './report-generation-scope';
test('generation authority is explicit, bounded and rejects forged extra fields or duplicate cameras', () => {
  const scope={tenantId:'tenant-a',principalId:'viewer-a',allowedCameraIds:['registry-a'],tenantWideAuthority:false};
  assert.deepEqual(reportGenerationScopeSchema.parse(scope),scope);
  for(const value of [{...scope,tenantWideAuthority:undefined},{...scope,allowedCameraIds:['registry-a','registry-a']},
    {...scope,principalId:''},{...scope,allowedCameraIds:['a'.repeat(257)]},{...scope,permissions:['*']}])
    assert.equal(reportGenerationScopeSchema.safeParse(value).success,false);
});
