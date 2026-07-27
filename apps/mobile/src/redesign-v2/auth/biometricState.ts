// Pure state machine for the v2 biometric unlock gate. No expo-local-authentication
// import, no storage, no React - those live in biometricStore (Task 13) and the
// auth controller (Task 16). Every failure branch below routes to a state that
// still requires a password or a full re-authentication; none reach 'unlocked'
// except the 'success' outcome, so an unavailable/not-enrolled/error device is
// never left inside the app.

export type BiometricCapability = {
  hasHardware: boolean;
  isEnrolled: boolean;
};

export type BiometricAvailability = 'available' | 'no-hardware' | 'not-enrolled';

export type UnlockOutcome = 'success' | 'cancelled' | 'lockout' | 'enrollment-changed' | 'failed';

export type UnlockState =
  | { phase: 'prompting' }
  | { phase: 'unlocked' }
  | { phase: 'password-fallback'; reason: UnlockOutcome }
  | { phase: 'reauthenticate-required'; reason: 'enrollment-changed' };

export const GRACE_PERIODS = {
  immediately: 0,
  oneMinute: 60_000,
  fiveMinutes: 300_000,
  fifteenMinutes: 900_000,
} as const;

export function resolveAvailability(capability: BiometricCapability): BiometricAvailability {
  if (!capability.hasHardware) return 'no-hardware';
  if (!capability.isEnrolled) return 'not-enrolled';
  return 'available';
}

export function canOfferEnrollment(capability: BiometricCapability): boolean {
  return resolveAvailability(capability) === 'available';
}

export function nextUnlockState(outcome: UnlockOutcome): UnlockState {
  if (outcome === 'success') return { phase: 'unlocked' };
  // Changed enrollment means the protected key is untrustworthy, so a local
  // password fallback is not enough - the caller must force a full sign-in.
  if (outcome === 'enrollment-changed') {
    return { phase: 'reauthenticate-required', reason: 'enrollment-changed' };
  }
  // cancelled, lockout, failed: none of these prove identity, so they fail
  // closed into a password fallback rather than an unlocked state.
  return { phase: 'password-fallback', reason: outcome };
}

export function shouldRequireUnlock(input: {
  enabled: boolean;
  backgroundedAt: number | null;
  now: number;
  gracePeriodMs: number;
}): boolean {
  if (!input.enabled) return false;
  // An unknown background time cannot prove the grace period held, so fail closed.
  if (input.backgroundedAt === null) return true;
  return input.now - input.backgroundedAt > input.gracePeriodMs;
}
