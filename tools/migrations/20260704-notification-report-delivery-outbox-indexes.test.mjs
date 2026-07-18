import assert from 'node:assert/strict';
import test from 'node:test';
import {
  attemptIndexes,
  jobIndexes,
} from './20260704-notification-report-delivery-outbox-indexes.mjs';

test('delivery migration defines named atomic-claim and TTL indexes', () => {
  const jobs = new Map(jobIndexes.map((index) => [index.options.name, index]));
  const attempts = new Map(attemptIndexes.map((index) => [index.options.name, index]));

  assert.deepEqual(jobs.get('delivery_job_due_claim')?.key, {
    tenantId: 1,
    status: 1,
    retryAfter: 1,
    updatedAt: 1,
  });
  assert.deepEqual(jobs.get('delivery_job_stale_claim')?.key, {
    status: 1,
    claimExpiresAt: 1,
  });
  assert.deepEqual(jobs.get('delivery_job_expires_ttl'), {
    key: { expiresAt: 1 },
    options: {
      name: 'delivery_job_expires_ttl',
      expireAfterSeconds: 0,
    },
  });
  assert.deepEqual(attempts.get('delivery_attempt_expires_ttl'), {
    key: { expiresAt: 1 },
    options: {
      name: 'delivery_attempt_expires_ttl',
      expireAfterSeconds: 0,
    },
  });
  assert.equal(attempts.get('delivery_attempt_job_number')?.options.unique, true);
});
