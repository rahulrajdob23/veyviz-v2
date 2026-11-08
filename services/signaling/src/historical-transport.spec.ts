import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { HistoricalTransportAuthority, HistoricalTransportBridge, HistoricalTransportError, parseHistoricalTransportRequest, type HistoricalTransportRequest } from './historical-transport.js';

const keys = generateKeyPair('RS256');
const user = { sub: 'recording-reader', tenantId: 'tenant-a', roles: ['viewer'] };
const id = '11111111-1111-4111-8111-111111111111';
async function fixture() {
  const pair = await keys, now = Math.floor(Date.now() / 1000) * 1000;
  const command: HistoricalTransportRequest['command'] = {
    protocol: 'recording-historical-v1', ticketKind: 'recording_historical', principalType: 'user', subject: user.sub,
    binding: { tenantId: user.tenantId, connectorId: 'connector-a', agentId: 'agent-a', connectorBootId: id, cameraResourceId: 'canonical-camera', cameraId: 'mapped-camera', sourceId: 'recorder-source', sourceVersion: 'v1', recorderId: 'recorder-a', channelId: '101' },
    capabilityRevision: 1, sessionId: id, commandId: id, revision: 1, action: 'open', from: 0, to: 60000, codec: 'h264', transportPolicy: 'direct_then_turn', issuedAt: now, expiresAt: now + 30000, leaseExpiresAt: now + 30000,
  };
  const ticket = await new SignJWT(command).setProtectedHeader({ alg: 'RS256', kid: 'test', typ: 'JWT' }).setIssuer('veyviz-hub').setSubject(user.sub).setAudience(`veyviz-recording-historical:${user.tenantId}:${command.binding.connectorId}`).setJti(command.commandId).setIssuedAt(now / 1000).setExpirationTime(command.expiresAt / 1000).sign(pair.privateKey);
  const request: HistoricalTransportRequest = { command, access: { ticket, expiresAt: command.expiresAt }, route: 'direct', sdp: 'v=0\r\n' };
  const owner: Record<string, unknown> = { command, sessionId: id, revision: 99, state: 'ready', cameraResourceId: command.binding.cameraResourceId, sourceId: command.binding.sourceId, sourceVersion: command.binding.sourceVersion, from: command.from, to: command.to, leaseExpiresAt: command.leaseExpiresAt };
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let status = 200;
  const authority = new HistoricalTransportAuthority({
    key: createLocalJWKSet({ keys: [{ ...await exportJWK(pair.publicKey), kid: 'test', alg: 'RS256', use: 'sig' }] }),
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        return Response.json({ data: { accepted: true, sessionId: body.command.sessionId, commandId: body.command.commandId, revision: body.command.revision, route: body.route, operation: body.operation } }, { status });
      }
      return Response.json({ data: owner }, { status });
    },
  });
  const sourceResult = { sessionId: command.sessionId, commandId: command.commandId, revision: command.revision, binding: command.binding, state: 'opened', readerClosed: false, reason: 'none', error: '', route: request.route, tenantId: user.tenantId, agentId: command.binding.agentId, cameraId: command.binding.cameraId, sdp: 'v=0\r\n', answerType: 'answer' as const, sourceProof: 'signed.source.proof' };
  return { authority, request, owner, sourceResult, calls, status: (value: number) => { status = value; } };
}
const denied = (status: number) => (error: unknown) => error instanceof HistoricalTransportError && error.status === status;

test('historical authority accepts the exact signed command after acknowledgement and reads current owner on every attempt', async () => {
  const h = await fixture();
  await h.authority.authorize('human-bearer', user, h.request);
  await h.authority.authorize('human-bearer', user, { ...h.request, route: 'turn' });
  assert.equal(h.calls.length, 2);
  for (const call of h.calls) {
    assert.equal(call.url, `http://api-gateway-core:3001/api/recordings/historical/sessions/${id}`);
    assert.deepEqual(call.init?.headers, { authorization: 'Bearer human-bearer', accept: 'application/json' });
    assert.equal(call.init?.cache, 'no-store');
    assert.equal(call.init?.redirect, 'error');
  }
});

