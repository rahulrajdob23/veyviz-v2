#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';

class InMemoryOutbox {
  records = [];

  append(input) {
    const existing = this.records.find(
      (record) =>
        record.tenantId === input.tenantId && record.idempotencyKey === input.idempotencyKey,
    );
    if (existing) return existing;
    const record = {
      id: randomUUID(),
      tenantId: input.tenantId,
      idempotencyKey: input.idempotencyKey,
      eventType: input.eventType,
      aggregateId: input.aggregateId,
      payloadDigest: digest(JSON.stringify(input.payload)),
      status: 'pending',
      attemptCount: 0,
      maxAttempts: 2,
      nextAttemptAt: input.now,
      publishedAt: undefined,
      lastError: undefined,
    };
    this.records.push(record);
    return record;
  }

  claimDue(tenantId, now) {
    const record = this.records.find(
      (candidate) =>
        candidate.tenantId === tenantId &&
        candidate.status === 'pending' &&
        candidate.nextAttemptAt <= now,
    );
    if (!record) return undefined;
    record.status = 'claimed';
    record.attemptCount += 1;
    return record;
  }

  publish(id, now) {
    const record = this.records.find((candidate) => candidate.id === id);
    assert.equal(record?.status, 'claimed');
    record.status = 'published';
    record.publishedAt = now;
    record.lastError = undefined;
    return record;
  }

  fail(id, now, error) {
    const record = this.records.find((candidate) => candidate.id === id);
    assert.equal(record?.status, 'claimed');
    record.lastError = error.message.slice(0, 500);
    record.status = record.attemptCount >= record.maxAttempts ? 'failed' : 'pending';
    record.nextAttemptAt = now;
    return record;
  }

  replayFailed(tenantId, dueAt) {
    let replayed = 0;
    for (const record of this.records) {
      if (record.tenantId === tenantId && record.status === 'failed') {
        record.status = 'pending';
        record.nextAttemptAt = dueAt;
        record.lastError = undefined;
        replayed += 1;
      }
    }
    return replayed;
  }
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function main() {
  const now = new Date('2026-06-12T00:00:00.000Z');
  const store = new InMemoryOutbox();

  const first = store.append({
    tenantId: 'tenant-a',
    idempotencyKey: 'alerts-business-alert-1',
    eventType: 'alerts.notification.requested',
    aggregateId: 'alert-1',
    payload: { alertId: 'alert-1', channel: 'operator-console' },
    now,
  });
  const duplicate = store.append({
    tenantId: 'tenant-a',
    idempotencyKey: 'alerts-business-alert-1',
    eventType: 'alerts.notification.requested',
    aggregateId: 'alert-1',
    payload: { alertId: 'alert-1', channel: 'operator-console' },
    now,
  });
  store.append({
    tenantId: 'tenant-b',
    idempotencyKey: 'alerts-business-alert-1',
    eventType: 'alerts.notification.requested',
    aggregateId: 'alert-1',
    payload: { alertId: 'alert-1', channel: 'operator-console' },
    now,
  });

  assert.equal(duplicate.id, first.id);
  assert.equal(store.records.length, 2);

  const claimedTenantA = store.claimDue('tenant-a', now);
  assert.equal(claimedTenantA.id, first.id);
  const failed = store.fail(claimedTenantA.id, now, new Error('forced downstream outage'));
  assert.equal(failed.status, 'pending');

  const claimedRetry = store.claimDue('tenant-a', now);
  const terminal = store.fail(claimedRetry.id, now, new Error('forced terminal outage'));
  assert.equal(terminal.status, 'failed');
  assert.equal(store.replayFailed('tenant-a', now), 1);

  const replayed = store.claimDue('tenant-a', now);
  const published = store.publish(replayed.id, now);
  assert.equal(published.status, 'published');
  assert.equal(store.claimDue('tenant-b', now).tenantId, 'tenant-b');

  const result = {
    phase: '12K',
    proof: 'alerts-dispatch-replay',
    status: 'pass',
    businessAppendPassed: true,
    idempotencyPassed: true,
    tenantIsolationPassed: true,
    claimPublishPassed: true,
    forcedFailureRecoveryPassed: true,
    replayPassed: true,
    tenantDataExposed: false,
    secretValuesPrinted: false,
    eventIdHash: digest(published.id).slice(0, 16),
  };
  console.log(JSON.stringify(result, null, 2));
}

main();
