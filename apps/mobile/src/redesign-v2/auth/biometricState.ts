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

export type UnlockOutcome = 'success' | 'cancelled' | 'use-password' | 'lockout' | 'enrollment-changed' | 'failed';

export type ReauthenticationReason = 'enrollment-changed' | 'storage-failure' | 'protection-lost';

// Why the password box is being shown. UnlockOutcome above only describes what the SENSOR
// did, and the password box is also reached after a gesture that worked perfectly - the
// sign-in it was holding had expired, or the phone could not reach Veyviz to renew it. Those
// two used to borrow 'cancelled' and 'failed', so the owner was told either nothing at all
// or "we could not read your fingerprint" about a fingerprint that had just been read fine.
export type PasswordFallbackReason = UnlockOutcome | 'session-expired' | 'offline';

export type UnlockState =
  | { phase: 'prompting' }
  | { phase: 'unlocked' }
  | { phase: 'session-unavailable' }
  | { phase: 'password-fallback'; reason: PasswordFallbackReason }
  | { phase: 'reauthenticate-required'; reason: ReauthenticationReason };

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

// Classifies the error expo-secure-store throws when reading the protected session.
//
// The protected key is created with setUserAuthenticationRequired(true) and no validity
// duration (expo-secure-store AESEncryptor.kt:63), so reading it requires a per-use
// biometric gesture through a CryptoObject. That read IS the authentication. A separate
// LocalAuthentication.authenticateAsync call cannot satisfy the key and only costs the
// owner a second fingerprint prompt for one unlock - which is exactly what the device log
// showed: two BiometricPrompt windows, two FingerprintAuthenticationClient requests.
//
// With that call gone, the outcome has to be read off this error instead. The strings come
// from expo-secure-store's own AuthenticationPrompt.kt error map and its
// SecureStoreExceptions.kt wrappers, matched case-insensitively on substrings so a reworded
// prefix does not silently reclassify anything.
//
// THE DEFAULT MATTERS MORE THAN THE ACCURACY. Only 'enrollment-changed' entitles a caller
// to destroy the stored session, and destroying it costs the owner a full re-login with
// email and password. Every unrecognised error therefore lands on 'failed', which keeps the
// enrolment and lets them simply try again. Calling a cancelled prompt 'enrollment-changed'
// is how a single mistaken tap turned into signing in from scratch.
export function classifySecureStoreFailure(error: unknown): UnlockOutcome {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'use-password' || code === 'cancelled' || code === 'lockout') return code;
  if (code === 'unreadable') return 'enrollment-changed';
  // Duck-typed rather than `error instanceof Error`. The rejection crossing the native
  // bridge is expo's own CodedException, which is not guaranteed to be an instance of this
  // realm's Error - and an instanceof check that quietly fails reads every error as
  // unrecognised, which is how a cancel would land on 'failed' instead of 'cancelled'.
  // Anything carrying a string `message` is good enough to classify.
  const carrier = error as { message?: unknown } | null | undefined;
  const raw =
    typeof error === 'string' ? error : typeof carrier?.message === 'string' ? carrier.message : '';
  const message = raw.toLowerCase();

  // The device's own fingerprint records changed, or the key they protected is gone. This
  // is the only branch where the stored session is genuinely untrustworthy.
  if (
    message.includes('no biometrics') ||
    message.includes('not enrolled') ||
    message.includes('keypermanentlyinvalidated') ||
    message.includes('key permanently invalidated') ||
    message.includes('could not decrypt')
  ) {
    return 'enrollment-changed';
  }
  if (message.includes('cancel')) return 'cancelled';
  if (message.includes('lockout')) return 'lockout';
  return 'failed';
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
