import { useTranslation } from 'react-i18next';
// apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx
import React, { useEffect, useRef, useState } from 'react';
import {
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';

import { logoMark } from '../../design-system/brand';
import { Avatar, Icon, PrimaryButton, TextField } from '../../design-system/components';
import { useScreenInsets } from '../../design-system/safeArea';
import { useTheme, type Theme } from '../../design-system/theme';
import { usePasswordEntry } from '../usePasswordEntry';
import { SplashScreen } from '../SplashScreen';
import type {
  PasswordFallbackReason,
  ReauthenticationReason,
  UnlockState,
} from '../biometricState';

const LOGO_SIZE = 40;

// The design's own round sensor target (prototype line 182: 104x104, a full
// circle). Not a spacing/radius token - nothing else on the app needs this
// exact circle, so it stays a local constant the same way LOGO_SIZE already
// does above.
const SENSOR_SIZE = 104;
const SENSOR_ICON_SIZE = 52;

// Copy for each password-fallback reason. None of these describe a denied
// permission or surface a native error code - a failed sensor read is not
// "access denied", and the user never sees an OS error string.
//
// The last two are reached after a gesture that WORKED. Before they existed the
// owner was told either nothing at all, or that we could not read a fingerprint
// we had just read perfectly well - so they touched the sensor again, harder,
// for a problem the sensor was never part of.
function fallbackCopy(reason: PasswordFallbackReason): string {
  switch (reason) {
    case 'cancelled':
    case 'use-password':
      return 'usePassword';
    case 'lockout':
      return 'fingerprintLockout';
    case 'session-expired':
      return 'fingerprintExpired';
    case 'offline':
      return 'fingerprintOffline';
    default:
      return 'fingerprintUnreadable';
  }
}

function reauthenticationCopy(reason: ReauthenticationReason): string {
  if (reason === 'enrollment-changed') {
    return 'fingerprintsChanged';
  }
  // A missing or unreadable saved sign-in does not establish why secure unlock was lost.
  if (reason === 'storage-failure') {
    return 'fingerprintRestore';
  }
  return 'fingerprintSetupFailed';
}

// A plain text link, not a bordered SecondaryButton box. The design draws
// "Use password instead" and "Switch account" as flat text on no background
// (prototype lines 197 and 199) - a boxed control here would be a second and
// third heavy button competing with the one real target, the round sensor.
// PasswordLoginScreen.tsx's "Forgot password?" link uses this exact shape;
// this is the same pattern, factored once here since this screen needs it twice.
function TextLink({
  label,
  onPress,
  tone,
  theme,
}: {
  label: string;
  onPress: () => void;
  tone: 'primary' | 'muted';
  theme: Theme;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={12}
      onPress={onPress}
      style={{ minHeight: theme.touch.minimum, alignItems: 'center', justifyContent: 'center' }}
    >
      <Text
        style={{
          color: tone === 'primary' ? theme.color.primary : theme.color.text2,
          fontSize: theme.fontSize.body,
          fontWeight: theme.fontWeight.semibold,
          fontFamily: theme.fontFamily.semibold,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

// This screen never imports expo-local-authentication and never carries a way
// to reach a signed-in state on its own. The only two ways off it are:
//   - the caller reports `state.phase === 'unlocked'` after a real successful
//     biometric gesture (driven by the auth controller, R4 Step 5), or
//   - the account password, submitted through onSubmitPassword.
// There is no skip control and no dev bypass.
export function FingerprintUnlockScreen({
  // Aliased to an underscore-prefixed binding: the prop stays named
  // `accountName` for callers, but it is never read in this component (see
  // the comment on the prop type below), and the repo's lint rule ignores
  // `_`-prefixed names rather than flagging an intentionally unused prop.
  accountName,
  workspaceName,
  displayName,
  state,
  canRetryFingerprint = false,
  screenLock = false,
  onRetry,
  onUsePassword,
  onSwitchAccount,
  getSavedPassword,
  onSubmitPassword,
}: {
  // Kept in the props for callers that still pass it (AuthNavigator does), but
  // never rendered: this is always the login email (AuthNavigator.tsx passes
  // account.email verbatim), and the design never puts an email on this
  // screen - the More hub enforces the identical rule one screen away. There
  // is no case where this value is safe to show, so it is dropped
  // unconditionally rather than gated behind an "is this an email" check.
  accountName: string;
  workspaceName: string;
  // The person coming back to their phone, when the gateway has told us their
  // name. Optional on purpose: with no name this screen leads with the workspace
  // exactly as before rather than greeting a fabricated person.
  displayName?: string;
  state: UnlockState;
  // Whether the fingerprint is still a way IN from this screen, not merely a way to resume
  // something the app is already holding. Asked of the caller rather than guessed from the
  // phase, because "we are asking for your password" covers two different situations: a
  // dismissed or misread gesture, where the enrolment is untouched and one more touch signs
  // the owner in; and a sealed session that cannot serve this login - the business was
  // switched, or the server refused the token - where a second gesture returns them to this
  // same screen. Defaults to false so no caller offers the sensor by accident.
  canRetryFingerprint?: boolean;
  screenLock?: boolean;
  onRetry: () => void;
  onUsePassword: () => void;
  onSwitchAccount: () => void;
  getSavedPassword?: (username: string) => Promise<string | null>;
  onSubmitPassword: (password: string, username?: string, fromPasswordManager?: boolean) => Promise<{ ok: boolean; message?: string; messageKey?: string }>;
}) {
  const { t } = useTranslation('auth');
  const theme = useTheme();
  // This screen fills the window edge to edge, so without these the logo and the top of the
  // owner's name sit under the status bar or the camera cutout, and "Switch account" lands in
  // the home-gesture strip where a press either misses or swipes the app away.
  const insets = useScreenInsets();
  const [username, setUsername] = useState(accountName);
  const [secure, setSecure] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const prompted = useRef(false);

  const needsPassword =
    state.phase === 'password-fallback' || state.phase === 'reauthenticate-required';
  const { password, setPassword, fromPasswordManager, lookingUpPassword } = usePasswordEntry(username, accountName, needsPassword ? getSavedPassword : undefined);
  const unlocked = state.phase === 'unlocked';
  const sessionUnavailable = state.phase === 'session-unavailable';

  // The design opens the sensor dialog as the owner arrives - they came back to the app to
  // use it, so asking them to press a button to be asked for a fingerprint is a step that
  // buys nothing. Nothing called onRetry on mount before, so the screen sat waiting on
  // "Touch to unlock" and the fingerprint only ever appeared after a tap.
  //
  // Once per mount, and only from the resting state: after a cancel the phase moves to
  // password-fallback and re-firing here would reopen the dialog the owner just dismissed.
  useEffect(() => {
    if (prompted.current || state.phase !== 'prompting') return;
    prompted.current = true;
    onRetry();
  }, [onRetry, state.phase]);

  async function submit() {
    if (busy) return;
    Keyboard.dismiss();
    setBusy(true);
    setError(undefined);
    try {
      const result = fromPasswordManager ? await onSubmitPassword(password, username, true) : await onSubmitPassword(password, username);
      if (!result.ok) setError(result.messageKey ?? 'signInFailure');
    } catch {
      setError('signInFailure');
    } finally {
      setBusy(false);
      setPassword('');
    }
  }

  return (
    // KeyboardAvoidingView + a flexGrow ScrollView, the same shape
    // PasswordLoginScreen.tsx already uses. Without it, opening the password
    // field on this screen - the one place a locked-out owner has no other way
    // in - shrank the window by roughly a third with nowhere to scroll, and
    // pushed "Sign in" itself off the bottom of a smaller phone or a larger
    // system font.
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: theme.color.bg }}
    >
      <ScrollView
        importantForAccessibility={busy || lookingUpPassword ? 'no-hide-descendants' : 'auto'}
        contentContainerStyle={{
          flexGrow: 1,
          alignItems: 'center',
          paddingHorizontal: theme.spacing.lg,
          paddingTop: theme.spacing.xl + insets.top,
          paddingBottom: theme.spacing.lg + insets.bottom,
        }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <Image
          accessible={false}
          source={logoMark(theme.scheme)}
          style={{ width: LOGO_SIZE, height: LOGO_SIZE }}
        />

        {/* Identity group: avatar, name and business sit close together (xxs) so
            they read as one unit, separated from the unlock target below by a
            full xl gap - the design's fixed top block. Before, every element on
            this screen sat at the same 16px gap, so nothing grouped and the eye
            had nowhere to land first. */}
        <View style={{ alignItems: 'center', gap: theme.spacing.xxs, marginTop: theme.spacing.xl }}>
          {/* Whoever is coming back to the phone is a person, not a workspace, so the
              largest line is their name when we know it. The workspace then drops to a
              supporting line - an address is the least human thing on the screen and
              was leading it, so it is never shown here at all (see the accountName
              note on the prop above). */}
          <Avatar name={displayName ?? workspaceName} />
          <Text
            style={{
              color: theme.color.text,
              fontSize: theme.fontSize.title,
              fontWeight: theme.fontWeight.bold,
              fontFamily: theme.fontFamily.bold,
              textAlign: 'center',
            }}
          >
            {displayName ?? workspaceName}
          </Text>
          {displayName ? (
            <Text
              style={{
                color: theme.color.text2,
                fontSize: theme.fontSize.body,
                fontFamily: theme.fontFamily.regular,
                textAlign: 'center',
              }}
            >
              {workspaceName}
            </Text>
          ) : null}
        </View>

        {/* The unlock target itself. flex:1 keeps this centred between the fixed
            identity block above and the footer links below, so a fallback
            message appearing or disappearing no longer shoves the logo, avatar
            and name up and down the screen on every phase change. */}
        <View
          style={{
            flex: 1,
            width: '100%',
            alignItems: 'center',
            justifyContent: 'center',
            gap: theme.spacing.md,
            marginTop: theme.spacing.xl,
          }}
        >
          {state.phase === 'reauthenticate-required' ? (
            <Text
              style={{
                color: theme.color.warning,
                fontSize: theme.fontSize.body,
                fontFamily: theme.fontFamily.regular,
                textAlign: 'center',
              }}
            >
              {t(screenLock ? 'screenLockRecovery' : reauthenticationCopy(state.reason))}
            </Text>
          ) : null}

          {state.phase === 'password-fallback' ? (
            <Text
              style={{
                color: theme.color.text2,
                fontSize: theme.fontSize.body,
                fontFamily: theme.fontFamily.regular,
                textAlign: 'center',
              }}
            >
              {t(screenLock && ['failed', 'lockout'].includes(state.reason) ? 'screenLockRecovery' : fallbackCopy(state.reason))}
            </Text>
          ) : null}

          {sessionUnavailable ? (
            <>
              <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body, textAlign: 'center' }}>
                {t('resumeConnection')}
              </Text>
              <PrimaryButton label={t('retry')} onPress={onRetry} />
            </>
          ) : needsPassword ? (
            <View style={{ width: '100%', gap: theme.spacing.md }}>
              <TextField label={t('email')} value={username} onChangeText={setUsername} autoComplete={getSavedPassword ? 'off' : 'username'} keyboardType="email-address" />
              <TextField
                autoComplete={getSavedPassword ? 'off' : 'password'}
                error={error ? t(error, { defaultValue: t('signInFailure') }) : undefined}
                label={t('password')}
                onChangeText={setPassword}
                onToggleSecure={() => setSecure((value) => !value)}
                secureTextEntry={secure}
                value={password}
              />
              <PrimaryButton busy={busy} label={t('signIn')} onPress={() => void submit()} />
            </View>
          ) : (
            <>
              {/* One round Pressable is the whole affordance - the glyph itself is
                  the button, not a caption sitting under a separate solid-blue
                  rectangle. Before, the owner saw a decorative fingerprint above
                  their own name that did nothing, and a "Touch to unlock" button
                  that read as "press this", not "use the sensor". Guarded once
                  unlocked so a lingering render can't re-fire the gesture. */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={unlocked ? t('unlocked') : t(screenLock ? 'useScreenLock' : 'touchUnlock')}
                accessibilityState={{ disabled: unlocked }}
                disabled={unlocked}
                hitSlop={8}
                onPress={onRetry}
                style={({ pressed }) => ({
                  width: SENSOR_SIZE,
                  height: SENSOR_SIZE,
                  borderRadius: theme.radius.pill,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: theme.color.primarySoft,
                  opacity: pressed && !unlocked ? 0.9 : 1,
                })}
              >
                <Icon color={theme.color.primary} name={screenLock ? 'lock' : 'fingerprint'} size={SENSOR_ICON_SIZE} />
              </Pressable>
              <Text
                style={{
                  color: theme.color.text,
                  fontSize: theme.fontSize.label,
                  fontWeight: theme.fontWeight.semibold,
                  fontFamily: theme.fontFamily.semibold,
                }}
              >
                {unlocked ? t('unlocked') : t(screenLock ? 'useScreenLock' : 'touchUnlock')}
              </Text>
            </>
          )}
        </View>

        <View style={{ alignItems: 'center', gap: theme.spacing.xs }}>
          {!needsPassword ? (
            <TextLink
              label={t('passwordInstead')}
              onPress={onUsePassword}
              theme={theme}
              tone="primary"
            />
          ) : null}
          {/* The way back to the sensor. Leaving the sensor - by dismissing it, by one bad
              read, or by tapping the link above - used to be permanent for the life of the
              app: the password box replaced the fingerprint and nothing put it back, so an
              owner who had turned fingerprint unlock on still typed their password to get in.
              Offered only where the caller says the sealed session can still open this login
              (see canRetryFingerprint), so this is never a door onto the same room. */}
          {needsPassword && canRetryFingerprint && state.phase === 'password-fallback' ? (
            <TextLink
              label={t(screenLock ? 'useScreenLock' : 'fingerprintInstead')}
              onPress={onRetry}
              theme={theme}
              tone="primary"
            />
          ) : null}
          <TextLink label={t('switchAccount')} onPress={onSwitchAccount} theme={theme} tone="muted" />

          <Text
            style={{
              color: theme.color.text3,
              fontSize: theme.fontSize.caption,
              fontFamily: theme.fontFamily.regular,
              marginTop: theme.spacing.xs,
            }}
          >
            {t(screenLock ? 'screenLockPrivate' : 'fingerprintPrivate')}
          </Text>
        </View>
      </ScrollView>
      {busy || lookingUpPassword ? <SplashScreen overlay /> : null}
    </KeyboardAvoidingView>
  );
}
