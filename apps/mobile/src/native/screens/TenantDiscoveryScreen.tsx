import React, { useEffect, useRef, useState } from 'react';
import {
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  type NativeMethods,
  View,
} from 'react-native';

import { ActionButton, MaterialIcon, TextField, VeyvizText } from '../components';
import { colors, dimensions, radii, spacing, typography } from '../theme';

const veyvizLogo = require('../../../assets/brand/veyviz-icon-dark-512.png');

export interface TenantDiscoveryScreenProps {
  readonly email: string;
  readonly errorMessage?: string | null;
  readonly mode?: 'email' | 'organization';
  readonly submitting?: boolean;
  readonly workspaces?: readonly { readonly tenantId: string; readonly label: string }[];
  readonly selectedWorkspaceId?: string | null;
  readonly onEmailChange: (email: string) => void;
  readonly onSelectWorkspace?: (tenantId: string) => void;
  readonly onContinue: () => void;
  readonly onUseOrganizationCode: () => void;
  readonly onTerms?: () => void;
  readonly onPrivacy?: () => void;
}

export function TenantDiscoveryScreen({
  email,
  errorMessage,
  mode = 'email',
  submitting = false,
  workspaces = [],
  selectedWorkspaceId,
  onEmailChange,
  onSelectWorkspace,
  onContinue,
  onUseOrganizationCode,
  onTerms,
  onPrivacy,
}: TenantDiscoveryScreenProps) {
  const emailMode = mode === 'email';
  const scrollRef = useRef<ScrollView>(null);
  const focusedInputHandleRef = useRef<NativeMethods | null>(null);
  const [keyboardInset, setKeyboardInset] = useState(0);

  useEffect(() => {
    const showListener = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (event) => {
        setKeyboardInset(event.endCoordinates.height);
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const focusedInputHandle = focusedInputHandleRef.current;
            if (focusedInputHandle !== null) {
              scrollRef.current?.scrollResponderScrollNativeHandleToKeyboard(
                focusedInputHandle,
                dimensions.actionHeight + dimensions.largeActionHeight + spacing.stackLg,
                true,
              );
            }
          });
        });
      },
    );
    const hideListener = Keyboard.addListener('keyboardDidHide', () => setKeyboardInset(0));
    return () => {
      showListener.remove();
      hideListener.remove();
    };
  }, []);

  return (
    <View style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.safeArea}
      >
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={[
            styles.canvas,
            keyboardInset > 0
              ? { paddingBottom: keyboardInset + dimensions.largeActionHeight }
              : undefined,
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.content}>
            <View style={styles.identity}>
              <Image
                accessibilityLabel="Veyviz"
                resizeMode="contain"
                source={veyvizLogo}
                style={styles.logo}
              />
              <VeyvizText color="primary" style={styles.brand}>
                VEYVIZ
              </VeyvizText>
              <VeyvizText color="textSecondary" style={styles.portalLabel}>
                SECURITY OPERATIONS CENTER PORTAL
              </VeyvizText>
            </View>

            <View style={styles.discoveryCard}>
              <View style={styles.headingRow}>
                <MaterialIcon name="search" size={28} tone="onSurfaceVariant" />
                <VeyvizText color="textPrimary" style={styles.heading}>
                  Find your workspace
                </VeyvizText>
              </View>

              <VeyvizText color="textSecondary" style={styles.description}>
                {emailMode
                  ? 'Enter your work email to find the organizations you can access.'
                  : 'Enter the organization code supplied by your Veyviz administrator.'}
              </VeyvizText>

              <TextField
                accessibilityLabel={emailMode ? 'Work email' : 'Organization code'}
                autoCapitalize="none"
                autoComplete={emailMode ? 'email' : 'off'}
                autoCorrect={false}
                editable={!submitting}
                errorMessage={errorMessage ?? undefined}
                keyboardType={emailMode ? 'email-address' : 'default'}
                label={emailMode ? 'WORK EMAIL' : 'ORGANIZATION CODE'}
                leadingIcon={
                  <MaterialIcon
                    name={emailMode ? 'mail-outline' : 'domain'}
                    size={22}
                    tone="onSurfaceVariant"
                  />
                }
                onChangeText={onEmailChange}
                onFocus={(event) => {
                  focusedInputHandleRef.current = event.target;
                  scrollRef.current?.scrollResponderScrollNativeHandleToKeyboard(
                    event.target,
                    dimensions.actionHeight + dimensions.largeActionHeight + spacing.stackLg,
                    true,
                  );
                }}
                onSubmitEditing={submitting ? undefined : onContinue}
                placeholder={emailMode ? 'name@company.com' : 'organization-code'}
                returnKeyType="go"
                value={email}
              />

              {workspaces.length > 0 ? (
                <View accessibilityLabel="Authorized workspaces" style={styles.workspaceList}>
                  <VeyvizText color="textSecondary" style={styles.workspaceLabel}>
                    AUTHORIZED WORKSPACES
                  </VeyvizText>
                  {workspaces.map((workspace) => {
                    const selected = workspace.tenantId === selectedWorkspaceId;
                    return (
                      <Pressable
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected }}
                        key={workspace.tenantId}
                        onPress={() => onSelectWorkspace?.(workspace.tenantId)}
                        style={[styles.workspaceOption, selected && styles.workspaceOptionSelected]}
                      >
                        <MaterialIcon
                          name={selected ? 'radio-button-checked' : 'radio-button-unchecked'}
                          size={22}
                          tone={selected ? 'primary' : 'onSurfaceVariant'}
                        />
                        <VeyvizText color="textPrimary" style={styles.workspaceName}>
                          {workspace.label}
                        </VeyvizText>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              <ActionButton
                fullWidth
                label="Continue"
                loading={submitting}
                onPress={onContinue}
                size="large"
                trailingIcon={
                  <MaterialIcon name="arrow-forward" size={23} tone="onPrimaryContainer" />
                }
              />

              <View accessibilityElementsHidden style={styles.dividerRow}>
                <View style={styles.divider} />
                <VeyvizText color="textSecondary" style={styles.dividerLabel}>
                  OR
                </VeyvizText>
                <View style={styles.divider} />
              </View>

              <ActionButton
                disabled={submitting}
                fullWidth
                label={emailMode ? 'Use organization code' : 'Use work email'}
                onPress={onUseOrganizationCode}
                size="large"
                style={styles.organizationButton}
                variant="ghost"
              />
            </View>

            <View style={styles.privacyRow}>
              <MaterialIcon name="lock-outline" size={22} tone="onSurfaceVariant" />
              <VeyvizText color="textSecondary" style={styles.privacyText}>
                {emailMode
                  ? 'We use your email only to locate your authorized Veyviz workspaces.'
                  : 'Organization code mode selects a tenant before you enter your operator ID.'}
              </VeyvizText>
            </View>
          </View>

          <View style={styles.footer}>
            <View accessibilityLabel="Secure workspace discovery" style={styles.statusPill}>
              <View style={styles.statusDot} />
              <VeyvizText color="textPrimary" style={styles.statusText}>
                Secure workspace discovery
              </VeyvizText>
            </View>

            {onTerms || onPrivacy ? (
              <View style={styles.legalRow}>
                {onTerms ? (
                  <Pressable accessibilityRole="link" onPress={onTerms} style={styles.legalLink}>
                    <VeyvizText color="textSecondary" style={styles.legalText}>
                      Terms
                    </VeyvizText>
                  </Pressable>
                ) : null}
                {onTerms && onPrivacy ? <View style={styles.legalDivider} /> : null}
                {onPrivacy ? (
                  <Pressable accessibilityRole="link" onPress={onPrivacy} style={styles.legalLink}>
                    <VeyvizText color="textSecondary" style={styles.legalText}>
                      Privacy
                    </VeyvizText>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    backgroundColor: colors.surfaceContainerLowest,
    flex: 1,
  },
  canvas: {
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingBottom: Platform.OS === 'android' ? spacing.xl + spacing.stackMd : spacing.stackLg,
    paddingHorizontal: spacing.stackMd,
    paddingTop: spacing.xl,
  },
  content: {
    alignSelf: 'center',
    maxWidth: dimensions.mobileCanvasWidth,
    width: '100%',
  },
  identity: {
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  logo: {
    height: 68,
    marginBottom: spacing.stackMd,
    width: 68,
  },
  brand: {
    ...typography.headlineLg,
    fontSize: 28,
    lineHeight: 34,
  },
  portalLabel: {
    ...typography.monoLabelSm,
    marginTop: spacing.unit,
    textAlign: 'center',
  },
  discoveryCard: {
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing.stackLg,
    padding: spacing.stackLg,
  },
  headingRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  heading: {
    ...typography.headlineMd,
    flex: 1,
  },
  description: {
    ...typography.bodyLg,
    marginTop: -spacing.stackSm,
  },
  dividerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.stackMd,
  },
  divider: {
    backgroundColor: colors.borderMuted,
    flex: 1,
    height: 1,
  },
  dividerLabel: {
    ...typography.monoLabelSm,
  },
  organizationButton: {
    backgroundColor: colors.surfaceContainerLow,
  },
  workspaceList: {
    gap: spacing.stackSm,
  },
  workspaceLabel: {
    ...typography.monoLabelSm,
  },
  workspaceOption: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: dimensions.controlHeight,
    paddingHorizontal: spacing.stackMd,
  },
  workspaceOptionSelected: {
    backgroundColor: colors.surfaceContainer,
    borderColor: colors.primary,
  },
  workspaceName: {
    ...typography.bodyLg,
    flex: 1,
  },
  privacyRow: {
    alignItems: 'flex-start',
    alignSelf: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
    maxWidth: 300,
  },
  privacyText: {
    ...typography.bodyMd,
    flex: 1,
  },
  footer: {
    alignItems: 'center',
    gap: spacing.stackMd,
    marginTop: spacing.lg,
  },
  statusPill: {
    alignItems: 'center',
    borderColor: colors.borderMuted,
    borderRadius: radii.circle,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.stackSm,
    minHeight: dimensions.compactControlHeight,
    paddingHorizontal: spacing.stackMd,
  },
  statusDot: {
    backgroundColor: colors.primary,
    borderRadius: radii.circle,
    height: dimensions.statusDot,
    width: dimensions.statusDot,
  },
  statusText: {
    ...typography.monoLabelSm,
  },
  legalRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.stackLg,
  },
  legalLink: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: dimensions.actionHeight,
    minWidth: dimensions.actionHeight,
  },
  legalText: {
    ...typography.bodyMd,
  },
  legalDivider: {
    backgroundColor: colors.outlineVariant,
    height: spacing.stackMd,
    width: 1,
  },
});

export default TenantDiscoveryScreen;
