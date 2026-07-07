import assert from 'node:assert/strict';
import { test } from 'node:test';

import { signPayload } from '../../services/integration-dispatcher/src/lib.mjs';
import { exitCodeForResult, runWebhookLiveCanary } from './vendor-webhook-live-canary.mjs';

test('live webhook canary fails closed when signing secret env is missing', async () => {
  const calls = [];
  const result = await runWebhookLiveCanary({
    env: {},
    fetchImpl: async (...args) => {
      calls.push(args);
      return { ok: true, status: 202 };
    },
  });

  assert.equal(result.ok, false);
  assert.equal(calls.length, 0);
  assert.ok(result.failed.some((check) => check.name === 'signing secret configured'));
});

test('live webhook canary sends signed tenant-scoped watchlist and topology requests', async () => {
  const calls = [];
  const secret = 'live-canary-signing-secret';
  const result = await runWebhookLiveCanary({
    env: { VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET: secret },
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 202 };
    },
    now: new Date('2026-06-26T12:00:00.000Z'),
  });

  assert.equal(result.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://kgfaiservices.veyviz.com/api/watchlist/webhook');
  assert.equal(calls[1].url, 'https://kgfaiservices.veyviz.com/api/topology/webhook');

  for (const call of calls) {
    const headers = call.init.headers;
    const body = JSON.parse(call.init.body);
    assert.equal(call.init.method, 'POST');
    assert.equal(call.init.redirect, 'error');
    assert.equal(headers['X-Veyviz-Tenant-Id'], 'kgf-studio');
    assert.equal(body.tenantId, 'kgf-studio');
    assert.equal(
      headers['X-Veyviz-Signature'],
      signPayload(
        secret,
        headers['X-Veyviz-Event-Id'],
        headers['X-Veyviz-Timestamp'],
        call.init.body,
      ),
    );
  }

  const serialized = JSON.stringify(result);
  assert.doesNotMatch(serialized, /live-canary-signing-secret/u);
  assert.match(result.evidence.watchlistWebhook, /accepted status=202/u);
  assert.match(result.evidence.watchlistWebhook, /tenant=kgf-studio/u);
  assert.match(result.evidence.watchlistWebhook, /eventId=live-canary-watchlist-/u);
  assert.match(
    result.evidence.watchlistWebhook,
    /url=https:\/\/kgfaiservices\.veyviz\.com\/api\/watchlist\/webhook/u,
  );
  assert.match(result.evidence.topologyWebhook, /accepted status=202/u);
  assert.match(result.evidence.topologyWebhook, /tenant=kgf-studio/u);
  assert.match(result.evidence.topologyWebhook, /eventId=live-canary-topology-/u);
  assert.match(
    result.evidence.topologyWebhook,
    /url=https:\/\/kgfaiservices\.veyviz\.com\/api\/topology\/webhook/u,
  );
});

test('live webhook canary supports topology no-push mode', async () => {
  const calls = [];
  const result = await runWebhookLiveCanary({
    env: { VEYVIZ_VENDOR_WEBHOOK_SIGNING_SECRET: 'secret' },
    topologyMode: 'no-push',
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 202 };
    },
  });

  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://kgfaiservices.veyviz.com/api/watchlist/webhook');
  assert.equal(
    result.evidence.topologyWebhook,
    'not-required: topology mode no-push tenant=kgf-studio',
  );
});

test('live webhook canary exposes a nonzero process exit code without forcing process.exit', () => {
  assert.equal(exitCodeForResult({ ok: true }), 0);
  assert.equal(exitCodeForResult({ ok: false }), 1);
});
