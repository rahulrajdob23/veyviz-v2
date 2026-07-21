import { useState } from 'react';
import { View, Button, Text, ActivityIndicator, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import Constants from 'expo-constants';

import { createPkceConfigFromEnv, getOrCreateMobileDeviceInfo } from '@veyviz/mobile-runtime';
import { authRuntime, secureStorage } from './runtime';
import { useMobileSession } from '../src/providers/SessionProvider';
import { pkceConfigurationError, userSafePkceFailure } from '../src/auth/pkceLoginPolicy';

WebBrowser.maybeCompleteAuthSession();

export default function LoginScreen() {
  const router = useRouter();
  const { reload } = useMobileSession();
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

      const configurationError = pkceConfigurationError(config);
      if (configurationError) {
        setErrorMsg(configurationError);
        return;
      }

      const result = await authRuntime.startLogin(config);

      if (result.ok) {
        await reload();
        router.replace('/tenant');
      } else {
        setErrorMsg(userSafePkceFailure(result.error) ?? '');
      }
    } catch {
      setErrorMsg('Sign-in could not be completed. Try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = async () => {
    await authRuntime.cancelPendingLogin();
    setErrorMsg('');
    setLoading(false);
  };

  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
      <Text style={{ marginBottom: 20 }}>Welcome to Veyviz</Text>
      {errorMsg ? <Text style={{ color: 'red', marginBottom: 10 }}>{errorMsg}</Text> : null}
      {loading ? (
        <>
          <ActivityIndicator size="large" />
          <Button title="Cancel sign-in" onPress={handleCancel} />
        </>
      ) : (
        <Button title="Sign in" onPress={handleLogin} />
      )}
    </View>
  );
}
