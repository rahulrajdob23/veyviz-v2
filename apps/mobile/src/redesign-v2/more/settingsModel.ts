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

// The stored value arrives from secure storage as `string | null`, so it has to be
// proved to be one of the four before it can be applied. `UNLOCK_DELAY_OPTIONS.includes(
// value as UnlockDelayOption)` was doing the runtime check but the cast made the
// compiler stop checking with it: the same line compiled for a value of any type at
// all, and the `setState(value as UnlockDelayOption)` beside it was an unchecked
// promise. A predicate makes the narrowing real, the way isThemeScheme above already
// does for the theme written to the same store.
export function isUnlockDelayOption(value: unknown): value is UnlockDelayOption {
  return UNLOCK_DELAY_OPTIONS.some((option) => option === value);
}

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

// One minute, not 'Immediately'. Immediately means a glance at another app - checking a
// message, reading a number off an email - costs a fingerprint on the way back, which is
// the friction the owner objected to. A minute is long enough to cover that and short
// enough that a phone left on a counter still locks. It lives here rather than in the
// Settings screen because the chip drawn as selected and the delay actually applied have
// to be the same value, and two copies of it drift.
export const DEFAULT_UNLOCK_DELAY: UnlockDelayOption = 'oneMinute';

// A read that FAILED is not a choice never made. getItemAsync RESOLVES to null when
// nothing was ever stored - that is the owner not having chosen, and DEFAULT_UNLOCK_DELAY
// is right for it. A REJECTION means the store could not answer, so nothing can prove the
// owner asked for a longer grace; applying a minute there would hand a phone deliberately
// set to lock immediately sixty seconds of open access. Fail closed instead, which is the
// same rule shouldRequireUnlock already applies to an unknown background time.
export const UNREADABLE_UNLOCK_DELAY: UnlockDelayOption = 'immediately';

export type UnlockDelayRead = { option: UnlockDelayOption; unreadable: boolean };

export async function readUnlockDelay(storage: {
  getItemAsync(key: string): Promise<string | null>;
}): Promise<UnlockDelayRead> {
  try {
    const value = await storage.getItemAsync(UNLOCK_DELAY_KEY);
    return {
      option: isUnlockDelayOption(value) ? value : DEFAULT_UNLOCK_DELAY,
      unreadable: false,
    };
  } catch {
    return { option: UNREADABLE_UNLOCK_DELAY, unreadable: true };
  }
}

// Returns whether the choice actually reached the store. The caller has already moved the
// chip by the time this settles, so a false answer has to put the chip back - a security
// setting that says "saved" when it was not is worse than one that refuses.
export async function writeUnlockDelay(
  storage: { setItemAsync(key: string, value: string): Promise<void> },
  option: UnlockDelayOption,
): Promise<boolean> {
  try {
    await storage.setItemAsync(UNLOCK_DELAY_KEY, option);
    return true;
  } catch {
    return false;
  }
}

// Shown under the chips when the stored choice could not be read at all. It has to name
// what is in force now, because the chip above it is showing 'Immediately' - a value the
// owner may never have picked - and without this line that chip is a lie.
export const UNLOCK_DELAY_UNREADABLE_NOTE =
  'Your saved choice could not be read, so Veyviz is asking for your fingerprint straight away until it can.';

export const UNLOCK_DELAY_SAVE_FAILED_TITLE = 'Could not save when to require unlock';

export const UNLOCK_DELAY_SAVE_FAILED_BODY =
  'Your choice was not saved, so the previous setting is still in force. Please try again.';

// The server's notification preferences (MobileV1NotificationPreferencesSchema)
// carry six fields. Two of them are not a choice the owner can make here:
// `defaultCameraQuality` is pinned to the single literal 'sd', and
// `autoStartLive` is a Live-tab behaviour that no screen on the phone reads yet
// - a switch for it would promise something nothing does. The four left are the
// categories the owner is actually asking to be told about.
export const NOTIFICATION_PREF_ROWS = [
  {
    key: 'criticalAlerts',
    icon: 'attention',
    label: 'Critical alerts',
    detail: 'The ones worth interrupting you for',
  },
  {
    key: 'systemUpdates',
    icon: 'offline',
    label: 'Camera and system problems',
    detail: 'A camera going offline, and coming back',
  },
  {
    key: 'lnprHits',
    icon: 'plates',
    label: 'Watchlist plate matches',
    detail: 'A plate on your watchlist is seen',
  },
  {
    key: 'backgroundPush',
    icon: 'alerts',
    label: 'Tell me while the app is closed',
    detail: 'Otherwise you only see these when you open the app',
  },
] as const;

export type NotificationPrefKey = (typeof NOTIFICATION_PREF_ROWS)[number]['key'];

// Nothing on this phone has been registered to receive notifications yet, so a
// switch left on here does not mean anything will arrive. Saying so is the
// difference between a saved preference and a promise the app cannot keep.
export const NOTIFICATION_DELIVERY_NOTE =
  'Saved to your account now. Sending notifications to this phone is not switched on yet, so nothing will arrive until it is.';

// Only a real boolean from the server becomes a switch position. A key the
// server did not send stays absent, so the row can be left out rather than
// drawn on or off in a position the owner never chose.
export function readNotificationPreferences(
  value: unknown,
): Partial<Record<NotificationPrefKey, boolean>> {
  // Only a real object is indexed. The cast this replaced named a string, a number
  // and an array all `Record<string, unknown>`, which is a claim about the wire the
  // wire never made - harmless here only because the boolean check below catches it.
  const source: Record<string, unknown> =
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const prefs: Partial<Record<NotificationPrefKey, boolean>> = {};
  for (const row of NOTIFICATION_PREF_ROWS) {
    const current = source[row.key];
    if (typeof current === 'boolean') prefs[row.key] = current;
  }
  return prefs;
}

// Turning fingerprint unlock OFF removes a security control, so it always
// requires a reauthentication confirmation first. Turning it ON needs no
// extra confirmation - enrollment already proved the fingerprint works.
export function biometricToggleRequiresConfirmation(nextEnabled: boolean): boolean {
  return nextEnabled === false;
}
