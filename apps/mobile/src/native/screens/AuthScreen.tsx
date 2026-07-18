import React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { MaterialIcon, VeyvizText } from '../components';
import { colors, fontFamilies } from '../theme';

const fonts = { inter: fontFamilies.sans, mono: fontFamilies.mono };

export interface AuthScreenProps {
  readonly operatorId: string;
  readonly authorizationKey: string;
  readonly onOperatorIdChange: (value: string) => void;
  readonly onAuthorizationKeyChange: (value: string) => void;
  readonly onBack?: () => void;
  readonly onSignIn: () => void;
  readonly onTerms?: () => void;
  readonly onPrivacy?: () => void;
  readonly submitting?: boolean;
}

export function AuthScreen({
  operatorId,
  authorizationKey,
  onOperatorIdChange,
  onAuthorizationKeyChange,
  onBack,
  onSignIn,
  onTerms,
  onPrivacy,
  submitting = false,
}: AuthScreenProps) {
  return (
    <View style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.safeArea}
      >
        <ScrollView
          contentContainerStyle={styles.canvas}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.content}>
            {onBack ? (
              <Pressable
                accessibilityHint="Returns to workspace discovery"
                accessibilityLabel="Back, change workspace"
                accessibilityRole="button"
                disabled={submitting}
                onPress={onBack}
                style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
              >
                <MaterialIcon name="arrow-back" size={22} tone="primary" />
                <Text style={styles.backText}>Back — Change workspace</Text>
              </Pressable>
            ) : null}
            <View style={styles.identity}>
              <View style={styles.logoTile}>
                <MaterialIcon name="security" size={48} tone="primary" filled />
              </View>
              <VeyvizText variant="headlineLg" color="primary" style={styles.brand}>
                Veyviz
              </VeyvizText>
              <Text style={styles.portalLabel}>SECURITY OPERATIONS CENTER PORTAL</Text>
            </View>

            <View style={styles.card}>
              <View style={styles.fieldGroup}>
                <View style={styles.labelRow}>
                  <MaterialIcon name="badge" size={15} tone="onSurfaceVariant" />
                  <Text style={styles.fieldLabel}>OPERATOR ID / EMAIL</Text>
                </View>
                <TextInput
                  accessibilityLabel="Operator ID or email"
                  autoCapitalize="none"
                  autoComplete="username"
                  autoCorrect={false}
                  editable={!submitting}
                  onChangeText={onOperatorIdChange}
                  placeholder="Operator ID or email"
                  placeholderTextColor={colors.outlineVariant}
                  returnKeyType="next"
                  style={styles.input}
                  textContentType="username"
                  value={operatorId}
                />
              </View>

              <View style={styles.fieldGroup}>
                <View style={styles.labelRow}>
                  <MaterialIcon name="key" size={15} tone="onSurfaceVariant" />
                  <Text style={styles.fieldLabel}>PASSWORD</Text>
                </View>
                <TextInput
                  accessibilityLabel="Password"
                  autoCapitalize="none"
                  autoComplete="password"
                  autoCorrect={false}
                  editable={!submitting}
                  onChangeText={onAuthorizationKeyChange}
                  onSubmitEditing={onSignIn}
                  placeholder="Enter password"
                  placeholderTextColor={colors.outlineVariant}
                  returnKeyType="done"
                  secureTextEntry
                  style={styles.input}
                  textContentType="password"
                  value={authorizationKey}
                />
              </View>

              <Pressable
                accessibilityLabel="Sign in"
                accessibilityRole="button"
                accessibilityState={{
                  disabled: submitting || !operatorId.trim() || !authorizationKey,
                }}
                disabled={submitting || !operatorId.trim() || !authorizationKey}
                onPress={onSignIn}
                style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
              >
                <Text style={styles.primaryButtonText}>
                  {submitting ? 'Signing in…' : 'Sign In'}
                </Text>
                <MaterialIcon name="login" size={24} tone="onPrimaryContainer" />
              </Pressable>

              <Text style={styles.helperText}>
                Your password is sent only for this sign-in and is never saved on this device.
              </Text>
            </View>

            <View style={styles.footer}>
              <View style={styles.statusPill}>
                <View style={styles.statusDot} />
                <Text style={styles.statusText}>Encrypted tenant sign-in</Text>
              </View>
              <View style={styles.footerLinks}>
                {onTerms ? (
                  <Pressable
                    accessibilityLabel="Terms of Service"
                    accessibilityRole="link"
                    onPress={onTerms}
                    style={styles.footerLinkTarget}
                  >
                    <Text style={styles.footerLink}>Terms of Service</Text>
                  </Pressable>
                ) : null}
                {onTerms && onPrivacy ? <Text style={styles.footerSeparator}>|</Text> : null}
                {onPrivacy ? (
                  <Pressable
                    accessibilityLabel="Privacy Policy"
                    accessibilityRole="link"
                    onPress={onPrivacy}
                    style={styles.footerLinkTarget}
                  >
                    <Text style={styles.footerLink}>Privacy Policy</Text>
                  </Pressable>
                ) : null}
              </View>
              <Text style={styles.copyright}>
                © {new Date().getFullYear()} Veyviz Intelligence Systems. All rights reserved.
              </Text>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.surfaceContainerLowest },
  canvas: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 15, paddingVertical: 20 },
  content: { alignSelf: 'center', width: '100%', maxWidth: 420 },
  backButton: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: 8,
    minHeight: 48,
    marginBottom: 8,
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  backText: {
    color: colors.primary,
    flexShrink: 1,
    fontFamily: fonts.inter,
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  identity: { alignItems: 'center', marginBottom: 22 },
  logoTile: {
    width: 53,
    height: 59,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    borderRadius: 4,
    marginBottom: 15,
  },
  brand: {
    color: colors.primary,
    fontFamily: fonts.inter,
    fontSize: 24,
    lineHeight: 32,
    fontWeight: '700',
  },
  portalLabel: {
    color: colors.textSecondary,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    letterSpacing: 1.2,
    marginTop: 4,
    textAlign: 'center',
  },
  card: {
    backgroundColor: colors.surfaceContainerLow,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    borderRadius: 8,
    paddingHorizontal: 24,
    paddingVertical: 26,
    gap: 22,
  },
  fieldGroup: { gap: 6 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fieldLabel: {
    color: colors.onSurfaceVariant,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  input: {
    minHeight: 48,
    backgroundColor: colors.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    borderRadius: 4,
    color: colors.onSurface,
    fontFamily: fonts.inter,
    fontSize: 16,
    lineHeight: 22,
    paddingHorizontal: 15,
    paddingVertical: 11,
  },
  primaryButton: {
    minHeight: 50,
    borderRadius: 4,
    backgroundColor: colors.primaryContainer,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  primaryButtonText: {
    color: colors.onPrimaryContainer,
    fontFamily: fonts.inter,
    fontSize: 18,
    lineHeight: 26,
    fontWeight: '600',
    textAlign: 'center',
    flexShrink: 1,
  },
  helperText: {
    color: colors.onSurfaceVariant,
    fontFamily: fonts.inter,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
  pressed: { opacity: 0.82 },
  footer: { alignItems: 'center', gap: 16, marginTop: 22 },
  statusPill: {
    minHeight: 31,
    maxWidth: '100%',
    paddingHorizontal: 15,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: colors.surfaceContainer,
    borderWidth: 1,
    borderColor: colors.borderMuted,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primary },
  statusText: {
    color: colors.onSurfaceVariant,
    fontFamily: fonts.mono,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    textAlign: 'center',
    flexShrink: 1,
  },
  footerLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 24,
  },
  footerLinkTarget: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    minWidth: 44,
    paddingHorizontal: 4,
  },
  footerLink: {
    color: colors.textSecondary,
    fontFamily: fonts.inter,
    fontSize: 12,
    lineHeight: 16,
  },
  footerSeparator: { color: colors.outlineVariant, opacity: 0.3 },
  copyright: {
    color: colors.outlineVariant,
    fontFamily: fonts.mono,
    fontSize: 10,
    lineHeight: 14,
    opacity: 0.5,
    textAlign: 'center',
  },
});

export default AuthScreen;
