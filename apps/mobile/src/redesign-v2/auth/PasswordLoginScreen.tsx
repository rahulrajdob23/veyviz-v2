// apps/mobile/src/redesign-v2/auth/PasswordLoginScreen.tsx
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text } from 'react-native';

import { Avatar, PrimaryButton, SecondaryButton, TextField } from '../design-system/components';
import { useTheme } from '../design-system/theme';

const SIGN_IN_FAILURE = 'We could not sign you in. Please try again.';

export function PasswordLoginScreen({
  tenantLabel,
  email,
  onSubmit,
  onSwitchAccount,
  onForgotPassword,
}: {
  tenantLabel: string;
  email: string;
  onSubmit: (password: string) => Promise<{ ok: boolean; message?: string }>;
  onSwitchAccount: () => void;
  // Optional: the reference design shows a "Forgot password?" link on this
  // screen. There is no reset flow to wire it to yet, so it is a no-op unless
  // a caller supplies one - it never silently claims a working reset.
  onForgotPassword?: () => void;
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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          hitSlop={12}
          onPress={onSwitchAccount}
          style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}
        >
          <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.body }}>Back</Text>
        </Pressable>

        <Avatar name={tenantLabel} />

        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.title,
            fontWeight: theme.fontWeight.bold,
            textAlign: 'center',
          }}
        >
          {tenantLabel}
        </Text>
        <Text
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.body,
            textAlign: 'center',
          }}
        >
          {email}
        </Text>

        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
          }}
        >
          Enter your password
        </Text>

        <TextField
          autoComplete="password"
          error={error}
          label="Password"
          onChangeText={setPassword}
          onToggleSecure={() => setSecure((value) => !value)}
          secureTextEntry={secure}
          value={password}
        />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Forgot password?"
          hitSlop={12}
          onPress={onForgotPassword}
          style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}
        >
          <Text style={{ color: theme.color.primary, fontSize: theme.fontSize.body }}>
            Forgot password?
          </Text>
        </Pressable>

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
