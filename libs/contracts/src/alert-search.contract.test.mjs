import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { ALERT_SEARCH_TYPE_CODES, AlertSearchTypeAliasesSchema, AlertSearchTypeAliasesHttpSchema } = require('../dist/alert-search.js');
const { MobileV1AlertQuerySchema, MobileV1AlertAggregateQuerySchema, MobileV1AlertQueryHttpSchema, MobileV1AlertAggregateQueryHttpSchema } = require('../dist/mobile-v1.js');

test('HTTP comma codec becomes an identical bounded unique array for mobile RPC and raw aggregate', () => {
  const aliases = 'intrusion_detected,intrusion,intrusion';
  assert.deepEqual(AlertSearchTypeAliasesHttpSchema.parse(aliases), ['intrusion_detected', 'intrusion']);
  for (const [schema, rpcSchema] of [[MobileV1AlertQueryHttpSchema, MobileV1AlertQuerySchema], [MobileV1AlertAggregateQueryHttpSchema, MobileV1AlertAggregateQuerySchema]]) {
    const decoded = schema.parse({ search: 'تم رصد تسلل', searchTypeAliases: aliases });
    assert.equal(decoded.search, 'تم رصد تسلل');
    assert.deepEqual(decoded.searchTypeAliases, ['intrusion_detected', 'intrusion']);
    assert.deepEqual(rpcSchema.parse(decoded).searchTypeAliases, decoded.searchTypeAliases);
    assert.equal(schema.safeParse(decoded).success, false, 'HTTP accepts exactly one comma-separated string, not repeated values');
    assert.equal(rpcSchema.safeParse({ search: 'query', searchTypeAliases: aliases }).success, false, 'RPC aliases must be an array');
    for (const bad of ['unknown_custom_type', 'intrusion,,fight', '$where', Array(26).fill('intrusion').join(','), ['intrusion', 'fight']]) {
      assert.equal(schema.safeParse({ search: 'query', searchTypeAliases: bad }).success, false);
    }
    assert.equal(schema.safeParse({ searchTypeAliases: ['intrusion'] }).success, false);
    assert.equal(schema.safeParse({ search: ' ', searchTypeAliases: ['intrusion'] }).success, false);
    assert.equal(schema.safeParse({ search: 'unchanged [custom].*' }).success, true);
  }
  assert.equal(AlertSearchTypeAliasesSchema.safeParse('intrusion').success, false, 'owner RPC arrays stay arrays');
  assert.equal(AlertSearchTypeAliasesSchema.parse([...ALERT_SEARCH_TYPE_CODES]).length, 25);
  assert.equal(AlertSearchTypeAliasesSchema.safeParse([...ALERT_SEARCH_TYPE_CODES, 'intrusion']).success, false);
});
