import { useState } from 'react';
import { ActivityIndicator, Button, Platform, StyleSheet, Text, View } from 'react-native';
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
    <View style={styles.container}>
      <Text style={styles.title}>Secure sign-in</Text>
      <Text style={styles.copy}>
        Continue to {selectedTenant.displayLabel} using your system browser.
      </Text>
      {errorMsg ? <Text style={styles.error}>{errorMsg}</Text> : null}
      {loading ? (
        <>
          <ActivityIndicator size="large" />
          <Button title="Cancel sign-in" onPress={handleCancel} />
        </>
      ) : (
        <>
          <Button title="Continue to secure sign-in" onPress={() => void handleLogin()} />
          <Button title="Use a different account" onPress={changeAccount} />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, gap: 16, justifyContent: 'center', padding: 24 },
  title: { fontSize: 28, fontWeight: '700' },
  copy: { color: '#4b5563', lineHeight: 21 },
  error: { color: '#b91c1c' },
});
