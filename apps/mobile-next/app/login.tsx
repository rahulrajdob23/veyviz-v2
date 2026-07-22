import { useState } from 'react';
import { Platform } from 'react-native';
import { Redirect, useRouter } from 'expo-router';
import Constants from 'expo-constants';
import * as Application from 'expo-application';
import * as Device from 'expo-device';

import { getOrCreateMobileDeviceInfo } from '@veyviz/mobile-runtime';
import { api, secureStorage, sessionRuntime } from './runtime';
import { useMobileSession } from '../src/providers/SessionProvider';
import { useTenantDiscovery } from '../src/providers/TenantProvider';
import { NativeCredentialLoginForm } from '../src/auth/NativeCredentialLoginForm';
import { userSafeNativeCredentialFailure } from '../src/auth/nativeCredentialLoginPolicy';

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

  const handleLogin = async (password: string) => {
    setLoading(true);
    setErrorMsg('');
    try {
      const deviceInfo = await getOrCreateMobileDeviceInfo({
        secureStorage,
        platform: Platform.OS === 'android' ? 'android' : 'ios',
        appVersion:
          Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? 'unknown',
        osVersion: String(Device.osVersion ?? Platform.Version),
      });
      const result = await api.loginWithNativeCredential({
        tenantId,
        email: accountIdentifier,
        password,
        device: deviceInfo,
      });
      if (!result.ok) {
        setErrorMsg(userSafeNativeCredentialFailure(result.error));
        return;
      }

      await sessionRuntime.saveSession(result.data);
      await mobileSession.reload();
      router.replace('/');
    } catch {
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
    <NativeCredentialLoginForm
      accountIdentifier={accountIdentifier}
      errorMessage={errorMsg}
      loading={loading}
      onChangeAccount={changeAccount}
      onSignIn={handleLogin}
      workspaceLabel={selectedTenant.displayLabel}
    />
  );
}
