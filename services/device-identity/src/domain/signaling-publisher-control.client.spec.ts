import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { SignalingPublisherControlClient } from './signaling-publisher-control.client';

const originalFetch = globalThis.fetch;
const originalToken = process.env.SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN;
const originalBase = process.env.SIGNALING_INTERNAL_BASE_URL;
const originalAllowed = process.env.SIGNALING_INTERNAL_ALLOWED_BASE_URLS;

beforeEach(() => {
  process.env.SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN = 'internal-test-token';
  process.env.SIGNALING_INTERNAL_BASE_URL = 'http://signaling:5000';
  process.env.SIGNALING_INTERNAL_ALLOWED_BASE_URLS = 'http://signaling:5000';
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  restoreEnv('SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN', originalToken);
  restoreEnv('SIGNALING_INTERNAL_BASE_URL', originalBase);
  restoreEnv('SIGNALING_INTERNAL_ALLOWED_BASE_URLS', originalAllowed);
});

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test('requests publish tickets from the signaling owner without exposing the internal token', async () => {
  let requestHeaders: Headers | undefined;
  globalThis.fetch = async (_input, init) => {
    requestHeaders = new Headers(init?.headers);
    return new Response(JSON.stringify({ data: { deviceId: 'device-a', streams: [] } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const result = await new SignalingPublisherControlClient().issueTickets({
    tenantId: 'tenant-a',
    deviceId: 'device-a',
    streams: [],
  });
  assert.deepEqual(result, { deviceId: 'device-a', streams: [] });
  assert.equal(requestHeaders?.get('x-internal-token'), 'internal-test-token');
  assert.equal(JSON.stringify(result).includes('internal-test-token'), false);
});

test('rejects a signaling endpoint outside the configured internal allowlist', async () => {
  process.env.SIGNALING_INTERNAL_BASE_URL = 'https://attacker.invalid';
  await assert.rejects(
    new SignalingPublisherControlClient().kickPublishers('tenant-a', 'device-a', []),
    /endpoint is not allowlisted/,
  );
});
