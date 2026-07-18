import assert from 'node:assert/strict';
import test from 'node:test';
import { assertLegacyVmAdapterMode } from './runtime-mode.mjs';

test('legacy refresher starts only with an explicit local VM profile', () => {
  assert.deepEqual(
    assertLegacyVmAdapterMode({
      NODE_ENV: 'development',
      VEYVIZ_RUNTIME_PROFILE: 'local-vm',
      RUNTIME_CONFIG_LEGACY_VM_ADAPTER_ENABLED: 'true',
    }),
    { authority: 'runtime-config-controller', adapter: 'legacy-vm' },
  );
});

test('legacy refresher fails closed in production even when explicitly enabled', () => {
  assert.throws(
    () =>
      assertLegacyVmAdapterMode({
        NODE_ENV: 'production',
        VEYVIZ_RUNTIME_PROFILE: 'local-vm',
        RUNTIME_CONFIG_LEGACY_VM_ADAPTER_ENABLED: 'true',
      }),
    /production authority is runtime-config-controller/,
  );
});

test('legacy refresher fails closed without the explicit adapter flag', () => {
  assert.throws(
    () =>
      assertLegacyVmAdapterMode({ NODE_ENV: 'development', VEYVIZ_RUNTIME_PROFILE: 'local-vm' }),
    /local VM compatibility adapter/,
  );
});
