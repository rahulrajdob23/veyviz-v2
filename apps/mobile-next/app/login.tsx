import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import * as Device from 'expo-device';

import { getOrCreateMobileDeviceInfo } from '@veyviz/mobile-runtime';
import { api, secureStorage, sessionRuntime } from './runtime';
import { useMobileSession } from '../src/providers/SessionProvider';
import { useTenantDiscovery } from '../src/providers/TenantProvider';
import {
  ActionButton,
  EntryScreen,
  ScreenCard,
  ScreenHeading,
  TextField,
  VeyvizText,
  colors,
  spacing,
} from '../src/ui';

export default function LoginScreen() {
  const router = useRouter();
  const mobileSession = useMobileSession();
  const tenantDiscovery = useTenantDiscovery();
  const [password, setPassword] = useState('');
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
    const submittedPassword = password;
    setPassword('');
    if (!submittedPassword) {
      setErrorMsg('Enter your password.');
      setLoading(false);
      return;
    }
    try {
      const deviceInfo = await getOrCreateMobileDeviceInfo({
        secureStorage,
        platform: Platform.OS === 'android' ? 'android' : 'ios',
        appVersion:
          Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? 'unknown',
        osVersion: String(Device.osVersion ?? Platform.Version),
      });
      const result = await api.signIn({
        tenantId,
        email: accountIdentifier,
        password: submittedPassword,
        device: deviceInfo,
      });
      if (!result.ok) {
        setErrorMsg(credentialFailureMessage(result.error.code));
        return;
      }
      const authority = await api.me(result.data);
      if (
        !authority.ok ||
        result.data.tenantId !== tenantId ||
        result.data.deviceId !== deviceInfo.deviceId ||
        !result.data.principalId ||
        !authority.data.principalIds.includes(result.data.principalId)
      ) {
        await sessionRuntime.clearLocalState();
        setErrorMsg('This account is not authorized for the selected workspace.');
        return;
      }
      await sessionRuntime.saveSession(result.data);
      await mobileSession.reload();
      router.replace('/');
    } catch {
      await sessionRuntime.clearLocalState().catch(() => undefined);
      setErrorMsg('Sign-in could not be completed. Check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const changeAccount = () => {
    tenantDiscovery.clear();
    setErrorMsg('');
    router.replace('/tenant');
  };

  return (
    <EntryScreen>
      <ScreenCard accent="primary">
        <ScreenHeading copy={`Enter the password for ${accountIdentifier}.`} title="Welcome back" />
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
        <TextField
          accessibilityLabel="Password"
          autoCapitalize="none"
          autoComplete="password"
          autoCorrect={false}
          editable={!loading}
          label="Password"
          onChangeText={setPassword}
          onSubmitEditing={loading || !password ? undefined : () => void handleLogin()}
          placeholder="Enter your password"
          returnKeyType="done"
          secureTextEntry
          textContentType="password"
          value={password}
        />
        {errorMsg ? (
          <VeyvizText accessibilityLiveRegion="polite" accessibilityRole="alert" tone="critical">
            {errorMsg}
          </VeyvizText>
        ) : null}
        <ActionButton
          disabled={!password}
          label="Sign in"
          loading={loading}
          onPress={() => void handleLogin()}
        />
        <ActionButton label="Use a different account" onPress={changeAccount} variant="ghost" />
      </ScreenCard>

      <ScreenCard>
        <VeyvizText variant="title">Protected native sign-in</VeyvizText>
        <View style={styles.securityRow}>
          <VeyvizText variant="label" tone="secondary">
            PASSWORD ENTRY
          </VeyvizText>
          <VeyvizText variant="label">Cleared after submit</VeyvizText>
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

function credentialFailureMessage(code?: string) {
  if (code === 'MOBILE_UNAUTHENTICATED' || code === 'HTTP_401') {
    return 'The email or password is incorrect.';
  }
  if (code === 'MOBILE_FORBIDDEN' || code === 'HTTP_403') {
    return 'This account is not authorized for the selected workspace.';
  }
  if (code === 'MOBILE_UPSTREAM_UNAVAILABLE' || code === 'NETWORK_ERROR' || code === 'HTTP_503') {
    return 'Sign-in is temporarily unavailable. Check your connection and try again.';
  }
  return 'Sign-in could not be completed. Try again.';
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
