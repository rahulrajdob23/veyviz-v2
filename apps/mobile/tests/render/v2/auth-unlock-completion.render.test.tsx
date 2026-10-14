import React from 'react';
import { Text } from 'react-native';
import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as LocalAuthentication from 'expo-local-authentication';

import { AuthNavigator } from '../../../src/redesign-v2/auth/AuthNavigator';
import { useAuthController, type AuthController } from '../../../src/redesign-v2/auth/useAuthController';
import type { AuthStackParamList } from '../../../src/redesign-v2/navigation/routes';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { createEnvironment, SESSION } from './authControllerHarness';

jest.mock('expo-local-authentication', () => ({
  __esModule: true,
  hasHardwareAsync: jest.fn(),
  isEnrolledAsync: jest.fn(),
  authenticateAsync: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(LocalAuthentication.hasHardwareAsync).mockResolvedValue(true);
  jest.mocked(LocalAuthentication.isEnrolledAsync).mockResolvedValue(true);
});

async function mountUnlock() {
  const environment = await createEnvironment({ biometricEnabled: true });
  environment.secureStore.failNextProtectedRead.message = 'Could not Authenticate the user: User canceled the authentication';
  const navigation = createNavigationContainerRef<AuthStackParamList>();
  let controller!: AuthController;
  function MountedAuth() {
    controller = useAuthController(environment.dependencies);
    return (
      <ThemeProvider scheme="dark">
        <Text testID="auth-destination">{controller.destination?.route ?? 'Splash'}</Text>
        <NavigationContainer ref={navigation}>
          <AuthNavigator key={controller.destination?.route} controller={controller} />
        </NavigationContainer>
      </ThemeProvider>
    );
  }
  const view = render(<MountedAuth />);
  await view.findByLabelText('Password');
  expect(navigation.getCurrentRoute()?.name).toBe('Unlock');
  return { environment, view, navigation, controller: () => controller };
}

describe('Unlock password completion keeps the current authentication flow', () => {
  it.each([
    ['login-response', 'password-fallback'],
    ['login-response', 'workspace-change'],
    ['login-response', 'sign-out'],
    ['fallback-completion', 'password-fallback'],
    ['fallback-completion', 'workspace-change'],
    ['fallback-completion', 'sign-out'],
  ] as const)(
    'a late %s cannot replace a later %s with Enrollment',
    async (phase, change) => {
        const mounted = await mountUnlock();
        const { environment, view, navigation } = mounted;
        let finish!: () => void;
        const pending = phase === 'login-response'
          ? environment.api.signIn.mockImplementationOnce(() => new Promise((resolve) => {
              finish = () => resolve({ ok: true, data: SESSION, meta: {} });
            }))
          : jest.spyOn(environment.biometric, 'isEnabled').mockImplementationOnce(() => new Promise((resolve) => {
              finish = () => resolve(false);
            }));
        fireEvent.changeText(view.getByLabelText('Password'), 'accepted-password');
        fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
        await waitFor(() => expect(pending).toHaveBeenCalledTimes(1));

        await act(async () => {
          if (change === 'password-fallback') mounted.controller().usePassword();
          else if (change === 'workspace-change') {
            await mounted.controller().switchWorkspace({ tenantId: 'tenant-b', displayLabel: 'Second business' });
          } else await mounted.controller().signOut();
        });
        await act(async () => { finish(); });

        expect(navigation.getCurrentRoute()?.name).toBe(change === 'sign-out' ? 'Discovery' : 'Unlock');
        expect(view.queryByRole('button', { name: 'Not now' })).toBeNull();
        expect(view.getByTestId('auth-destination').props.children).not.toBe('Tabs');
        if (change !== 'password-fallback') expect(mounted.controller().session).toBeNull();
        await act(async () => { view.unmount(); });
    },
  );

  it('still opens Enrollment for an accepted password when protection is not enrolled', async () => {
    const mounted = await mountUnlock();
    const { environment, view, navigation } = mounted;
    jest.spyOn(environment.biometric, 'isEnabled').mockResolvedValueOnce(false);
    fireEvent.changeText(view.getByLabelText('Password'), 'accepted-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    await view.findByRole('button', { name: 'Not now' });
    expect(navigation.getCurrentRoute()?.name).toBe('Enrollment');
    expect(mounted.controller().session).toEqual(SESSION);
    expect(view.getByTestId('auth-destination').props.children).toBe('Unlock');
    view.unmount();
  });
});