for (const field of ['subject', 'sessionId', 'commandId', 'revision', 'from', 'to'] as const) {
  test(`historical authority rejects a changed signed ${field}`, async () => {
    const h = await fixture();
    const changed = { ...h.request.command, [field]: typeof h.request.command[field] === 'number' ? Number(h.request.command[field]) + 1 : 'different' };
    await assert.rejects(() => h.authority.authorize('bearer', user, { ...h.request, command: changed }), denied(403));
    assert.equal(h.calls.length, 0);
  });
}

for (const field of ['tenantId', 'connectorId', 'connectorBootId', 'agentId', 'cameraResourceId', 'cameraId', 'sourceId', 'sourceVersion', 'recorderId', 'channelId']) {
  test(`historical authority rejects changed source binding ${field}`, async () => {
    const h = await fixture();
    const command = { ...h.request.command, binding: { ...h.request.command.binding, [field]: 'other' } };
    await assert.rejects(() => h.authority.authorize('bearer', user, { ...h.request, command }), denied(403));
    assert.equal(h.calls.length, 0);
  });
}

test('source replacement, superseded control and a revoked owner permission reject a still-signed grant', async () => {
  const h = await fixture();
  h.status(403);
  await assert.rejects(() => h.authority.authorize('bearer', user, h.request), denied(403));
  h.status(200);
  h.owner.command = { ...h.request.command, revision: 2 };
  await assert.rejects(() => h.authority.authorize('bearer', user, h.request), denied(403));
  h.owner.command = h.request.command;
  h.owner.sourceVersion = 'replacement';
  await assert.rejects(() => h.authority.authorize('bearer', user, h.request), denied(403));
});

test('expired leases and mismatched signed actors refuse before current owner lookup', async () => {
  const h = await fixture();
  await assert.rejects(() => h.authority.authorize('bearer', { ...user, sub: 'other-human' }, h.request), denied(403));
  await assert.rejects(() => h.authority.authorize('bearer', user, { ...h.request, command: { ...h.request.command, leaseExpiresAt: Date.now() - 1 } }), denied(403));
  assert.equal(h.calls.length, 0);
});

for (const changed of ['issuer', 'audience', 'audience-array', 'algorithm', 'expiry']) {
  test(`historical RS256 admission rejects wrong ${changed}`, async () => {
    const h = await fixture(), pair = await keys, command = h.request.command;
    const audience = `veyviz-recording-historical:${user.tenantId}:${command.binding.connectorId}`;
    const ticket = await new SignJWT(command)
      .setProtectedHeader({ alg: changed === 'algorithm' ? 'HS256' : 'RS256', kid: 'test', typ: 'JWT' })
      .setIssuer(changed === 'issuer' ? 'another-gateway' : 'veyviz-hub').setSubject(user.sub)
      .setAudience(changed === 'audience' ? 'veyviz-viewer-peer' : changed === 'audience-array' ? [audience, 'other'] : audience)
      .setJti(command.commandId).setIssuedAt(command.issuedAt / 1000)
      .setExpirationTime(changed === 'expiry' ? Math.floor(Date.now() / 1000) - 1 : command.expiresAt / 1000)
      .sign(changed === 'algorithm' ? Buffer.alloc(32, 7) : pair.privateKey);
    await assert.rejects(() => h.authority.authorize('bearer', user, { ...h.request, access: { ...h.request.access, ticket } }), denied(403));
    assert.equal(h.calls.length, 0);
  });
}

