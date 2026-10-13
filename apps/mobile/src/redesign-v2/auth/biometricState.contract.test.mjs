import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/auth/biometricState.ts');

test('availability reflects the device honestly', () => {
  assert.equal(m.resolveAvailability({ hasHardware: true, isEnrolled: true }), 'available');
  assert.equal(m.resolveAvailability({ hasHardware: false, isEnrolled: false }), 'no-hardware');
  assert.equal(m.resolveAvailability({ hasHardware: true, isEnrolled: false }), 'not-enrolled');
});

test('enrollment is only offered when the device can actually do it', () => {
  assert.equal(m.canOfferEnrollment({ hasHardware: true, isEnrolled: true }), true);
  assert.equal(m.canOfferEnrollment({ hasHardware: true, isEnrolled: false }), false);
  assert.equal(m.canOfferEnrollment({ hasHardware: false, isEnrolled: false }), false);
});

// Only 'enrollment-changed' entitles the caller to destroy the stored session, and that
// costs the owner a full sign-in with email and password. The product owner hit exactly
// this: "first it asks for fingerprint then it takes to the discovery of tenant, once
// discovered and selected, the user must enter the password and again the next page asks
// for fingerprint." A dismissed prompt must never be read as a changed enrolment.
//
// The strings are expo-secure-store's own, from AuthenticationPrompt.kt's error map and
// the CodedException wrappers in SecureStoreExceptions.kt.
test('a dismissed or failed prompt never destroys the enrolment', () => {
  assert.equal(
    m.classifySecureStoreFailure(
      new Error('Could not Authenticate the user: User canceled the authentication'),
    ),
    'cancelled',
  );
  assert.equal(
    m.classifySecureStoreFailure(new Error('Could not Authenticate the user: Lockout')),
    'lockout',
  );
  assert.equal(
    m.classifySecureStoreFailure(new Error('Could not Authenticate the user: Lockout permanent')),
    'lockout',
  );
  assert.equal(
    m.classifySecureStoreFailure(new Error('Could not Authenticate the user: Timeout')),
    'failed',
  );
  assert.equal(
    m.classifySecureStoreFailure(new Error('Could not Authenticate the user: Unable to process')),
    'failed',
  );
  // None of the above may reach the one outcome that wipes the session.
  for (const message of [
    'User canceled the authentication',
    'Lockout',
    'Timeout',
    'Vendor error',
    'Hardware unavailable',
  ]) {
    assert.notEqual(m.classifySecureStoreFailure(new Error(message)), 'enrollment-changed');
  }
});

test('a genuinely changed enrolment is recognised so the stale session is dropped', () => {
  assert.equal(
    m.classifySecureStoreFailure(
      new Error('Could not Authenticate the user: No biometrics are currently enrolled'),
    ),
    'enrollment-changed',
  );
  assert.equal(
    m.classifySecureStoreFailure(
      new Error('Could not Authenticate the user: No biometrics enrolled'),
    ),
    'enrollment-changed',
  );
  assert.equal(
    m.classifySecureStoreFailure(
      new Error(
        "Could not decrypt the value for key 'x' under keychain 'y'. Caused by: KeyPermanentlyInvalidatedException",
      ),
    ),
    'enrollment-changed',
  );
});

test('an unrecognised failure defaults to the harmless class', () => {
  // The default is the whole safety property: mis-classifying something unknown as a changed
  // enrolment costs a full re-login, while mis-classifying it as a failure costs one retry.
  assert.equal(
    m.classifySecureStoreFailure(new Error('something nobody has seen before')),
    'failed',
  );
  assert.equal(m.classifySecureStoreFailure(undefined), 'failed');
  assert.equal(m.classifySecureStoreFailure(null), 'failed');
  assert.equal(m.classifySecureStoreFailure({}), 'failed');
  assert.equal(m.classifySecureStoreFailure('plain string with no clue'), 'failed');
});

// Objects returned across the vm sandbox boundary carry a different realm's
// Object prototype, so a plain-literal deepEqual reports "same structure but
// not reference-equal" even when correct. Normalize through JSON, the same way
// every other suite using mobileMediaTestLoader.mjs does.
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

test('every failure leaves the user a way in', () => {
  assert.deepEqual(plain(m.nextUnlockState('success')), { phase: 'unlocked' });
  assert.deepEqual(plain(m.nextUnlockState('cancelled')), {
    phase: 'password-fallback',
    reason: 'cancelled',
  });
  assert.deepEqual(plain(m.nextUnlockState('lockout')), {
    phase: 'password-fallback',
    reason: 'lockout',
  });
  assert.deepEqual(plain(m.nextUnlockState('failed')), {
    phase: 'password-fallback',
    reason: 'failed',
  });
});

test('changed enrollment forces a full re-authentication, not a fallback', () => {
  assert.deepEqual(plain(m.nextUnlockState('enrollment-changed')), {
    phase: 'reauthenticate-required',
    reason: 'enrollment-changed',
  });
});

test('unlock is never required when the feature is off', () => {
  assert.equal(
    m.shouldRequireUnlock({ enabled: false, backgroundedAt: 0, now: 10_000_000, gracePeriodMs: 0 }),
    false,
  );
});

test('the grace period is honoured and expires', () => {
  const base = {
    enabled: true,
    backgroundedAt: 1_000_000,
    gracePeriodMs: m.GRACE_PERIODS.fiveMinutes,
  };
  assert.equal(m.shouldRequireUnlock({ ...base, now: 1_060_000 }), false);
  assert.equal(m.shouldRequireUnlock({ ...base, now: 1_400_000 }), true);
});

test('immediately means immediately, and an unknown background time locks', () => {
  assert.equal(
    m.shouldRequireUnlock({
      enabled: true,
      backgroundedAt: 999_999,
      now: 1_000_000,
      gracePeriodMs: 0,
    }),
    true,
  );
  assert.equal(
    m.shouldRequireUnlock({
      enabled: true,
      backgroundedAt: null,
      now: 1_000_000,
      gracePeriodMs: 900_000,
    }),
    true,
  );
});
