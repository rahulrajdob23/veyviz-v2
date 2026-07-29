import React, { useState } from 'react';
import { Alert } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import type { AuthStackParamList } from '../navigation/routes';
import { AccountDiscoveryScreen } from './AccountDiscoveryScreen';
import { PasswordLoginScreen } from './PasswordLoginScreen';
import { SplashScreen } from './SplashScreen';
import { BiometricEnrollmentScreen } from './screens/BiometricEnrollmentScreen';
import { FingerprintUnlockScreen } from './screens/FingerprintUnlockScreen';
import type { AuthController } from './useAuthController';

const Stack = createNativeStackNavigator<AuthStackParamList>();

export function AuthNavigator({ controller }: { controller: AuthController }) {
  const [enrollmentBusy, setEnrollmentBusy] = useState(false);
  const initialRouteName = controller.destination?.route === 'Unlock' ? 'Unlock' : 'Discovery';

  return (
    <Stack.Navigator initialRouteName={initialRouteName} screenOptions={{ headerShown: false }}>
      <Stack.Screen name={'Discovery'}>
        {({ navigation }) => (
          <AccountDiscoveryScreen
            onDiscover={controller.discover}
            onSelectTenant={(input) => {
              void controller.selectAccount(input).then((selected) => {
                if (selected) navigation.navigate('Password', selected);
              });
            }}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name={'Password'}>
        {({ navigation, route }) => (
          <PasswordLoginScreen
            email={route.params.email}
            tenantLabel={route.params.tenantLabel}
            onSwitchAccount={() => {
              void controller.switchAccount();
              navigation.navigate('Discovery');
            }}
            onSubmit={async (password) => {
              const result = await controller.signIn(password);
              if (!result.ok) return result;
              // Only offer enrolment to someone who is not already enrolled. This used to
              // navigate here unconditionally, so every password sign-in ended on "turn on
              // fingerprint" - which is the second fingerprint prompt the owner reported,
              // and it appeared even when their fingerprint was already set up.
              // completePasswordFallback re-seals the new session into protected storage and
              // goes straight to the app when biometrics is already on.
              if (!(await controller.completePasswordFallback())) {
                navigation.navigate('Enrollment');
              }
              return result;
            }}
          />
        )}
      </Stack.Screen>

      <Stack.Screen name={'Enrollment'}>
        {() => (
          <BiometricEnrollmentScreen
            availability={controller.availability}
            busy={enrollmentBusy}
            recoveryNotice={controller.biometricRecoveryMessage ?? undefined}
            recoveryRequired={controller.biometricRecoveryMessage !== null}
            onEnable={() => {
              setEnrollmentBusy(true);
              void controller.enableBiometric().finally(() => setEnrollmentBusy(false));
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
              accountName={account.email}
              workspaceName={account.tenantLabel}
              state={controller.unlockState}
              onRetry={() => void controller.unlock()}
              onUsePassword={controller.usePassword}
              // This is the button 16px under the one the owner reaches for right after a
              // failed fingerprint - and it does not just switch accounts, it signs the
              // device out and drops its biometric enrolment, with no way back except the
              // password. The account sheet (RedesignV2App.tsx) already asks this same
              // question before doing this same thing; a stray tap here must not do it
              // silently.
              onSwitchAccount={() => {
                Alert.alert(
                  'Sign out?',
                  'Signing out removes this account from the phone. You will need your password to come back in.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Sign out',
                      style: 'destructive',
                      onPress: () => void controller.signOut(),
                    },
                  ],
                );
              }}
              onSubmitPassword={async (password) => {
                const result = await controller.signIn(password);
                if (!result.ok) return result;
                if (!(await controller.completePasswordFallback())) {
                  navigation.navigate('Enrollment');
                }
                return result;
              }}
            />
          );
        }}
      </Stack.Screen>
    </Stack.Navigator>
  );
}
