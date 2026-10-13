export type LaunchDestination = { route: 'Unlock' } | { route: 'Discovery' } | { route: 'Tabs' };

// There was a `biometricUsable` input here, and a false answer sent an owner who HAD turned
// fingerprint unlock on all the way back to "enter your email" - the one route by which the
// password screen was still reachable with a fingerprint set up, and the reason the sensor
// read as a way back rather than a way in.
//
// The probe behind that flag (expo-secure-store's own biometric check) answers false for a
// sensor that is merely busy and for a state the phone could not determine, not only for a
// phone whose fingerprints are gone. So one unlucky moment at launch cost the owner a sign-in
// from scratch. The sensor itself is the evidence now: an enrolled owner with an account to
// address always reaches Unlock, where the gesture is the first thing offered and the password
// box appears on that same screen if it genuinely cannot be used.
export function resolveLaunchDestination(input: {
  bootstrapStatus: 'signed-out' | 'authenticated' | 'error';
  biometricEnabled: boolean;
  requiresUnlock: boolean;
  hasAccount: boolean;
}): LaunchDestination {
  if (input.bootstrapStatus === 'authenticated' && !input.hasAccount) {
    return { route: 'Discovery' };
  }
  if (input.biometricEnabled) {
    if (!input.hasAccount) return { route: 'Discovery' };
    if (input.requiresUnlock || input.bootstrapStatus !== 'authenticated') {
      return { route: 'Unlock' };
    }
    return { route: 'Tabs' };
  }

  return input.bootstrapStatus === 'authenticated' ? { route: 'Tabs' } : { route: 'Discovery' };
}
