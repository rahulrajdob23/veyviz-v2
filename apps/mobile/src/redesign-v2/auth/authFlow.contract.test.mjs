import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { resolveLaunchDestination } = loadServiceModule('../redesign-v2/auth/authFlow.ts');

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test('a cold start without stored authority goes to discovery', () => {
  assert.deepEqual(
    plain(
      resolveLaunchDestination({
        bootstrapStatus: 'signed-out',
        biometricEnabled: false,
        biometricUsable: false,
        requiresUnlock: true,
        hasAccount: false,
      }),
    ),
    { route: 'Discovery' },
  );
});

test('a stored session without account context cannot enter the app', () => {
  assert.deepEqual(
    plain(
      resolveLaunchDestination({
        bootstrapStatus: 'authenticated',
        biometricEnabled: false,
        biometricUsable: false,
        requiresUnlock: false,
        hasAccount: false,
      }),
    ),
    { route: 'Discovery' },
  );
});

test('an authenticated session inside the grace period enters the app', () => {
  assert.deepEqual(
    plain(
      resolveLaunchDestination({
        bootstrapStatus: 'authenticated',
        biometricEnabled: true,
        biometricUsable: true,
        requiresUnlock: false,
        hasAccount: true,
      }),
    ),
    { route: 'Tabs' },
  );
});

test('an authenticated session past the grace period reaches unlock', () => {
  assert.deepEqual(
    plain(
      resolveLaunchDestination({
        bootstrapStatus: 'authenticated',
        biometricEnabled: true,
        biometricUsable: true,
        requiresUnlock: true,
        hasAccount: true,
      }),
    ),
    { route: 'Unlock' },
  );
});

test('a protected-only cold session reaches unlock without reading its key', () => {
  assert.deepEqual(
    plain(
      resolveLaunchDestination({
        bootstrapStatus: 'signed-out',
        biometricEnabled: true,
        biometricUsable: true,
        requiresUnlock: true,
        hasAccount: true,
      }),
    ),
    { route: 'Unlock' },
  );
});

test('unusable biometrics or missing account context fail closed to discovery', () => {
  for (const input of [
    {
      bootstrapStatus: 'authenticated',
      biometricEnabled: true,
      biometricUsable: false,
      requiresUnlock: true,
      hasAccount: true,
    },
    {
      bootstrapStatus: 'authenticated',
      biometricEnabled: true,
      biometricUsable: true,
      requiresUnlock: true,
      hasAccount: false,
    },
  ]) {
    assert.deepEqual(plain(resolveLaunchDestination(input)), { route: 'Discovery' });
  }
});
