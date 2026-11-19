import { useTranslation } from 'react-i18next';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, BackHandler, View } from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { createNativeStackNavigator, type NativeStackScreenProps } from '@react-navigation/native-stack';

import type { AuthStackParamList } from '../navigation/routes';
import { AccountDiscoveryScreen } from './AccountDiscoveryScreen';
import { PasswordLoginScreen } from './PasswordLoginScreen';
import { SplashScreen } from './SplashScreen';
import { BiometricEnrollmentScreen } from './screens/BiometricEnrollmentScreen';
import { FingerprintUnlockScreen } from './screens/FingerprintUnlockScreen';
import { signOutConsequence } from './signOutCopy';
import type { AuthController } from './useAuthController';

const Stack = createNativeStackNavigator<AuthStackParamList>();

function PasswordRoute({ controller, navigation, route }: NativeStackScreenProps<AuthStackParamList, 'Password'> & { controller: AuthController }) {
  const focused = useIsFocused();
  const tenantId = route.params.tenantId;
  const getSavedPassword = useCallback((email: string) =>
    controller.getSavedPassword?.(email, tenantId) ?? Promise.resolve(null), [controller.getSavedPassword, tenantId]);
  const submissionGeneration = useRef(0);
  const leaving = useRef(false);
  const invalidateBack = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    submissionGeneration.current += 1;
    controller.usePassword();
  }, [controller.usePassword]);
  const onBack = useCallback(() => {
    invalidateBack();
    navigation.goBack();
  }, [invalidateBack, navigation]);
  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { onBack(); return true; });
    return () => subscription.remove();
  }, [onBack]));
  useEffect(() => navigation.addListener('beforeRemove', ({ data }) => {
    // Native/programmatic pops invalidate only; legitimate Enrollment/Tabs transitions must finish.
    if (['GO_BACK', 'POP', 'POP_TO', 'POP_TO_TOP'].includes(data.action.type)) invalidateBack();
  }), [invalidateBack, navigation]);

  return <PasswordLoginScreen
    key={JSON.stringify([tenantId, route.params.email])}
    email={route.params.email}
    tenantLabel={route.params.tenantLabel}
    onBack={onBack}
    onSwitchAccount={() => {
      leaving.current = true;
      submissionGeneration.current += 1;
      void controller.switchAccount();
      navigation.navigate('Discovery');
    }}
    getSavedPassword={focused && controller.getSavedPassword ? getSavedPassword : undefined}
    onSubmit={async (password, username, fromPasswordManager) => {
      leaving.current = false;
      const generation = ++submissionGeneration.current;
      const current = () => !leaving.current && generation === submissionGeneration.current;
      const result = await controller.signIn(password, username, fromPasswordManager, tenantId);
      if (!current()) return { ok: false };
      if (result.discoveryEmail) { navigation.navigate('Discovery', { email: result.discoveryEmail }); return result; }
      if (!result.ok) return result;
      const completed = await controller.completePasswordFallback();
      if (!current() || completed === 'cancelled') return { ok: false };
      if (completed === 'enrollment-required') navigation.navigate('Enrollment');
      return result;
    }}
  />;
}

export function AuthNavigator({ controller }: { controller: AuthController }) {
  const { t } = useTranslation('auth');
  const [enrollmentBusy, setEnrollmentBusy] = useState(false);
  const [selectingWorkspace, setSelectingWorkspace] = useState(false);
  const selectionPending = useRef(false);
  const initialRouteName = controller.destination?.route === 'Unlock' ? 'Unlock' : 'Discovery';

  return (
    <View style={{ flex: 1 }}>
    <Stack.Navigator initialRouteName={initialRouteName} screenOptions={{ headerShown: false }}>
      <Stack.Screen name={'Discovery'}>
        {({ navigation, route }) => (
          <AccountDiscoveryScreen
            initialEmail={route.params?.email}
            rememberedEmail={controller.rememberedEmail ?? undefined}
            notice={controller.logoutNotice ?? undefined}
            onDiscover={controller.discover}
            onSelectTenant={(input) => {
              if (selectionPending.current) return;
              selectionPending.current = true;
              setSelectingWorkspace(true);
              void controller.selectAccount(input).then((selected) => {
                if (selected) navigation.navigate('Password', selected);
              }).catch(() => undefined).finally(() => {
                selectionPending.current = false;
                setSelectingWorkspace(false);
              });
            }}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name={'Password'} options={{ gestureEnabled: false }}>
        {(props) => <PasswordRoute {...props} controller={controller} />}
      </Stack.Screen>

      <Stack.Screen name={'Enrollment'}>
        {() => (
          <BiometricEnrollmentScreen
            availability={controller.availability}
            screenLockAvailable={controller.screenLockAvailable}
            busy={enrollmentBusy}
            recoveryNotice={controller.biometricRecoveryMessage ?? undefined}
            recoveryKey={controller.biometricRecoveryKey}
            recoveryRequired={controller.biometricRecoveryMessage !== null}
            onEnable={() => {
              setEnrollmentBusy(true);
              void controller.enableBiometric().finally(() => setEnrollmentBusy(false));
            }}
            onEnableScreenLock={() => {
              setEnrollmentBusy(true);
              void controller.enableBiometric('screen-lock').finally(() => setEnrollmentBusy(false));
            }}
            onSkip={controller.continueWithoutBiometric}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name={'Unlock'}>
        {({ navigation }) => {
          const account = controller.account;
          if (!account) return <SplashScreen />;
          return (
            <FingerprintUnlockScreen
              key={JSON.stringify([account.tenantId, account.email])}
              accountName={account.email}
              workspaceName={account.tenantLabel}
              state={controller.unlockState}
              canRetryFingerprint={controller.canRetryFingerprint}
              screenLock={controller.screenLockEnabled}
              onRetry={() => void controller.unlock()}
              onUsePassword={controller.usePassword}
              // This is the button 16px under the one the owner reaches for right after a
              // failed fingerprint - and it does not just switch accounts, it signs the
              // device out and drops its biometric enrolment, with no way back except the
              // password. The account sheet (RedesignV2App.tsx) already asks this same
              // question before doing this same thing; a stray tap here must not do it
              // silently.
              //
              // The enrolment goes with the session, and the question now says so - but only
              // when there is one. This screen is also reached with fingerprint unlock off,
              // after a token was refused, and it is turned on and off in Settings, so the
              // answer is read at the moment of the tap rather than assumed from being here.
              onSwitchAccount={() => {
                void controller.biometric.isEnabledOrAssumed().then((fingerprintEnrolled) => {
                  Alert.alert(t('signOutQuestion'), signOutConsequence(fingerprintEnrolled, t), [
                    { text: t('cancel'), style: 'cancel' },
                    {
                      text: t('signOut'),
                      style: 'destructive',
                      onPress: () => void controller.signOut(),
                    },
                  ]);
                });
              }}
              getSavedPassword={controller.getSavedPassword}
              onSubmitPassword={async (password, username, fromPasswordManager) => {
                const result = await controller.signIn(password, username, fromPasswordManager, account.tenantId);
                if (result.discoveryEmail) { navigation.navigate('Discovery', { email: result.discoveryEmail }); return result; }
                if (!result.ok) return result;
                const completed = await controller.completePasswordFallback();
                if (completed === 'cancelled') return { ok: false };
                if (completed === 'enrollment-required') navigation.navigate('Enrollment');
                return result;
              }}
            />
          );
        }}
      </Stack.Screen>
    </Stack.Navigator>
    {selectingWorkspace ? <SplashScreen overlay /> : null}
    </View>
  );
}
