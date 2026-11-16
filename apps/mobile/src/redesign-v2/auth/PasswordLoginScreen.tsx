import { useTranslation } from 'react-i18next';
// apps/mobile/src/redesign-v2/auth/PasswordLoginScreen.tsx
import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text } from 'react-native';

import { Avatar, PrimaryButton, SecondaryButton, TextField } from '../design-system/components';
import { useTheme } from '../design-system/theme';


export function PasswordLoginScreen({
  tenantLabel,
  email,
  getSavedPassword,
  onSubmit,
  onBack,
  onSwitchAccount,
  onForgotPassword,
}: {
  tenantLabel: string;
  email: string;
  getSavedPassword?: (username: string) => Promise<string | null>;
  onSubmit: (password: string, username?: string, fromPasswordManager?: boolean) => Promise<{ ok: boolean; message?: string; messageKey?: string }>;
  onBack?: () => void;
  onSwitchAccount: () => void;
  // Optional: the reference design shows a "Forgot password?" link on this
  // screen. There is no reset flow to wire it to yet, so the link is only drawn
  // when a caller supplies one - it never silently claims a working reset.
  onForgotPassword?: () => void;
}) {
  const { t } = useTranslation('auth');
  const theme = useTheme();
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState(email);
  const [secure, setSecure] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  async function submit(fromPasswordManager = false) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const saved = fromPasswordManager ? await getSavedPassword?.(username) : null;
    if (fromPasswordManager && !saved) {
      setBusy(false);
      setError('savedPasswordUnavailable');
      return;
    }
    const result = saved ? await onSubmit(saved, username, true) : await onSubmit(password, username);
    setBusy(false);
    // The password is cleared from state whatever the outcome; it is never
    // retained in app state after the sign-in request.
    setPassword('');
    // The controller maps status codes to semantic keys; unknown server prose stays private.
    if (!result.ok) setError(result.messageKey ?? 'signInFailure');
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: theme.color.bg }}
    >
      <ScrollView
        contentContainerStyle={{ padding: theme.spacing.md, gap: theme.spacing.md, width: '100%', maxWidth: 480, alignSelf: 'center' }}
        keyboardShouldPersistTaps="handled"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('back')}
          hitSlop={12}
          onPress={onBack ?? onSwitchAccount}
          style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}
        >
          <Text
            style={{
              color: theme.color.text2,
              fontSize: theme.fontSize.body,
              fontFamily: theme.fontFamily.regular,
            }}
          >
            {t('back')}
          </Text>
        </Pressable>

        <Avatar name={tenantLabel} />

        <Text
          style={{
            color: theme.color.text,
            // The business name was picked one tap ago on the account list; it
            // is context here, not the headline. section + semibold keeps it
            // readable without out-shouting the instruction below it.
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.semibold,
            fontFamily: theme.fontFamily.semibold,
            textAlign: 'center',
          }}
        >
          {tenantLabel}
        </Text>
        <Text
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.body,
            fontFamily: theme.fontFamily.regular,
            textAlign: 'center',
            writingDirection: 'ltr',
          }}
        >
          {email}
        </Text>

        <Text
          style={{
            color: theme.color.text,
            // This is the actual instruction on this screen - it should read as
            // the headline, not as a caption under the business name.
            fontSize: theme.fontSize.title,
            fontWeight: theme.fontWeight.bold,
            fontFamily: theme.fontFamily.bold,
          }}
        >
          {t('passwordHeading')}
        </Text>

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

        {/* Rendered only when a caller actually supplies a reset flow. It used to
            render unconditionally with onPress undefined, so the one control an
            already-locked-out owner would reach for did nothing at all while a
            screen reader still announced it as a working button. Nothing to point
            it at today: the Keycloak sign-in theme this product ships deliberately
            carries no reset link (keycloak/themes/veyviz/login/login.ftl, guarded
            by tools/deploy/keycloak-theme-packaging.test.mjs), so there is no
            honest destination to open. */}
        {onForgotPassword ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('forgotPassword')}
            hitSlop={12}
            onPress={onForgotPassword}
            style={{ minHeight: theme.touch.minimum, justifyContent: 'center' }}
          >
            <Text
              style={{
                color: theme.color.primary,
                fontSize: theme.fontSize.body,
                fontFamily: theme.fontFamily.regular,
              }}
            >
              {t('forgotPassword')}
            </Text>
          </Pressable>
        ) : null}

        <PrimaryButton
          busy={busy}
          disabled={password.length === 0}
          disabledHint={password.length === 0 ? t('enterPassword') : undefined}
          label={t('signIn')}
          onPress={() => void submit()}
        />
        {getSavedPassword && username.trim().toLowerCase() === email.toLowerCase() ? (
          <SecondaryButton disabled={busy} label={t('useSavedPassword')} onPress={() => void submit(true)} />
        ) : null}
        <SecondaryButton label={t('switchAccount')} onPress={onSwitchAccount} />

        <Text
          style={{
            color: theme.color.text3,
            fontSize: theme.fontSize.caption,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          {t(getSavedPassword ? 'securePasswordManager' : 'securePassword')}
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
