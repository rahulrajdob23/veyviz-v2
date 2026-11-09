import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { parseApiGatewayCommandPayload, RECORDING_CATALOG_COMMANDS, RECORDING_HISTORICAL_COMMANDS, RECORDING_RETENTION_COMMAND } = require('../../libs/contracts/dist/index.js');
const authority = { principalId: 'viewer', recordingCameraIds: ['camera'], alertCameraIds: [], exportCameraIds: [], deleteCameraIds: [] };
const base = { tenantId: 'tenant', internalToken: 'internal', authority };

test('registered catalog commands apply their distinct strict schemas instead of fallback envelopes', () => {
  const payloads = [
    [RECORDING_CATALOG_COMMANDS.list, { ...base, query: {} }],
    [RECORDING_CATALOG_COMMANDS.events, { ...base, owner: 'recordings', sourceId: 'recording', query: {} }],
    [RECORDING_CATALOG_COMMANDS.windowEvents, { ...base, query: { cameraId: 'camera', from: 0, to: 1000 } }],
    [RECORDING_CATALOG_COMMANDS.read, { ...base, owner: 'recordings', sourceId: 'recording' }],
    [RECORDING_CATALOG_COMMANDS.coverage, { ...base, query: { from: 0, to: 1000 } }],
    [RECORDING_CATALOG_COMMANDS.alertClips, { ...base, query: {}, after: null, take: 10 }],
    [RECORDING_CATALOG_COMMANDS.alertRead, { ...base, sourceId: 'event' }],
    [RECORDING_CATALOG_COMMANDS.alertEvents, { ...base, cameraId: 'camera', from: 0, to: 1000, after: null, take: 10 }],
  ];
  for (const [command, payload] of payloads) {
    assert.equal(parseApiGatewayCommandPayload(command, payload).tenantId, 'tenant');
    assert.throws(() => parseApiGatewayCommandPayload(command, { ...payload, rawStorageKey: 'private' }));
  }
});

test('actor and source historical commands, retention and delete reject a bare mesh envelope', () => {
  const actorOrSourceCommands = Object.values(RECORDING_HISTORICAL_COMMANDS).filter(command => command !== RECORDING_HISTORICAL_COMMANDS.expire);
  for (const command of [...actorOrSourceCommands, RECORDING_RETENTION_COMMAND, 'recordings.delete']) {
    assert.throws(() => parseApiGatewayCommandPayload(command, { tenantId: 'tenant', internalToken: 'internal' }), command);
  }
});

test('historical expiry uses a strict bounded owner-worker envelope with mandatory tenant and internal token', () => {
  const command = RECORDING_HISTORICAL_COMMANDS.expire;
  const payload = { tenantId: 'tenant', internalToken: 'internal' };
  assert.deepEqual(parseApiGatewayCommandPayload(command, payload), { ...payload, limit: 20 });
  assert.equal(parseApiGatewayCommandPayload(command, { ...payload, limit: 100 }).limit, 100);
  for (const invalid of [{ internalToken: 'internal' }, { tenantId: 'tenant' }, { ...payload, internalToken: '' },
    { ...payload, limit: 0 }, { ...payload, limit: 101 }, { ...payload, principalId: 'forged' }, { ...payload, rawStorageKey: 'private' }]) {
    assert.throws(() => parseApiGatewayCommandPayload(command, invalid));
  }
});

test('purge owner admission is platform scoped and binds the exact target and owner', () => {
  const command = 'tenancy.tenant.purge_authorize_owner';
  const payload = { tenantId: 'platform', targetTenantId: 'tenant-a', purgeId: 'purge:1', owner: 'recordings', internalToken: 'internal' };
  assert.deepEqual(parseApiGatewayCommandPayload(command, payload), payload);
  assert.equal(parseApiGatewayCommandPayload(command, { ...payload, owner: 'alerts' }).owner, 'alerts');
  for (const patch of [{ tenantId: 'tenant-a' }, { targetTenantId: 'tenant-a-' }, { owner: 'unrelated' }, { purgeId: 'bad/id' }, { principalId: 'forged' }]) {
    assert.throws(() => parseApiGatewayCommandPayload(command, { ...payload, ...patch }));
  }
});

test('recording writes require fresh platform-scoped tenant lifecycle authority', () => {
  const command = 'tenancy.tenant.recording_write_authorize';
  const payload = { tenantId: 'platform', targetTenantId: 'tenant-a', internalToken: 'internal' };
  assert.deepEqual(parseApiGatewayCommandPayload(command, payload), payload);
  for (const patch of [{ tenantId: 'tenant-a' }, { targetTenantId: 'tenant-a-' }, { lifecycleState: 'ACTIVE' }, { principalId: 'forged' }]) {
    assert.throws(() => parseApiGatewayCommandPayload(command, { ...payload, ...patch }));
  }
});

test('existing export commands retain selected UTC interval and actual decoded frame evidence', () => {
  const actor = { tenantId: 'tenant', internalToken: 'internal', principalId: 'viewer', allowedCameraIds: ['camera'] };
  const selectedInterval = { from: 1000, to: 3000 };
  const request = parseApiGatewayCommandPayload('recordings.export.request', { ...actor, recordingId: 'recording', idempotencyKey: 'request-key', selectedInterval });
  assert.deepEqual(request.selectedInterval, selectedInterval);
  const completion = { tenantId: 'tenant', internalToken: 'internal', workerId: 'worker', jobId: 'job', claimToken: 'claim',
    nativeWriteState: 'confirmed', sizeBytes: 42, checksumSha256: 'a'.repeat(64), actualFrameBounds: { from: 1020, to: 2980 }, durationMs: 1960 };
  const parsed = parseApiGatewayCommandPayload('recordings.export.worker.complete', completion);
  assert.deepEqual(parsed.actualFrameBounds, completion.actualFrameBounds);
  assert.equal(parsed.nativeWriteState, 'confirmed');
  assert.equal(parsed.durationMs, 1960);
  const failure = { tenantId: 'tenant', internalToken: 'internal', workerId: 'worker', jobId: 'job', claimToken: 'claim', retryable: true, nativeWriteState: 'unknown' };
  const failed = parseApiGatewayCommandPayload('recordings.export.worker.fail', failure);
  assert.equal(failed.nativeWriteState, 'unknown');
  assert.throws(() => parseApiGatewayCommandPayload('recordings.export.worker.fail', { ...failure, nativeWriteState: 'assumed_drained' }));
  assert.throws(() => parseApiGatewayCommandPayload('recordings.export.request', { ...request, selectedInterval: { from: 0, to: 900001 } }));
});
