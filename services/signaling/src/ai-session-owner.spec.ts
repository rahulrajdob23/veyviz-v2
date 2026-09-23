import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { createServer } from 'node:http';
import { AiSessionOwner, createAiSessionRouter } from './ai-session-owner.ts';

const input = {
  tenantId: 'tenant-a',
  clientId: 'ai-a',
  agentId: 'agent-a',
  cameraId: 'camera-a',
  resourceId: 'agent-a-camera-a',
  idempotencyKey: 'ba78dcfc-f191-4cf0-a3e1-cd795f65592d',
};
function harness() {
  const rows = new Map<string, string>();
  let now = 1_000_000;
  const redis = {
    async get(key: string) {
      return rows.get(key) ?? null;
    },
    async eval(
      _script: string,
      _count: number,
      key: string,
      _tenantIndex: string,
      _clientIndex: string,
      expected: string,
      value: string,
    ) {
      if ((rows.get(key) ?? '') !== expected) return 0;
      rows.set(key, value);
      return 1;
    },
  };
  const owner = new AiSessionOwner(
    () => redis as never,
    () => now,
  );
  return {
    owner,
    advance: (ms: number) => {
      now += ms;
    },
    rows,
  };
}

test('create is idempotent, pending until exact acknowledgement, then stable across owner restart', async () => {
  const { owner, rows } = harness();
  const prepared = await owner.prepare(input);
  assert.equal(prepared.state, 'pending');
  assert.equal(prepared.appliedLeaseExpiresAt, 0);
  assert.equal(prepared.leaseExpiresAt - prepared.issuedAt, 300);
  assert.deepEqual(await owner.prepare(input), prepared);
  await assert.rejects(
    owner.applied({ ...input, revision: 1, appliedExpiry: prepared.leaseExpiresAt + 1 }),
    /ack_mismatch/,
  );
  const active = await owner.applied({
    ...input,
    revision: 1,
    appliedExpiry: prepared.leaseExpiresAt,
  });
  assert.equal(active.state, 'active');
  assert.equal(active.appliedRevision, 1);
  const restarted = new AiSessionOwner(
    () => ({ get: async (key: string) => rows.get(key) ?? null }) as never,
  );
  assert.deepEqual(await restarted.get(input), active);
});

test('concurrent renewal prepares one revision without extending confirmed authorization', async () => {
  const { owner, advance } = harness();
  const first = await owner.prepare(input);
  await owner.applied({ ...input, revision: 1, appliedExpiry: first.leaseExpiresAt });
  advance(60_000);
  const [left, right] = await Promise.all([owner.prepareRenew(input), owner.prepareRenew(input)]);
  assert.deepEqual(left, right);
  assert.equal(left.revision, 2);
  assert.equal(left.appliedLeaseExpiresAt, first.leaseExpiresAt);
  assert.equal(left.leaseExpiresAt, first.leaseExpiresAt + 60);
  await assert.rejects(
    owner.applied({ ...input, revision: 1, appliedExpiry: first.leaseExpiresAt }),
    /ack_mismatch/,
  );
  const renewed = await owner.applied({
    ...input,
    revision: 2,
    appliedExpiry: left.leaseExpiresAt,
  });
  assert.equal(renewed.appliedLeaseExpiresAt, left.leaseExpiresAt);
});

test('cross-client/tenant/target access, expiry and close fail closed', async () => {
  const { owner, advance } = harness();
  const record = await owner.prepare(input);
  await assert.rejects(owner.get({ ...input, clientId: 'other' }), /identity_denied/);
  await assert.rejects(owner.get({ ...input, tenantId: 'other' }), /not_found/);
  await assert.rejects(owner.prepare({ ...input, cameraId: 'other' }), /target_conflict/);
  await owner.applied({ ...input, revision: 1, appliedExpiry: record.leaseExpiresAt });
  advance(300_001);
  await assert.rejects(owner.prepareRenew(input), /expired_or_closed/);
  await assert.rejects(
    owner.applied({ ...input, revision: 1, appliedExpiry: record.leaseExpiresAt }),
    /expired_or_closed/,
  );
  await owner.close(input);
  await assert.rejects(owner.prepare(input), /expired_or_closed/);
});

test('closing while a revision is pending prevents a late acknowledgement from resurrecting it', async () => {
  const { owner } = harness();
  const record = await owner.prepare(input);
  await owner.close(input);
  await assert.rejects(
    owner.applied({ ...input, revision: record.revision, appliedExpiry: record.leaseExpiresAt }),
    /expired_or_closed/,
  );
  assert.equal((await owner.close(input)).state, 'closed');
});

test('HTTP authority denies missing/wrong token and preserves the response contract', async (t) => {
  const { owner } = harness();
  const app = express();
  app.use(express.json());
  app.use('/internal/live-control', createAiSessionRouter(owner, 'internal-test-token'));
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  const address = server.address() as { port: number };
  const url = `http://127.0.0.1:${address.port}/internal/live-control/ai-sessions/prepare`;
  assert.equal(
    (
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
    ).status,
    401,
  );
  const allowed = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-internal-token': 'internal-test-token' },
    body: JSON.stringify(input),
  });
  assert.equal(allowed.status, 200);
  const payload = (await allowed.json()) as { data: { state: string; sessionId: string } };
  assert.equal(payload.data.state, 'pending');
  assert.equal(payload.data.sessionId, input.idempotencyKey);
});

test('expired control ticket retry advances pending revision without granting unacknowledged authorization', async () => {
  const { owner, advance } = harness();
  const first = await owner.prepare(input);
  advance(30_000);
  const retry = await owner.prepare(input);
  assert.equal(retry.revision, first.revision + 1);
  assert.equal(retry.appliedLeaseExpiresAt, 0);
  await owner.applied({ ...input, revision: retry.revision, appliedExpiry: retry.leaseExpiresAt });
  advance(60_000);
  const renewing = await owner.prepareRenew(input);
  advance(30_000);
  const renewedAttempt = await owner.prepareRenew(input);
  assert.equal(renewedAttempt.revision, renewing.revision + 1);
  assert.equal(renewedAttempt.appliedLeaseExpiresAt, retry.leaseExpiresAt);
  const close = await owner.close(input);
  assert.equal(close.revision, renewedAttempt.revision + 1);
  assert.deepEqual(await owner.close(input), close);
});

test('expired close control retries with fresh revision and never reopens authorization', async () => {
  const { owner, advance } = harness();
  await owner.prepare(input);
  const closed = await owner.close(input);
  advance(30000);
  const retry = await owner.close(input);
  assert.equal(retry.revision, closed.revision + 1);
  assert.equal(retry.state, 'closed');
  assert.equal(retry.issuedAt, closed.issuedAt + 30);
  assert.equal(retry.appliedLeaseExpiresAt, closed.appliedLeaseExpiresAt);
  assert.deepEqual(await owner.close(input), retry);
});
