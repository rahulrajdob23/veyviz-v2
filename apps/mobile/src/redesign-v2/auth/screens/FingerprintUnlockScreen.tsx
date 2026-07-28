// apps/mobile/src/redesign-v2/auth/screens/FingerprintUnlockScreen.tsx
import React, { useEffect, useRef, useState } from 'react';
import { Image, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { logoMark } from '../../design-system/brand';
import { Avatar, PrimaryButton, SecondaryButton, TextField } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import type { UnlockOutcome, UnlockState } from '../biometricState';

const LOGO_SIZE = 40;

// Copy for each password-fallback reason. None of these describe a denied
// permission or surface a native error code - a failed sensor read is not
// "access denied", and the user never sees an OS error string.
function fallbackCopy(reason: UnlockOutcome): string {
  switch (reason) {
    case 'cancelled':
      return 'Use your password to continue.';
    case 'lockout':
      return 'Too many fingerprint attempts. Use your password to continue.';
    default:
      return 'We could not read your fingerprint. Use your password to continue.';
  }
}

const REAUTH_COPY = 'Your device fingerprints changed. Sign in with your password to continue.';

// This screen never imports expo-local-authentication and never carries a way
// to reach a signed-in state on its own. The only two ways off it are:
//   - the caller reports `state.phase === 'unlocked'` after a real successful
//     biometric gesture (driven by the auth controller, R4 Step 5), or
//   - the account password, submitted through onSubmitPassword.
// There is no skip control and no dev bypass.
export function FingerprintUnlockScreen({
  accountName,
  workspaceName,
  state,
  onRetry,
  onUsePassword,
  onSwitchAccount,
  onSubmitPassword,
}: {
  accountName: string;
  workspaceName: string;
  state: UnlockState;
  onRetry: () => void;
  onUsePassword: () => void;
  onSwitchAccount: () => void;
  onSubmitPassword: (password: string) => Promise<{ ok: boolean; message?: string }>;
}) {
  const theme = useTheme();
  const [password, setPassword] = useState('');
  const [secure, setSecure] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const prompted = useRef(false);

  const needsPassword =
    state.phase === 'password-fallback' || state.phase === 'reauthenticate-required';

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
    setBusy(true);
    setError(undefined);
    const result = await onSubmitPassword(password);
    setBusy(false);
    setPassword('');
    if (!result.ok) setError(result.message ?? 'We could not sign you in. Please try again.');
  }

  return (
    <View
      style={{
        flex: 1,
        justifyContent: 'center',
        gap: theme.spacing.md,
        padding: theme.spacing.md,
        backgroundColor: theme.color.bg,
      }}
    >
      <Image
        accessible={false}
        source={logoMark(theme.scheme)}
        style={{ width: LOGO_SIZE, height: LOGO_SIZE, alignSelf: 'center' }}
      />
      <MaterialIcons
        name={'fingerprint' as never}
        size={56}
        color={theme.color.primary}
        style={{ alignSelf: 'center' }}
      />
      <Avatar name={workspaceName} />
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.title,
          fontWeight: theme.fontWeight.bold,
          textAlign: 'center',
        }}
      >
        {workspaceName}
      </Text>
      <Text
        style={{ color: theme.color.text2, fontSize: theme.fontSize.body, textAlign: 'center' }}
      >
        {accountName}
      </Text>

      {state.phase === 'reauthenticate-required' ? (
        <Text style={{ color: theme.color.warning, fontSize: theme.fontSize.body }}>
          {REAUTH_COPY}
        </Text>
      ) : null}

      {state.phase === 'password-fallback' ? (
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>
          {fallbackCopy(state.reason)}
        </Text>
      ) : null}

      {needsPassword ? (
        <>
          <TextField
            autoComplete="password"
            error={error}
            label="Password"
            onChangeText={setPassword}
            onToggleSecure={() => setSecure((value) => !value)}
            secureTextEntry={secure}
            value={password}
          />
          <PrimaryButton busy={busy} label="Sign in" onPress={submit} />
        </>
      ) : (
        <>
          <PrimaryButton
            label={state.phase === 'unlocked' ? 'Unlocked' : 'Touch to unlock'}
            onPress={onRetry}
          />
          <SecondaryButton label="Use password instead" onPress={onUsePassword} />
        </>
      )}

      <SecondaryButton label="Switch account" onPress={onSwitchAccount} />

      <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}>
        Your fingerprint stays on this device
      </Text>
    </View>
  );
}
