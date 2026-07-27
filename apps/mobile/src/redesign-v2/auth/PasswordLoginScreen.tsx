// apps/mobile/src/redesign-v2/auth/PasswordLoginScreen.tsx
import React, { useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';

import { horizontalLogo, horizontalLogoHeight } from '../design-system/brand';
import { PrimaryButton, SecondaryButton, TextField } from '../design-system/components';
import { useTheme } from '../design-system/theme';

const SIGN_IN_FAILURE = 'We could not sign you in. Please try again.';
const LOGO_WIDTH = 120;

export function PasswordLoginScreen({
  tenantLabel,
  email,
  onSubmit,
  onSwitchAccount,
}: {
  tenantLabel: string;
  email: string;
  onSubmit: (password: string) => Promise<{ ok: boolean; message?: string }>;
  onSwitchAccount: () => void;
}) {
  const theme = useTheme();
  const [password, setPassword] = useState('');
  const [secure, setSecure] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  async function submit() {
    setBusy(true);
    setError(undefined);
    const result = await onSubmit(password);
    setBusy(false);
    // The password is cleared from state whatever the outcome; it is never
    // retained, logged, placed in a URL, or sent anywhere but the login call above.
    setPassword('');
    // The controller's message decides the wording (401 "wrong credentials" vs
    // 403 "not allowed" read differently) - it is rendered verbatim, never
    // collapsed onto one canned string that would hide which one happened.
    if (!result.ok) setError(result.message ?? SIGN_IN_FAILURE);
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: theme.color.bg }}
    >
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md }}
        keyboardShouldPersistTaps="handled"
      >
        <Image
          accessibilityLabel="Veyviz logo"
          resizeMode="contain"
          source={horizontalLogo(theme.scheme)}
          style={{
            alignSelf: 'center',
            width: LOGO_WIDTH,
            height: horizontalLogoHeight(LOGO_WIDTH),
          }}
        />

        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.title,
            fontWeight: theme.fontWeight.bold,
          }}
        >
          {tenantLabel}
        </Text>
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>{email}</Text>

        <TextField
          autoComplete="password"
          error={error}
          label="Password"
          onChangeText={setPassword}
          onToggleSecure={() => setSecure((value) => !value)}
          secureTextEntry={secure}
          value={password}
        />

        <PrimaryButton
          busy={busy}
          disabled={password.length === 0}
          disabledHint={password.length === 0 ? 'Enter your password to sign in.' : undefined}
          label="Sign in"
          onPress={submit}
        />
        <SecondaryButton label="Switch account" onPress={onSwitchAccount} />

        <Text style={{ color: theme.color.text3, fontSize: theme.fontSize.caption }}>
          Your password is sent securely and is never stored on this device.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
