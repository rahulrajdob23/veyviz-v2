import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import * as Device from 'expo-device';

import { getOrCreateMobileDeviceInfo } from '@veyviz/mobile-runtime';
import { api, authRuntime, secureStorage } from './runtime';
import { useMobileSession } from '../src/providers/SessionProvider';
import { useTenantDiscovery } from '../src/providers/TenantProvider';
import {
  createTenantBoundPkceConfig,
  pkceConfigurationError,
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

WebBrowser.maybeCompleteAuthSession();

export default function LoginScreen() {
  const router = useRouter();
  const { reload } = useMobileSession();
  const tenantDiscovery = useTenantDiscovery();
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const tenantId = tenantDiscovery.selectedTenantId;
  const selectedTenant = tenantDiscovery.tenants.find((tenant) => tenant.tenantId === tenantId);

  if (!tenantId || !selectedTenant) return <Redirect href="/tenant" />;

  const handleLogin = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const configResult = await api.getAuthConfig(tenantId);
      if (!configResult.ok) {
        setErrorMsg(userSafeAuthConfigFailure(configResult.error.code));
        return;
      }

      const deviceInfo = await getOrCreateMobileDeviceInfo({
        secureStorage,
        platform: Platform.OS === 'android' ? 'android' : 'ios',
        appVersion:
          Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? 'unknown',
        osVersion: String(Device.osVersion ?? Platform.Version),
      });
      const config = createTenantBoundPkceConfig(tenantId, configResult.data, deviceInfo);

      const configurationError = pkceConfigurationError(config);
      if (configurationError) {
        setErrorMsg(configurationError);
        return;
      }

      // NativePkceAuthRuntime opens Expo AuthSession in the system browser/custom tab.
      // No password or authorization code is accepted by this screen.
      const result = await authRuntime.startLogin(config);
      if (result.ok) {
        await reload();
        tenantDiscovery.clear();
        router.replace('/');
      } else {
        setErrorMsg(userSafePkceFailure(result.error) ?? '');
      }
    } catch (error) {
      if (error instanceof Error && error.message === 'MOBILE_AUTH_CONFIG_INVALID') {
        setErrorMsg('Sign-in is not configured for the selected tenant.');
      } else {
        setErrorMsg('Sign-in could not be completed. Try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = async () => {
    await authRuntime.cancelPendingLogin();
    setErrorMsg('');
    setLoading(false);
  };

  const changeAccount = () => {
    tenantDiscovery.clear();
    setErrorMsg('');
    router.replace('/tenant');
  };

  return (
    <EntryScreen>
      <ScreenCard accent="primary">
        <ScreenHeading
          copy={`Continue to ${selectedTenant.displayLabel} using your system browser.`}
          title="Secure sign-in"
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
        {loading ? (
          <>
            <ActionButton label="Opening secure sign-in" loading />
            <ActionButton
              label="Cancel sign-in"
              onPress={() => void handleCancel()}
              variant="secondary"
            />
          </>
        ) : (
          <>
            <ActionButton label="Continue to secure sign-in" onPress={() => void handleLogin()} />
            <ActionButton label="Use a different account" onPress={changeAccount} variant="ghost" />
          </>
        )}
      </ScreenCard>

      <ScreenCard>
        <VeyvizText variant="title">Protected browser authentication</VeyvizText>
        <View style={styles.securityRow}>
          <VeyvizText variant="label" tone="secondary">
            PASSWORD ENTRY
          </VeyvizText>
          <VeyvizText variant="label">System browser only</VeyvizText>
        </View>
        <View style={styles.securityRow}>
          <VeyvizText variant="label" tone="secondary">
            MOBILE CLIENT
          </VeyvizText>
          <VeyvizText variant="label">PKCE S256</VeyvizText>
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