test('bridge rechecks current owner after MQTT so revocation cannot disclose a completed SDP answer', async () => {
  const h = await fixture();
  let dispatched = false;
  let reads = 0;
  const authority = { authorize: async (...args: Parameters<HistoricalTransportAuthority['authorize']>) => { reads += 1; if (reads === 2) h.status(403); await h.authority.authorize(...args); }, verifyTransportResult: h.authority.verifyTransportResult.bind(h.authority) };
  const bridge = new HistoricalTransportBridge({ verifyBearer: async () => user, authority, ice: () => [], dispatch: async (_operation, actual) => {
    dispatched = true;
    assert.deepEqual(actual, h.request);
    return { sourceResult: h.sourceResult };
  } });
  await assert.rejects(() => bridge.handle('offer', h.request, 'bearer'), denied(403));
  assert.equal(dispatched, true);
  assert.equal(h.calls.length, 3);
  assert.deepEqual(h.calls.map(call => call.init?.method), ['GET', 'POST', 'GET']);
});

test('strict historical boundary rejects caller topics, URLs, credentials, route substitutions and Live shapes', async () => {
  const h = await fixture();
  for (const changed of [
    { ...h.request, topic: 'tenants/other/agents/other/webrtc/offer' },
    { ...h.request, url: 'http://camera/private' },
    { ...h.request, password: 'camera-secret' },
    { ...h.request, route: 'cloud-live' },
    { ...h.request, command: { ...h.request.command, ticketKind: 'viewer_peer' } },
    { ...h.request, access: { ...h.request.access, expiresAt: h.request.command.expiresAt + 1 } },
  ]) assert.throws(() => parseHistoricalTransportRequest('offer', changed), denied(400));
  assert.throws(() => parseHistoricalTransportRequest('session', h.request), denied(400));
});

test('missing historical configuration stays fail-closed without preventing construction of the Live service', async () => {
  const h = await fixture();
  const authority = new HistoricalTransportAuthority({ baseUrl: 'file:///private' });
  await assert.rejects(() => authority.authorize('bearer', user, h.request), denied(503));
});

test('ICE restart requires the exact newly signed current renew command on the same session', async () => {
  const h = await fixture(), pair = await keys;
  const command = { ...h.request.command, action: 'renew', commandId: '22222222-2222-4222-8222-222222222222', revision: 2 };
  const ticket = await new SignJWT(command).setProtectedHeader({ alg: 'RS256', kid: 'test', typ: 'JWT' })
    .setIssuer('veyviz-hub').setSubject(user.sub).setAudience(`veyviz-recording-historical:${user.tenantId}:${command.binding.connectorId}`)
    .setJti(command.commandId).setIssuedAt(command.issuedAt / 1000).setExpirationTime(command.expiresAt / 1000).sign(pair.privateKey);
  const renewed = { ...h.request, command, access: { ticket, expiresAt: command.expiresAt } };
  h.owner.command = command;
  assert.equal(parseHistoricalTransportRequest('offer', renewed).command.sessionId, h.request.command.sessionId);
  await h.authority.authorize('bearer', user, renewed);
  await assert.rejects(() => h.authority.authorize('bearer', user, h.request), denied(403));
});

test('a matching terminal close ACK succeeds even when the owner has removed its completed command', async () => {
  const h = await fixture();
  h.request.command.action = 'close';
  delete h.request.sdp;
  let checks = 0;
  const bridge = new HistoricalTransportBridge({
    verifyBearer: async () => user, authority: { authorize: async () => { checks += 1; if (checks > 1) throw new Error('terminal command removed'); }, verifyTransportResult: async (_bearer, _user, operation, actual, result) => { assert.equal(operation, 'session'); assert.equal(actual.command.commandId, h.request.command.commandId); assert.equal(result.readerClosed, true); } },
    dispatch: async () => ({ sourceResult: { ...h.sourceResult, state: 'closed', readerClosed: true, sdp: undefined, answerType: undefined } }), ice: () => [],
  });
  assert.deepEqual(await bridge.handle('session', h.request, 'bearer'), { accepted: true, sessionId: id, commandId: id, revision: 1, route: 'direct' });
  assert.equal(checks, 1);
});
