import React, { useState } from 'react';
import { Alert } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import type { AuthStackParamList } from '../navigation/routes';
import { AccountDiscoveryScreen } from './AccountDiscoveryScreen';
import { PasswordLoginScreen } from './PasswordLoginScreen';
import { SplashScreen } from './SplashScreen';
import { BiometricEnrollmentScreen } from './screens/BiometricEnrollmentScreen';
import { FingerprintUnlockScreen } from './screens/FingerprintUnlockScreen';
import { signOutConsequence } from './signOutCopy';
import type { AuthController } from './useAuthController';

const Stack = createNativeStackNavigator<AuthStackParamList>();

export function AuthNavigator({ controller }: { controller: AuthController }) {
  const [enrollmentBusy, setEnrollmentBusy] = useState(false);
  const initialRouteName = controller.destination?.route === 'Unlock' ? 'Unlock' : 'Discovery';

  return (
    <Stack.Navigator initialRouteName={initialRouteName} screenOptions={{ headerShown: false }}>
      <Stack.Screen name={'Discovery'}>
        {({ navigation, route }) => (
          <AccountDiscoveryScreen
            initialEmail={route.params?.email}
            notice={controller.logoutNotice ?? undefined}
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
            onSubmit={async (password, username) => {
              const result = await controller.signIn(password, username);
              if (result.discoveryEmail) { navigation.navigate('Discovery', { email: result.discoveryEmail }); return result; }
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
              canRetryFingerprint={controller.canRetryFingerprint}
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
                  Alert.alert('Sign out?', signOutConsequence(fingerprintEnrolled), [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Sign out',
                      style: 'destructive',
                      onPress: () => void controller.signOut(),
                    },
                  ]);
                });
              }}
              onSubmitPassword={async (password, username) => {
                const result = await controller.signIn(password, username);
                if (result.discoveryEmail) { navigation.navigate('Discovery', { email: result.discoveryEmail }); return result; }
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
