import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { readViewerDeliveryPolicy, parseViewerDeliveryPolicy } = require('../../dist/domain/viewer-delivery-policy.js');
test('product default prefers peers for SD and HD; JPEG is SD-only', () => {
  const p = readViewerDeliveryPolicy(undefined);
  assert.deepEqual(p.variants.sd, ['p2p','turn','cloud','jpeg']);
  assert.deepEqual(p.variants.hd_source, ['p2p','turn','cloud']);
  assert.equal(p.startupDeadlineMs, 15000);
});
test('configured route exclusions and order survive without invented fallback', () => {
  const p = readViewerDeliveryPolicy(undefined);
  p.revision = 2; p.variants.sd = ['p2p']; p.variants.hd_source = ['cloud'];
  assert.deepEqual(readViewerDeliveryPolicy(JSON.stringify(p)), p);
});
test('missing/malformed browser policy, invalid HD JPEG and unbounded deadlines fail', () => {
  for (const input of [undefined, {}, {...readViewerDeliveryPolicy(undefined), revision:0},
    {...readViewerDeliveryPolicy(undefined), startupDeadlineMs:16000},
    {...readViewerDeliveryPolicy(undefined), variants:{sd:['p2p'],hd_source:['jpeg']}}]) {
    assert.throws(() => parseViewerDeliveryPolicy(input));
  }
  assert.throws(() => readViewerDeliveryPolicy('invalid'));
});
