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
        requiresUnlock: true,
        hasAccount: true,
      }),
    ),
    { route: 'Unlock' },
  );
});

test('missing account context fails closed to discovery', () => {
  assert.deepEqual(
    plain(
      resolveLaunchDestination({
        bootstrapStatus: 'authenticated',
        biometricEnabled: true,
        requiresUnlock: true,
        hasAccount: false,
      }),
    ),
    { route: 'Discovery' },
  );
});

// An owner who turned fingerprint unlock on must never be dropped at "enter your email".
// Whether the sensor can actually be used this second is not decided here and not guessed
// at: the unlock screen asks the sensor itself, and shows the password box beside it when
// the answer is no. Deciding it here is what used to cost an enrolled owner a full sign-in
// because the phone happened to say "busy" once at launch.
test('an enrolled owner with an account always reaches the sensor, never the email screen', () => {
  for (const bootstrapStatus of ['authenticated', 'signed-out', 'error']) {
    assert.deepEqual(
      plain(
        resolveLaunchDestination({
          bootstrapStatus,
          biometricEnabled: true,
          requiresUnlock: true,
          hasAccount: true,
        }),
      ),
      { route: 'Unlock' },
    );
  }
});
