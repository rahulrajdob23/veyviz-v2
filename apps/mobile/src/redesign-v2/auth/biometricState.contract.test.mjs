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

// Objects returned across the vm sandbox boundary carry a different realm's
// Object prototype, so a plain-literal deepEqual reports "same structure but
// not reference-equal" even when correct. Normalize through JSON, matching
// the pattern used by mobileScreenState.contract.test.mjs for the same loader.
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
