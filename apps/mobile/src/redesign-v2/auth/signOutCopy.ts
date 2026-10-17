// apps/mobile/src/redesign-v2/auth/signOutCopy.ts
//
// The one sentence every sign-out confirmation shows the owner, read from here
// by all four places that ask it: the More hub's own button, the workspace
// switcher sheet, RedesignV2App's account sheet, and the "switch account"
// question reached from a failed fingerprint unlock. All four end the same
// session the same way - before this they were four separately authored
// strings saying the same thing, free to drift apart one word at a time.
import type { TFunction } from 'i18next';

export function signOutConsequence(fingerprintEnrolled: boolean, t?: TFunction<'auth'>): string {
  if (t) return t(fingerprintEnrolled ? 'signOutFingerprint' : 'signOutPlain');
  return fingerprintEnrolled
    ? "Signing out removes this account from the phone. You will need your password to come back in, and fingerprint unlock will be turned off - you'll need to set it up again next time."
    : 'Signing out removes this account from the phone. You will need your password to come back in.';
}
