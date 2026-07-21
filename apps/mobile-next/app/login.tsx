import { useState } from 'react';
import { View, Button, Text, ActivityIndicator, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import Constants from 'expo-constants';

import { createPkceConfigFromEnv } from '@veyviz/mobile/src/services/mobilePkceAuthRuntime';
import { getOrCreateMobileDeviceInfo } from '@veyviz/mobile/src/services/mobileDeviceIdentity';
import { authRuntime, secureStorage } from './runtime';

WebBrowser.maybeCompleteAuthSession();

export default function LoginScreen() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleLogin = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const deviceInfo = await getOrCreateMobileDeviceInfo({
        secureStorage,
        platform: Platform.OS === 'android' ? 'android' : 'ios',
        appVersion: Constants.expoConfig?.version ?? 'unknown',
        osVersion: String(Platform.Version),
      });
      const config = createPkceConfigFromEnv(deviceInfo);

      if (!config.issuer || !config.clientId || !config.redirectUri || !config.tenantId) {
        setErrorMsg('Veyviz sign-in is not configured. Contact your administrator.');
        return;
      }

      const result = await authRuntime.startLogin(config);

      if (result.ok) {
        router.replace('/(tabs)/dashboard');
      } else {
        setErrorMsg(result.error.message);
      }
    } catch (error: unknown) {
      setErrorMsg(error instanceof Error ? error.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
      <Text style={{ marginBottom: 20 }}>Welcome to Veyviz</Text>
      {errorMsg ? <Text style={{ color: 'red', marginBottom: 10 }}>{errorMsg}</Text> : null}
      {loading ? <ActivityIndicator size="large" /> : <Button title="Login" onPress={handleLogin} />}
    </View>
  );
}
