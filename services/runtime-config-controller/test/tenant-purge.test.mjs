import assert from 'node:assert/strict';
import test from 'node:test';
import { TENANT_PURGE_UNCONFIGURED_MARKER } from '@veyviz/contracts';
import { RuntimeConfigController, purgeRuntimeConfigTenant } from '../dist/index.js';
import { RUNTIME_CONFIG_OWNED_COLLECTIONS } from './owned-collections.mjs';

// The runtime-config half of a tenant purge, called by `services/topology` over the internal HTTP
// door. See src/tenant-purge.ts for why the caller is topology and not the tenancy purge driver, and
// why the collections it reports are the ones it reports.
//
// THE COLLECTION NAMES ARE THE POINT. `readPurgeResult` (services/tenancy/src/purge/tenant-purge.ts)
// refuses a success whose `deleted` map does not name every collection the owner is declared to own,
// and topology relays these keys verbatim into its own reply. A key renamed here is a purge step that
// fails as `purge_reply_unreadable` on the live cell, so the names are asserted rather than counted.

const OWNED = RUNTIME_CONFIG_OWNED_COLLECTIONS;

function storeReturning(deleted, calls = []) {
  return {
    calls,
    async purgeTenant(tenantId) {
      calls.push(tenantId);
      return deleted;
    },
  };
}

test('deletes through the store and reports a count for every owned collection', async () => {
  const calls = [];
  const store = storeReturning(
    {
      runtimeConfigTopologySnapshots: 1,
      runtimeConfigCameraStreamPolicies: 4,
      runtimeConfigStreamPolicyOutbox: 2,
    },
    calls,
  );
  const result = await purgeRuntimeConfigTenant(store, 'kgf-studio');
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.deleted).sort(), [...OWNED].sort());
  assert.deepEqual(calls, ['kgf-studio'], 'the store is asked exactly once, for that tenant');
});

test('trims the tenant id before it reaches the store', async () => {
  const calls = [];
  await purgeRuntimeConfigTenant(storeReturning({}, calls), '  kgf-studio\n');
  assert.deepEqual(calls, ['kgf-studio']);
});

test('all-zero counts are a legitimate success — that is what a re-drive looks like', async () => {
  const store = storeReturning({
    runtimeConfigTopologySnapshots: 0,
    runtimeConfigCameraStreamPolicies: 0,
    runtimeConfigStreamPolicyOutbox: 0,
  });
  const result = await purgeRuntimeConfigTenant(store, 'kgf-studio');
  assert.equal(result.ok, true);
  assert.deepEqual(Object.values(result.deleted), [0, 0, 0]);
});

test('an empty or blank tenant id is refused, and the store is never touched', async () => {
  for (const tenantId of ['', '   ', '\n']) {
    const calls = [];
    const result = await purgeRuntimeConfigTenant(storeReturning({}, calls), tenantId);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'runtime_config_purge_tenant_id_required');
    assert.deepEqual(calls, [], 'a blank tenant must never reach a deleteMany filter');
  }
});

// F3(b) — A CONTROLLER WITH NO AUTHORITY STORE IS A DEPLOYMENT FACT, NOT A TRANSIENT. It means this
// pod was started without `RUNTIME_CONFIG_MONGO_URI_FILE`; no number of retries mounts a secret. The
// tenancy engine parks on the marker and spends no attempt, so the purge waits for the deploy instead
// of burning eight attempts and stranding the tenant terminal in PURGING with twelve owners' data
// already destroyed.
function controllerWithAuthority(authority) {
  return new RuntimeConfigController(
    { readRequestConfigMap: async () => null },
    { async load() {} },
    { controllerVersion: 'purge-test', reconcileIntervalMs: 1000 },
    undefined,
    authority,
  );
}

test('a controller with no authority store refuses with the park marker', async () => {
  const result = await controllerWithAuthority(undefined).purgeTenant('kgf-studio');

  assert.equal(result.ok, false);
  assert.ok(
    result.reason.includes(TENANT_PURGE_UNCONFIGURED_MARKER),
    'the engine matches this marker to park; without it the refusal spends the attempt budget',
  );
  assert.match(result.reason, /runtime_config_authority_store_not_configured/);
});

// The other direction, and it is the half that keeps the marker meaningful: a controller that HAS a
// store relays that store's own refusal unmarked, so a genuine store failure still spends an attempt.
test("a controller with a store does not mark the store's own refusal as unconfigured", async () => {
  const result = await controllerWithAuthority({
    async purgeTenant() {
      throw new Error('connection refused');
    },
  }).purgeTenant('kgf-studio');

  assert.equal(result.ok, false);
  assert.equal(result.retryable, true);
  assert.ok(!result.reason.includes(TENANT_PURGE_UNCONFIGURED_MARKER));
  assert.match(result.reason, /runtime_config_purge_store_unavailable/);
});

test('a store failure refuses retryably rather than claiming a partial success', async () => {
  const result = await purgeRuntimeConfigTenant(
    {
      async purgeTenant() {
        throw new Error('connection refused');
      },
    },
    'kgf-studio',
  );
  assert.equal(result.ok, false);
  assert.equal(result.retryable, true);
  assert.match(result.reason, /runtime_config_purge_store_unavailable/);
  assert.match(result.reason, /connection refused/);
});
