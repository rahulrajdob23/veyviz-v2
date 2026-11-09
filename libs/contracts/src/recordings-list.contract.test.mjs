import test from 'node:test';
import assert from 'node:assert/strict';
import commands from '../dist/api-gateway-commands.js';

const envelope = { tenantId: 'tenant-a', internalToken: 'contract-only-token' };
const parse = query => commands.parseApiGatewayCommandPayload('recordings.list', { ...envelope, query });

test('recording list retains real location filters and authorized camera identities before paging', () => {
  const query = { page: 2, limit: 100, siteId: 'site-a', floorId: 'floor-a', zoneId: 'zone-a', cameraResourceId: 'resource-a',
    cameraIds: ['resource-a'], from: 0, to: 100, order: 'startedAt_asc' };
  const result = parse(query);
  assert.equal(result.tenantId, envelope.tenantId);
  assert.equal(result.internalToken, envelope.internalToken);
  assert.deepEqual(result.query, query);
  assert.deepEqual(parse({ page: 1, limit: 50 }).query, { page: 1, limit: 50, order: 'startedAt_desc' });
});

test('recording list keeps the bounded internal limit and valid ordered UTC interval', () => {
  assert.equal(parse({ page: 10_000, limit: 100, from: 0, to: 0 }).query.from, 0);
  for (const query of [{ page: 0, limit: 50 }, { page: 10_001, limit: 50 }, { page: 1, limit: 101 },
    { page: 1, limit: 50, from: -1 }, { page: 1, limit: 50, from: 0.5 },
    { page: 1, limit: 50, from: 8_640_000_000_000_001 }, { page: 1, limit: 50, from: 100, to: 0 },
    { page: 1, limit: 50, floorId: ' ' }, { page: 1, limit: 50, zoneId: ' ' }]) assert.throws(() => parse(query));
});

test('recording list does not accept unsupported kind, label, or alert filters as if applied', () => {
  for (const field of ['kind', 'recordingType', 'type', 'label', 'onlyWithAlerts', 'severity']) {
    assert.throws(() => parse({ page: 1, limit: 50, [field]: 'requested-filter' }));
  }
});
