import assert from 'node:assert/strict';
import test from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { HistoricalTransportAuthority, HistoricalTransportBridge, HistoricalTransportError, type HistoricalTransportRequest, type HistoricalSourceResult } from './historical-transport.js';

const keys = generateKeyPair('RS256');
const id = '11111111-1111-4111-8111-111111111111';
const user = { sub: 'reader', tenantId: 'tenant-a', roles: ['viewer'] };
async function harness() {
  const pair = await keys, now = Math.floor(Date.now() / 1000) * 1000;
  const command: HistoricalTransportRequest['command'] = {
    protocol: 'recording-historical-v1', ticketKind: 'recording_historical', principalType: 'user', subject: user.sub,
    binding: { tenantId: user.tenantId, connectorId: 'connector-a', agentId: 'agent-a', connectorBootId: id, cameraResourceId: 'canonical-camera', cameraId: 'camera-a', sourceId: 'source-a', sourceVersion: 'v1', recorderId: 'recorder-a', channelId: '101' },
    sessionId: id, commandId: id, revision: 1, action: 'open', from: 0, to: 60000, issuedAt: now, expiresAt: now + 30000, leaseExpiresAt: now + 30000, transportPolicy: 'direct_then_turn',
  };
  const ticket = await new SignJWT(command).setProtectedHeader({ alg: 'RS256', kid: 'test', typ: 'JWT' }).setIssuer('veyviz-hub').setSubject(user.sub).setAudience(`veyviz-recording-historical:${user.tenantId}:connector-a`).setJti(id).setIssuedAt(now / 1000).setExpirationTime(command.expiresAt / 1000).sign(pair.privateKey);
  const request: HistoricalTransportRequest = { command, access: { ticket, expiresAt: command.expiresAt }, route: 'direct', sdp: 'v=0\r\na=original-offer' };
  const sourceResult: HistoricalSourceResult = { sessionId: id, commandId: id, revision: 1, binding: command.binding, state: 'opened', readerClosed: false, reason: 'none', error: '', route: 'direct', tenantId: user.tenantId, agentId: 'agent-a', cameraId: 'camera-a', sdp: 'v=0\r\na=source-answer', answerType: 'answer', sourceProof: 'signed.source.proof' };
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const control = { proofStatus: 200, receiptPatch: {} as Record<string, unknown>, revokeAfterProof: false, receiptPadding: 0, wait: undefined as Promise<void> | undefined, onProof: undefined as (() => void) | undefined };
  let proofs = 0;
  const authority = new HistoricalTransportAuthority({
    key: createLocalJWKSet({ keys: [{ ...await exportJWK(pair.publicKey), kid: 'test', alg: 'RS256', use: 'sig' }] }),
    fetch: async (url, init) => {
      calls.push({ url: String(url), init });
      if (init?.method === 'POST') {
        proofs += 1;
        control.onProof?.();
        if (control.wait) await control.wait;
        return Response.json({ data: { accepted: true, sessionId: id, commandId: id, revision: 1, route: 'direct', operation: 'offer', ...control.receiptPatch, ...(control.receiptPadding ? { padding: 'x'.repeat(control.receiptPadding) } : {}) } }, { status: control.proofStatus });
      }
      return Response.json({ data: { command, sessionId: id, state: 'ready', cameraResourceId: command.binding.cameraResourceId, sourceId: command.binding.sourceId, sourceVersion: command.binding.sourceVersion, from: command.from, to: command.to, leaseExpiresAt: command.leaseExpiresAt } }, { status: control.revokeAfterProof && proofs ? 403 : 200 });
    },
  });
  const bridge = new HistoricalTransportBridge({ verifyBearer: async () => user, authority, ice: () => [], dispatch: async () => ({ sourceResult }) });
  return { command, request, sourceResult, calls, control, bridge, authority };
}
const denied = (status: number) => (error: unknown) => error instanceof HistoricalTransportError && error.status === status;

