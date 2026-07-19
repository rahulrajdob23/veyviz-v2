import React, { createRef, useMemo } from 'react';
import {
  KeyboardAvoidingView,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TextInputKeyPressEventData,
  View,
} from 'react-native';

import { MaterialIcon, VeyvizText } from '../components';
import { colors, fontFamilies } from '../theme';

const fonts = { inter: fontFamilies.sans, mono: fontFamilies.mono };

/**
 * @deprecated Design reference only. Native authentication uses system-browser OIDC/PKCE;
 * MFA and recovery are owned by the browser-hosted identity provider. This screen is not a
 * functional application route.
 */
export interface MfaScreenProps {
  readonly code: string;
  readonly onCodeChange: (code: string) => void;
  readonly onSubmit: () => void;
  readonly onResend?: () => void;
  readonly onNavigateHome?: () => void;
  readonly onOpenProfile?: () => void;
  readonly expiresIn: string;
  readonly submitting?: boolean;
  readonly resendDisabled?: boolean;
  readonly scopeLabel?: string;
}

export function MfaScreen({
  code,
  onCodeChange,
  onSubmit,
  onResend,
  onNavigateHome,
  onOpenProfile,
  expiresIn,
  submitting = false,
  resendDisabled = false,
  scopeLabel = 'HQ > Sector A',
}: MfaScreenProps) {
  const refs = useMemo(() => Array.from({ length: 6 }, () => createRef<TextInput>()), []);
  const digits = Array.from({ length: 6 }, (_, index) => code[index] ?? '');
  const canSubmit = code.length === 6 && !submitting;

  const updateDigit = (index: number, value: string) => {
    const nextDigit = value.replace(/\D/g, '').slice(-1);
    const next = digits
      .map((digit, digitIndex) => (digitIndex === index ? nextDigit : digit))
      .join('');
    onCodeChange(next);
    if (nextDigit && index < 5) refs[index + 1].current?.focus();
  };

  const handleKeyPress = (
    index: number,
    event: NativeSyntheticEvent<TextInputKeyPressEventData>,
  ) => {
    if (event.nativeEvent.key === 'Backspace' && !digits[index] && index > 0) {
      refs[index - 1].current?.focus();
    }
  };

  return (
    <View style={styles.safeArea}>
      <View style={styles.header}>
        {onNavigateHome ? (
          <Pressable
            accessibilityLabel="Open headquarters"
            accessibilityRole="button"
            onPress={onNavigateHome}
            style={styles.headerIdentity}
          >
            <MaterialIcon name="grid-view" size={24} tone="primary" />
            <Text style={styles.headerTitle} numberOfLines={1}>
              {scopeLabel}
            </Text>
          </Pressable>
        ) : (
          <View style={styles.headerIdentity}>
            <MaterialIcon name="grid-view" size={24} tone="primary" />
            <Text style={styles.headerTitle} numberOfLines={1}>
              {scopeLabel}
            </Text>
          </View>
        )}
        {onOpenProfile ? (
          <Pressable
            accessibilityLabel="Open operator profile"
            accessibilityRole="button"
            onPress={onOpenProfile}
            style={styles.avatar}
          >
            <MaterialIcon name="person" size={22} tone="primary" />
          </Pressable>
        ) : null}
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.body}
      >
        <ScrollView
          contentContainerStyle={styles.bodyContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator
        >
          <View style={styles.card}>
            <View style={styles.shieldTile}>
              <MaterialIcon name="verified-user" size={31} tone="primary" />
            </View>
            <VeyvizText variant="headlineLg" color="textPrimary" style={styles.title}>
              Verification Required
            </VeyvizText>
            <Text style={styles.description}>
              Enter the 6-digit verification code sent to your registered email address.
            </Text>

            <View accessibilityLabel="Six digit verification code" style={styles.codeRow}>
              {digits.map((digit, index) => (
                <TextInput
                  key={index}
                  ref={refs[index]}
                  accessibilityLabel={`Verification digit ${index + 1}`}
                  autoFocus={index === 0}
                  keyboardType="number-pad"
                  maxLength={1}
                  onChangeText={(value) => updateDigit(index, value)}
                  onKeyPress={(event) => handleKeyPress(index, event)}
                  selectTextOnFocus
                  style={[
                    styles.codeInput,
                    index === Math.min(code.length, 5) && styles.codeInputFocused,
                  ]}
                  value={digit}
                />
              ))}
            </View>

            <Pressable
              accessibilityLabel="Submit verification code"
              accessibilityRole="button"
              accessibilityState={{ disabled: !canSubmit }}
              disabled={!canSubmit}
              onPress={onSubmit}
              style={({ pressed }) => [
                styles.submitButton,
                !canSubmit && styles.submitDisabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.submitText, !canSubmit && styles.submitTextDisabled]}>
                Submit Code
              </Text>
            </Pressable>

            <View style={styles.meta}>
              {onResend ? (
                <Pressable
                  accessibilityLabel="Resend verification code"
                  accessibilityRole="button"
                  accessibilityState={{ disabled: resendDisabled }}
                  disabled={resendDisabled}
                  onPress={onResend}
                  style={styles.resendAction}
                >
                  <Text style={styles.resend}>Resend Code</Text>
                </Pressable>
              ) : null}
              <View style={styles.expiryRow}>
                <MaterialIcon name="timer" size={16} tone="textSecondary" />
                <Text style={styles.expiry}>
                  Expires in <Text style={styles.expiryValue}>{expiresIn}</Text>
                </Text>
              </View>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.surfaceContainerLowest },
  header: {
    minHeight: 56,
    paddingHorizontal: 16,
    backgroundColor: colors.surfaceContainerLow,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderMuted,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerIdentity: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  headerTitle: {
    color: colors.primary,
    fontFamily: fonts.inter,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: '700',
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: colors.surfaceContainerHighest,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1 },
  bodyContent: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 15,
    paddingVertical: 24,
  },
  card: {
    width: '100%',
    maxWidth: 448,
    alignSelf: 'center',
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLow,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 22,
  },
  shieldTile: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 23,
  },
  title: {
    color: colors.textPrimary,
    fontFamily: fonts.inter,
    fontSize: 24,
    lineHeight: 32,
    fontWeight: '700',
    textAlign: 'center',
  },
  description: {
    color: colors.onSurfaceVariant,
    fontFamily: fonts.inter,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 14,
    textAlign: 'center',
  },
  codeRow: { width: '100%', flexDirection: 'row', justifyContent: 'center', gap: 8, marginTop: 24 },
  codeInput: {
    flex: 1,
    minWidth: 0,
    maxWidth: 48,
    minHeight: 56,
    padding: 0,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    borderRadius: 4,
    color: colors.primary,
    fontFamily: fonts.mono,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: '600',
    textAlign: 'center',
  },
  codeInputFocused: { borderWidth: 2, borderColor: colors.primaryContainer },
  submitButton: {
    width: '92%',
    minHeight: 48,
    marginTop: 15,
    borderRadius: 4,
    backgroundColor: colors.primaryContainer,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitDisabled: { backgroundColor: colors.surfaceContainerHighest, opacity: 0.9 },
  submitText: {
    color: colors.onPrimaryContainer,
    fontFamily: fonts.inter,
    fontSize: 16,
    lineHeight: 24,
  },
  submitTextDisabled: { color: colors.inverseOnSurface },
  pressed: { opacity: 0.82 },
  meta: { alignItems: 'center', gap: 5, marginTop: 14 },
  resendAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  resend: {
    color: colors.primary,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  expiryRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  expiry: {
    color: colors.onSurfaceVariant,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  expiryValue: { color: colors.primary, fontWeight: '700' },
});

export default MfaScreen;
