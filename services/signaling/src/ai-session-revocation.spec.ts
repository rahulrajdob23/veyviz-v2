import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { AiSessionRevocationFanout } from './ai-session-revocation.ts';
import type { AiSession } from './ai-session-owner.ts';
import type { ViewerSecurityEvent } from './viewer-session-types.ts';
const event = {
  eventId: 'evt',
  tenantId: 'tenant',
  type: 'iam.live-reader.principal-authorization-invalidated.v1',
  issuedAt: 2000000,
  reason: 'permission_removed',
  principalIdHash: `sha256:${createHash('sha256').update('client').digest('hex')}`,
} as ViewerSecurityEvent;
const row = {
  tenantId: 'tenant',
  clientId: 'client',
  sessionId: 'session',
  cameraId: 'cam',
  resourceId: 'agent-cam',
  createdAt: 1000,
} as AiSession;
function harness(records: AiSession[] = [row]) {
  const values = new Map<string, string>();
  const sent: Record<string, string>[] = [];
  let fail = false;
  let listed = 0;
  const redis = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      if (!values.has(key)) values.set(key, value);
      return 'OK';
    },
  };
  const owner = {
    list: async () => {
      listed++;
      return records;
    },
  };
  const fetcher = async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://gateway/api/internal/live/ai-sessions/revoke');
    assert.equal(values.size, 1);
    sent.push(JSON.parse(String(init.body)));
    return new Response('', { status: fail ? 503 : 200 });
  };
  return {
    fanout: new AiSessionRevocationFanout(
      owner,
      () => redis as never,
      'secret',
      fetcher as typeof fetch,
      'http://gateway',
    ),
    values,
    sent,
    fail: (v: boolean) => {
      fail = v;
    },
    records,
    listed: () => listed,
  };
}
test('matches principal and camera, excludes sessions created after event', async () => {
  const h = harness([
    row,
    { ...row, clientId: 'other' },
    { ...row, sessionId: 'new', createdAt: 2001 },
    { ...row, sessionId: 'other-camera', cameraId: 'other', resourceId: 'agent-other' },
  ]);
  await h.fanout.apply({ ...event, cameraIds: ['agent-cam'] });
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].sessionId, 'session');
});

test('certificate owner invalidation targets only earlier sessions and retries durable recipients', async () => {
  const h = harness([row, { ...row, sessionId: 'new', createdAt: 2001 }, { ...row, clientId: 'other' }]);
  const input = { tenantId: 'tenant', eventId: 'cert-event', invalidations: [{ clientId: 'client', revokedAt: 2000000 }] };
  h.fail(true);
  await assert.rejects(h.fanout.reconcileCertificates(input), /delivery_failed/);
  h.records.length = 0;
  h.fail(false);
  await h.fanout.reconcileCertificates({ ...input, invalidations: [] });
  assert.equal(h.sent.length, 2);
  assert.equal(h.sent[0].sessionId, 'session');
  assert.equal(h.sent[1].sessionId, 'session');
});
test('durable recipient list retries failed close after session disappears from active index', async () => {
  const h = harness();
  h.fail(true);
  await assert.rejects(h.fanout.apply(event), /delivery_failed/);
  h.records.length = 0;
  h.fail(false);
  await h.fanout.apply(event);
  assert.equal(h.sent.length, 2);
  assert.equal(h.listed(), 1);
});
test('expansion and human session revocation never close AI sessions', async () => {
  const h = harness();
  await h.fanout.apply({ ...event, authorizationChange: 'expansion' });
  await h.fanout.apply({ ...event, type: 'iam.live-reader.session-revoked.v1' });
  assert.equal(h.listed(), 0);
});
test('corrupted cross-tenant outbox fails closed', async () => {
  const h = harness();
  await h.fanout.apply(event);
  for (const key of h.values.keys())
    h.values.set(key, JSON.stringify([{ ...row, tenantId: 'other' }]));
  await assert.rejects(h.fanout.apply(event), /outbox_invalid/);
  assert.equal(h.sent.length, 1);
});
