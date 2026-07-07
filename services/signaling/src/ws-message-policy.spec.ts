import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createWsMessagePolicyState,
  defaultWsMessagePolicyConfig,
  enforceWsMessagePolicy,
} from './ws-message-policy.ts';

test('rejects websocket messages that exceed the maximum size', () => {
  const state = createWsMessagePolicyState(0);
  const result = enforceWsMessagePolicy(
    Buffer.alloc(20),
    state,
    {
      ...defaultWsMessagePolicyConfig(),
      maxMessageBytes: 8,
      rateLimitWindowMs: 1_000,
      rateLimitMaxMessages: 10,
    },
    100,
  );

  assert.deepEqual(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, 'message_too_large');
  }
});

test('rejects invalid JSON without crashing the signaling pipeline', () => {
  const state = createWsMessagePolicyState(0);
  const result = enforceWsMessagePolicy(
    '{invalid',
    state,
    {
      ...defaultWsMessagePolicyConfig(),
      maxMessageBytes: 1024,
      rateLimitWindowMs: 1_000,
      rateLimitMaxMessages: 10,
    },
    100,
  );

  assert.deepEqual(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, 'invalid_json');
  }
});

test('rejects messages with unsupported event types or malformed payloads', () => {
  const state = createWsMessagePolicyState(0);
  const unsupported = enforceWsMessagePolicy(
    JSON.stringify({ type: 'drop-table', payload: {} }),
    state,
    {
      ...defaultWsMessagePolicyConfig(),
      maxMessageBytes: 1024,
      rateLimitWindowMs: 1_000,
      rateLimitMaxMessages: 10,
    },
    100,
  );
  assert.equal(unsupported.ok, false);
  if (!unsupported.ok) {
    assert.equal(unsupported.reason, 'invalid_envelope');
  }

  const malformedPayload = enforceWsMessagePolicy(
    JSON.stringify({ type: 'signal', payload: 'bad' }),
    createWsMessagePolicyState(0),
    {
      ...defaultWsMessagePolicyConfig(),
      maxMessageBytes: 1024,
      rateLimitWindowMs: 1_000,
      rateLimitMaxMessages: 10,
    },
    100,
  );
  assert.equal(malformedPayload.ok, false);
  if (!malformedPayload.ok) {
    assert.equal(malformedPayload.reason, 'invalid_envelope');
  }
});

test('rate limits websocket messages per connection window', () => {
  const config = {
    ...defaultWsMessagePolicyConfig(),
    maxMessageBytes: 1024,
    rateLimitWindowMs: 1_000,
    rateLimitMaxMessages: 2,
  };
  const state = createWsMessagePolicyState(0);

  assert.equal(
    enforceWsMessagePolicy(
      JSON.stringify({ type: 'heartbeat' }),
      state,
      config,
      100,
    ).ok,
    true,
  );
  assert.equal(
    enforceWsMessagePolicy(
      JSON.stringify({ type: 'heartbeat' }),
      state,
      config,
      200,
    ).ok,
    true,
  );

  const limited = enforceWsMessagePolicy(
    JSON.stringify({ type: 'heartbeat' }),
    state,
    config,
    300,
  );
  assert.equal(limited.ok, false);
  if (!limited.ok) {
    assert.equal(limited.reason, 'rate_limited');
  }

  const afterWindow = enforceWsMessagePolicy(
    JSON.stringify({ type: 'heartbeat' }),
    state,
    config,
    1_500,
  );
  assert.equal(afterWindow.ok, true);
});

test('accepts valid signaling envelopes under size and rate limits', () => {
  const state = createWsMessagePolicyState(0);
  const result = enforceWsMessagePolicy(
    JSON.stringify({
      type: 'signal',
      payload: {
        room: 'demo',
        targetId: 'viewer-1',
        data: { type: 'candidate' },
      },
    }),
    state,
    {
      ...defaultWsMessagePolicyConfig(),
      maxMessageBytes: 4096,
      rateLimitWindowMs: 1_000,
      rateLimitMaxMessages: 10,
    },
    100,
  );

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.envelope.type, 'signal');
    assert.deepEqual(result.envelope.payload?.room, 'demo');
  }
});
