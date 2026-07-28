// Pure model for the Settings screen's fingerprint-unlock and
// require-unlock-after controls. No storage, no expo-local-authentication -
// those stay in the screen and in the existing auth/ modules this file only
// reads from.
import { GRACE_PERIODS } from '../auth/biometricState';

export type UnlockDelayOption = keyof typeof GRACE_PERIODS;

export const UNLOCK_DELAY_KEY = 'veyviz.mobile.v2.unlock-delay';

export const THEME_KEY = 'veyviz.mobile.v2.theme';

// The design's footer line is "Veyviz Mobile v2 - 2.0.0 (preview)" (prototype
// 476, 992). The number is design fiction: app.json says 0.1.0 and there is no
// expo-constants in this workspace to read a real build number from, so the
// version is omitted rather than invented. What the line is FOR still survives
// - it tells an owner this is a preview build and not the finished product.
// Upgrade path: add expo-constants and render its real nativeApplicationVersion.
export const APP_BUILD_LABEL = 'Veyviz Mobile v2 · preview';

// The design's Appearance row names the theme you would switch TO, not the one
// you are in: `s.theme==='dark' ? 'Light' : 'Dark'` (Veyviz Mobile v2.dc.html
// line 1375), rendered as "{{ themeLabel }} mode".
export function themeToggleLabel(scheme: 'light' | 'dark'): string {
  return scheme === 'dark' ? 'Light mode' : 'Dark mode';
}

export function nextTheme(scheme: 'light' | 'dark'): 'light' | 'dark' {
  return scheme === 'dark' ? 'light' : 'dark';
}

export function isThemeScheme(value: unknown): value is 'light' | 'dark' {
  return value === 'light' || value === 'dark';
}

export const UNLOCK_DELAY_OPTIONS: readonly UnlockDelayOption[] = [
  'immediately',
  'oneMinute',
  'fiveMinutes',
  'fifteenMinutes',
];

// Four labels sit side by side in one 38dp-high chip row (prototype 977-982),
// so they are the design's own short forms - "After 15 minutes" does not fit a
// quarter-width chip on a 360dp phone. The row's own heading, "Require unlock
// after", supplies the sentence these are the end of.
export function unlockDelayLabel(option: UnlockDelayOption): string {
  if (option === 'immediately') return 'Immediately';
  if (option === 'oneMinute') return '1 min';
  if (option === 'fiveMinutes') return '5 min';
  return '15 min';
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
