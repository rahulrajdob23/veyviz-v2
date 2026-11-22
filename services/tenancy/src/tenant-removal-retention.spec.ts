import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  newRemovalClock,
  purgeRetentionRefusal,
  TENANT_REMOVAL_POLICY,
  TENANT_REMOVAL_RETENTION_MS,
  TENANT_RETENTION_ERROR_CODES,
} from './tenant-removal-retention';

const requestedAt = new Date('2026-10-01T08:00:00Z');
const deadline = new Date(requestedAt.getTime() + TENANT_REMOVAL_RETENTION_MS);

test('requires a durable 30-day clock and approval at or after expiry', () => {
  const clock = newRemovalClock(TENANT_REMOVAL_POLICY, requestedAt);
  const beforeExpiry = new Date(deadline.getTime() - 1);
  assert.equal(clock.retentionUntil?.toISOString(), '2026-10-31T08:00:00.000Z');
  assert.equal(purgeRetentionRefusal(TENANT_REMOVAL_POLICY, [clock], beforeExpiry), TENANT_RETENTION_ERROR_CODES.purgeRetentionActive);
  assert.equal(purgeRetentionRefusal(TENANT_REMOVAL_POLICY, [clock], deadline, beforeExpiry), TENANT_RETENTION_ERROR_CODES.purgeApprovalBeforeRetention);
  assert.equal(purgeRetentionRefusal(TENANT_REMOVAL_POLICY, [clock], deadline, deadline), undefined);
  assert.equal(purgeRetentionRefusal(TENANT_REMOVAL_POLICY, [{ deletionRequestedAt: requestedAt }], deadline), TENANT_RETENTION_ERROR_CODES.purgeRetentionInvalid);
  assert.equal(purgeRetentionRefusal(TENANT_REMOVAL_POLICY, [{ ...clock, retentionUntil: beforeExpiry }], deadline), TENANT_RETENTION_ERROR_CODES.purgeRetentionInvalid);
});
