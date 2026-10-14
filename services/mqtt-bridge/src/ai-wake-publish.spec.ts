import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { buildAiWakePublish, handleAiWakePublish } from './ai-wake-publish';

async function main() {
  const now = Date.now();
  const notice = {
    schemaVersion: 'veyviz.ai-wake.v1',
    kind: 'ai.jobs.available',
    noticeId: 'v41_publisher_notice',
    tenantId: 'tenant-a',
    connectorAgentId: 'agent-a',
    serviceClientId: 'client-a',
    associationVersion: 1,
    createdAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 60000).toISOString(),
  };
  let expectedNotice = notice;
  const envelope = {
    tenantId: notice.tenantId,
    topic: 'tenants/tenant-a/agents/agent-a/ai-notices/client-a',
    notice,
  };
  const built = buildAiWakePublish(envelope, now);
  assert.deepEqual(built.options, { qos: 1, retain: false });
  assert.deepEqual(JSON.parse(built.payload), notice);
  for (const invalid of [
    { ...envelope, topic: 'other' },
    { ...envelope, tenantId: 'other' },
    { ...envelope, notice: { ...notice, credential: 'private' } },
    { ...envelope, notice: { ...notice, expiresAt: new Date(now - 1).toISOString() } },
    { ...envelope, url: 'https://other' },
  ])
    assert.throws(() => buildAiWakePublish(invalid, now));
  let enabled = true;
  let topologyOnly = false;
  let fail = false;
  let publishes = 0;
  let release: (() => void) | undefined;
  const server = createServer((req, res) => {
    void handleAiWakePublish(req, res, {
      enabled,
      topologyOnly,
      authorized: req.headers['x-internal-token'] === 'v41_publisher_test',
      nowMs: now,
      publish: async (topic, payload, options) => {
        assert.equal(topic, envelope.topic);
        assert.deepEqual(JSON.parse(payload), expectedNotice);
        assert.deepEqual(options, { qos: 1, retain: false });
        publishes++;
        if (fail) throw new Error('private broker');
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    });
  });
  server.listen(45200, '127.0.0.1');
  await once(server, 'listening');
  const post = (body = JSON.stringify(envelope), token = 'v41_publisher_test') =>
    fetch('http://127.0.0.1:45200/bridge/ai-notices', {
      method: 'POST',
      headers: { 'x-internal-token': token },
      body,
    });
  try {
    let acknowledged = false;
    const pending = post().then((r) => {
      acknowledged = true;
      return r;
    });
    for (let i = 0; i < 100 && !release; i++) await new Promise((r) => setTimeout(r, 5));
    assert.equal(publishes, 1);
    assert.equal(acknowledged, false);
    release!();
    const good = await pending;
    assert.equal(good.status, 200);
    assert.deepEqual(await good.json(), { accepted: true, noticeId: notice.noticeId });
    assert.equal((await post(undefined, 'invalid')).status, 403);
    enabled = false;
    assert.equal((await post()).status, 503);
    enabled = true;
    topologyOnly = true;
    assert.equal((await post()).status, 503);
    expectedNotice = { ...notice, kind: 'ai.sync.changed', ...{ family: 'topology' } };
    release = undefined;
    const topologyPost = post(JSON.stringify({ ...envelope, notice: expectedNotice }));
    for (let i = 0; i < 100 && !release; i++) await new Promise((r) => setTimeout(r, 5));
    release!();
    assert.equal((await topologyPost).status, 200);
    expectedNotice = { ...notice, kind: 'ai.sync.changed', ...{ family: 'watchlist' } };
    const watchlistBody = JSON.stringify({ ...envelope, notice: expectedNotice });
    assert.equal((await post(watchlistBody, 'invalid')).status, 403);
    assert.equal(publishes, 2);
    release = undefined;
    let watchlistAcknowledged = false;
    const watchlistPost = post(watchlistBody).then((response) => {
      watchlistAcknowledged = true;
      return response;
    });
    for (let i = 0; i < 100 && !release; i++) await new Promise((r) => setTimeout(r, 5));
    assert.equal(publishes, 3);
    assert.equal(watchlistAcknowledged, false);
    release!();
    assert.equal((await watchlistPost).status, 200);
    assert.equal((await post(JSON.stringify({ ...envelope, notice: {
      ...expectedNotice, family: 'observation_configuration',
    } }))).status, 503);
    assert.equal((await post(JSON.stringify({ ...envelope, tenantId: 'foreign-tenant', notice: expectedNotice }))).status, 400);
    assert.equal((await post(JSON.stringify({ ...envelope, notice: {
      ...expectedNotice, expiresAt: new Date(now - 1).toISOString(),
    } }))).status, 400);
    assert.equal(publishes, 3);
    expectedNotice = notice;
    topologyOnly = false;
    assert.equal((await post('{')).status, 400);
    assert.equal((await post('x'.repeat(4097))).status, 413);
    assert.equal(publishes, 3);
    fail = true;
    const failure = await post();
    assert.equal(failure.status, 503);
    assert.doesNotMatch(await failure.text(), /private/);
    fail = false;
    const timedOut = await post();
    assert.equal(timedOut.status, 503);
    release?.();
    console.log(
      'AI wake bridge: strict routing and HTTP auth/disabled/size/failure/acknowledgement checks passed',
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