test('the broker requires the exact human-scoped owner proof receipt before projecting safe SDP', async () => {
  const h = await harness();
  const result = await h.bridge.handle('offer', h.request, 'human-bearer');
  assert.deepEqual(result, { answer: { type: 'answer', sdp: h.sourceResult.sdp }, route: 'direct' });
  assert.deepEqual(h.calls.map(call => call.init?.method), ['GET', 'POST', 'GET']);
  const proof = h.calls[1];
  assert.equal(proof.url, `http://api-gateway-core:3001/api/recordings/historical/sessions/${id}/transport-result`);
  assert.deepEqual(proof.init?.headers, { authorization: 'Bearer human-bearer', accept: 'application/json', 'content-type': 'application/json' });
  assert.equal(proof.init?.cache, 'no-store'); assert.equal(proof.init?.redirect, 'error');
  assert.deepEqual(JSON.parse(String(proof.init?.body)), { operation: 'offer', command: h.command, route: 'direct', offerSdp: h.request.sdp, result: h.sourceResult });
  assert(!JSON.stringify(result).includes('sourceProof'));
  assert(!JSON.stringify(result).includes('connector-a'));
});

test('a completed MQTT exchange remains unresolved until the owner authenticates its source certificate', { timeout: 3000 }, async () => {
  const h = await harness();
  let permit: (() => void) | undefined, returned = false;
  h.control.wait = new Promise<void>(resolve => { permit = resolve; });
  const entered = new Promise<void>(resolve => { h.control.onProof = resolve; });
  const pending = h.bridge.handle('offer', h.request, 'bearer').then(value => { returned = true; return value; });
  await entered;
  assert(h.calls.some(call => call.init?.method === 'POST'));
  assert.equal(returned, false);
  permit!();
  assert.equal((await pending).route, 'direct');
});

test('another enrolled connector or modified SDP fails when the source owner denies the proof', async () => {
  const h = await harness(); h.control.proofStatus = 403;
  h.sourceResult.sdp = 'v=0\r\na=forged-same-topic'; h.sourceResult.sourceProof = 'other.enrolled.signature';
  await assert.rejects(() => h.bridge.handle('offer', h.request, 'bearer'), error => error instanceof HistoricalTransportError && error.code === 'historical_source_proof_denied' && !error.message.includes('forged'));
  assert.equal(h.calls[1].init?.method, 'POST');
});

test('permission or source revocation after verified proof still prevents SDP disclosure', async () => {
  const h = await harness(); h.control.revokeAfterProof = true;
  await assert.rejects(() => h.bridge.handle('offer', h.request, 'bearer'), denied(403));
  assert.deepEqual(h.calls.map(call => call.init?.method), ['GET', 'POST', 'GET']);
});

test('unsigned replies and mutated correlation fields never reach the proof verifier', async () => {
  for (const patch of [{ sourceProof: '' }, { sourceProof: 'not-a-jws' }, { commandId: '22222222-2222-4222-8222-222222222222' }, { binding: undefined }]) {
    const h = await harness(); Object.assign(h.sourceResult, patch);
    await assert.rejects(() => h.bridge.handle('offer', h.request, 'bearer'), denied(403));
    assert.equal(h.calls.length, 1);
  }
});

test('signed source errors require owner verification and reveal only a safe classification', async () => {
  for (const accepted of [true, false]) {
    const h = await harness(); h.control.proofStatus = accepted ? 200 : 403;
    h.sourceResult.error = 'private-source-provider-details'; h.sourceResult.state = 'rejected';
    delete h.sourceResult.sdp; delete h.sourceResult.answerType;
    await assert.rejects(() => h.bridge.handle('offer', h.request, 'bearer'), error => error instanceof HistoricalTransportError && error.code === (accepted ? 'historical_source_refused' : 'historical_source_proof_denied') && !error.message.includes('private'));
    assert.equal(h.calls[1].init?.method, 'POST');
    assert.equal(h.calls.length, accepted ? 3 : 2);
  }
});

test('a proof receipt cannot substitute dispatch revision, route, operation, key or acceptance', async () => {
  for (const patch of [{ accepted: false }, { commandId: 'other' }, { revision: 2 }, { route: 'turn' }, { operation: 'session' }, { certificate: 'caller-key' }]) {
    const h = await harness(); h.control.receiptPatch = patch;
    await assert.rejects(() => h.bridge.handle('offer', h.request, 'bearer'), denied(403));
    assert.equal(h.calls.length, 2);
  }
});

test('an oversized owner receipt is rejected without exposing raw proof or SDP', async () => {
  const h = await harness(); h.control.receiptPadding = 9000;
  await assert.rejects(() => h.bridge.handle('offer', h.request, 'bearer'), denied(503));
});
