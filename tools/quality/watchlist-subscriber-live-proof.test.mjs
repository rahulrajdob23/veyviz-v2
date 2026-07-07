import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildJsonFetchOptions,
  buildWatchlistSubscriberProofPlan,
} from './watchlist-subscriber-live-proof.mjs';

describe('watchlist subscriber live proof contract', () => {
  it('builds a generic two-tenant plan without serializing passwords', () => {
    const plan = buildWatchlistSubscriberProofPlan({
      baseURL: 'https://app.veyviz.com',
      output: 'artifacts/live-war-room/run-1/watchlist-subscriber-live-proof.json',
      runId: 'watchlist-proof-1',
      tenants: [
        {
          tenantId: 'tenant-a',
          label: 'Tenant A',
          username: 'admin-a@example.test',
          password: 'secret-a',
          subscriberValue: '+15550000001',
        },
        {
          tenantId: 'tenant-b',
          label: 'Tenant B',
          username: 'admin-b@example.test',
          password: 'secret-b',
          subscriberValue: '+15550000002',
        },
      ],
    });

    assert.equal(plan.suite, 'watchlist-subscriber-live-proof');
    assert.deepEqual(
      plan.tenants.map((tenant) => tenant.tenantId),
      ['tenant-a', 'tenant-b'],
    );
    assert.equal(JSON.stringify(plan).includes('secret-a'), false);
    assert.equal(JSON.stringify(plan).includes('secret-b'), false);
    assert.equal(JSON.stringify(plan).includes('+15550000001'), false);
  });

  it('maps JSON request bodies to Playwright APIRequestContext data payloads', () => {
    const options = buildJsonFetchOptions({
      method: 'POST',
      body: JSON.stringify({ name: 'Alice', faces: [] }),
    });

    assert.equal(options.method, 'POST');
    assert.equal(options.body, undefined);
    assert.equal(options.data, '{"name":"Alice","faces":[]}');
    assert.equal(options.headers.accept, 'application/json');
    assert.equal(options.headers['content-type'], 'application/json');
  });
});
