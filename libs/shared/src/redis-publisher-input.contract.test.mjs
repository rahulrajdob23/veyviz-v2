import test from 'node:test';
import assert from 'node:assert/strict';
import { RedisPublisherCreateFieldsSchema, RedisAlertPublisherCreateBodyV1Schema } from '../dist/domain/redis-publisher-input.js';

test('shares canonical validated create fields while preserving the legacy strip boundary', () => {
  const body = { publisherId: 'publisher', displayName: 'Publisher', allowedStreams: ['analytics:stream'], alertServiceClientId: 'client' };
  const reversed = Object.fromEntries(Object.entries(body).reverse());
  assert.equal(JSON.stringify(RedisAlertPublisherCreateBodyV1Schema.parse(body)), JSON.stringify(RedisAlertPublisherCreateBodyV1Schema.parse(reversed)));
  assert.deepEqual(RedisPublisherCreateFieldsSchema.parse({ ...body, oldExtraField: true }), body);
  for (const patch of [{ actorId: 'forged' }, { authorization: 'private' }, { producerGeneration: 'forged' },
    { oldExtraField: true }, { allowedStreams: ['invented:stream'] }, { redisDb: -1 }]) {
    assert.equal(RedisAlertPublisherCreateBodyV1Schema.safeParse({ ...body, ...patch }).success, false);
  }
});
