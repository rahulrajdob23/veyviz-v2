import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import * as Device from 'expo-device';

import { getOrCreateMobileDeviceInfo } from '@veyviz/mobile-runtime';
import { api, authRuntime, secureStorage } from './runtime';
import { useMobileSession } from '../src/providers/SessionProvider';
import { useTenantDiscovery } from '../src/providers/TenantProvider';
import {
  createTenantBoundPkceConfig,
  userSafeAuthConfigFailure,
  userSafePkceFailure,
} from '../src/auth/pkceLoginPolicy';
import {
  ActionButton,
  EntryScreen,
  ScreenCard,
  ScreenHeading,
  VeyvizText,
  colors,
  spacing,
} from '../src/ui';

export default function LoginScreen() {
  const router = useRouter();
  const mobileSession = useMobileSession();
  const tenantDiscovery = useTenantDiscovery();
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const tenantId = tenantDiscovery.selectedTenantId;
  const selectedTenant = tenantDiscovery.tenants.find((tenant) => tenant.tenantId === tenantId);
  const accountIdentifier = tenantDiscovery.accountIdentifier;

  if (mobileSession.status === 'authenticated') return <Redirect href="/" />;
  if (!tenantId || !selectedTenant || !accountIdentifier) return <Redirect href="/tenant" />;

  const handleLogin = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [configResult, deviceInfo] = await Promise.all([
        api.getAuthConfig(tenantId),
        getOrCreateMobileDeviceInfo({
          secureStorage,
          platform: Platform.OS === 'android' ? 'android' : 'ios',
          appVersion:
            Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? 'unknown',
          osVersion: String(Device.osVersion ?? Platform.Version),
        }),
      ]);
      if (!configResult.ok) {
        setErrorMsg(userSafeAuthConfigFailure(configResult.error.code));
        return;
      }
      const config = createTenantBoundPkceConfig(tenantId, configResult.data, deviceInfo);
      const result = await authRuntime.startLogin(config);
      if (!result.ok) {
        setErrorMsg(userSafePkceFailure(result.error) ?? '');
        return;
      }
      await mobileSession.reload();
      router.replace('/');
    } catch {
      await authRuntime.cancelPendingLogin().catch(() => undefined);
      setErrorMsg('Sign-in could not be completed. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const changeAccount = async () => {
    await authRuntime.cancelPendingLogin().catch(() => undefined);
    tenantDiscovery.clear();
    setErrorMsg('');
    router.replace('/tenant');
  };

  return (
    <EntryScreen>
      <ScreenCard accent="primary">
        <ScreenHeading
          copy={`Continue as ${accountIdentifier} using your organization's secure sign-in.`}
          title="Welcome back"
        />
        <View accessibilityLabel="Selected workspace" style={styles.workspace}>
          <View style={styles.workspaceMark} />
          <View style={styles.workspaceCopy}>
            <VeyvizText variant="label" tone="secondary" style={styles.uppercase}>
              Selected workspace
            </VeyvizText>
            <VeyvizText variant="bodyLarge" style={styles.workspaceName}>
              {selectedTenant.displayLabel}
            </VeyvizText>
          </View>
        </View>
        {errorMsg ? (
          <VeyvizText accessibilityLiveRegion="polite" accessibilityRole="alert" tone="critical">
            {errorMsg}
          </VeyvizText>
        ) : null}
        <ActionButton
          label="Continue to secure sign-in"
          loading={loading}
          onPress={() => void handleLogin()}
        />
        <ActionButton
          label="Use a different account"
          onPress={() => void changeAccount()}
          variant="ghost"
        />
      </ScreenCard>

      <ScreenCard>
        <VeyvizText variant="title">Protected sign-in</VeyvizText>
        <View style={styles.securityRow}>
          <VeyvizText variant="label" tone="secondary">
            AUTHORIZATION
          </VeyvizText>
          <VeyvizText variant="label">System browser with PKCE</VeyvizText>
        </View>
        <View style={styles.securityRow}>
          <VeyvizText variant="label" tone="secondary">
            SESSION STORAGE
          </VeyvizText>
          <VeyvizText variant="label">Device protected</VeyvizText>
        </View>
      </ScreenCard>
    </EntryScreen>
  );
}

const styles = StyleSheet.create({
  workspace: {
    alignItems: 'center',
    backgroundColor: colors.surfaceContainerLow,
    borderColor: colors.borderMuted,
    borderRadius: 4,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    minHeight: 62,
    padding: spacing.sm,
  },
  workspaceMark: { backgroundColor: colors.success, borderRadius: 999, height: 10, width: 10 },
  workspaceCopy: { flex: 1, gap: 2 },
  workspaceName: { fontWeight: '600' },
  uppercase: { letterSpacing: 0.6, textTransform: 'uppercase' },
  securityRow: {
    borderTopColor: colors.borderMuted,
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    justifyContent: 'space-between',
    paddingTop: spacing.sm,
  },
});
