// Pure model for the Settings screen's fingerprint-unlock and
// require-unlock-after controls. No storage, no expo-local-authentication -
// those stay in the screen and in the existing auth/ modules this file only
// reads from.
import { GRACE_PERIODS } from '../auth/biometricState';

export type UnlockDelayOption = keyof typeof GRACE_PERIODS;

export const UNLOCK_DELAY_KEY = 'veyviz.mobile.v2.unlock-delay';

export const UNLOCK_DELAY_OPTIONS: readonly UnlockDelayOption[] = [
  'immediately',
  'oneMinute',
  'fiveMinutes',
  'fifteenMinutes',
];

export function unlockDelayLabel(option: UnlockDelayOption): string {
  if (option === 'immediately') return 'Immediately';
  if (option === 'oneMinute') return 'After 1 minute';
  if (option === 'fiveMinutes') return 'After 5 minutes';
  return 'After 15 minutes';
}

export function unlockDelayMs(option: UnlockDelayOption): number {
  return GRACE_PERIODS[option];
}

// Turning fingerprint unlock OFF removes a security control, so it always
// requires a reauthentication confirmation first. Turning it ON needs no
// extra confirmation - enrollment already proved the fingerprint works.
export function biometricToggleRequiresConfirmation(nextEnabled: boolean): boolean {
  return nextEnabled === false;
}
