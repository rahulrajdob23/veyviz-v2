import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { DeviceIdentityPostgresService } from './device-identity-postgres.service';

const originalDbUrl = process.env.DEVICE_IDENTITY_DB_URL;
const originalStaleAfter = process.env.DEVICE_IDENTITY_RUNTIME_PROJECTION_STALE_AFTER_SECONDS;

afterEach(() => {
  restoreEnv('DEVICE_IDENTITY_DB_URL', originalDbUrl);
  restoreEnv('DEVICE_IDENTITY_RUNTIME_PROJECTION_STALE_AFTER_SECONDS', originalStaleAfter);
});

test('reports a current runtime projection outbox with no tenant data', async () => {
  const service = serviceWithOutboxRow({
    pending_count: '0',
    max_attempts: '0',
    oldest_pending_seconds: '0',
  });

  const result = await service.probeRuntimeProjectionOutbox();

  assert.equal(result.status, 'pass');
  assert.equal(result.reasonCode, 'device-identity-runtime-projection-current');
  assert.equal(result.metadata?.pendingCount, '0');
  assert.equal(JSON.stringify(result).includes('tenant-a'), false);
});

test('warns during a fresh retry and fails when a projection is stale', async () => {
  process.env.DEVICE_IDENTITY_RUNTIME_PROJECTION_STALE_AFTER_SECONDS = '60';
  const pending = serviceWithOutboxRow({
    pending_count: '1',
    max_attempts: '2',
    oldest_pending_seconds: '30',
  });
  const stale = serviceWithOutboxRow({
    pending_count: '1',
    max_attempts: '5',
    oldest_pending_seconds: '61',
  });

  const pendingResult = await pending.probeRuntimeProjectionOutbox();
  const staleResult = await stale.probeRuntimeProjectionOutbox();

  assert.equal(pendingResult.status, 'warn');
  assert.equal(pendingResult.reasonCode, 'device-identity-runtime-projection-pending');
  assert.equal(staleResult.status, 'fail');
  assert.equal(staleResult.reasonCode, 'device-identity-runtime-projection-stale');
  assert.equal(staleResult.metadata?.maxAttempts, '5');
  assert.equal(staleResult.metadata?.oldestPendingSeconds, '61');
});

function serviceWithOutboxRow(row: Record<string, string>) {
  process.env.DEVICE_IDENTITY_DB_URL = 'postgresql://local-test-only';
  const service = new DeviceIdentityPostgresService();
  (service as unknown as { pool: unknown }).pool = {
    query: async () => ({ rows: [row] }),
  };
  return service;
}

function restoreEnv(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
