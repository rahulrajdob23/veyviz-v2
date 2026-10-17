import React from 'react';
import { Alert, Text } from 'react-native';
import { createNavigationContainerRef } from '@react-navigation/native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as LocalAuthentication from 'expo-local-authentication';

import { RootNavigator } from '../../../src/redesign-v2/navigation/RootNavigator';
import { useAuthController, type AuthController } from '../../../src/redesign-v2/auth/useAuthController';
import type { RootStackParamList } from '../../../src/redesign-v2/navigation/routes';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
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
  const navigation = createNavigationContainerRef<RootStackParamList>();
  let controller!: AuthController;
  function MountedAuth() {
    controller = useAuthController(environment.dependencies);
    return (
      <ThemeProvider scheme="dark">
        <Text testID="auth-destination">{controller.destination?.route ?? 'Splash'}</Text>
        <ScopeProvider>
          <RootNavigator controller={controller} navigationRef={navigation} />
        </ScopeProvider>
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
          }
        });
        if (change === 'sign-out') {
          const dialog = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
          try {
            fireEvent.press(view.getByRole('button', { name: 'Switch account' }));
            await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
            const buttons = dialog.mock.calls[0][2];
            const confirm = buttons?.find(button => button.text === 'Sign out');
            expect(confirm).toBeTruthy();
            await act(async () => { confirm?.onPress?.(); });
            await waitFor(() => expect(mounted.controller().destination?.route).toBe('Discovery'));
          } finally { dialog.mockRestore(); }
        }
        const assertCurrentFlow = (checkpoint: string) => {
          const controller = mounted.controller();
          const passwordInput = view.queryByLabelText(/^Password(?:\.|$)/);
          expect({
            checkpoint,
            controllerDestination: controller.destination?.route,
            renderedDestination: view.getByTestId('auth-destination').props.children,
            actualLeafRoute: navigation.getCurrentRoute()?.name,
            accountTenant: controller.account?.tenantId ?? null,
            sessionAbsent: controller.session === null,
            discoveryVisible: view.queryByRole('button', { name: 'Continue' }) !== null,
            passwordVisible: passwordInput !== null,
            passwordSecure: passwordInput?.props.secureTextEntry === true,
            passwordEditable: passwordInput !== null && passwordInput.props.editable !== false,
            enrollmentVisible: view.queryByRole('button', { name: 'Not now' }) !== null,
          }).toEqual({
            checkpoint,
            controllerDestination: change === 'sign-out' ? 'Discovery' : 'Unlock',
            renderedDestination: change === 'sign-out' ? 'Discovery' : 'Unlock',
            actualLeafRoute: change === 'sign-out' ? 'Discovery' : 'Unlock',
            accountTenant: change === 'sign-out' ? null : change === 'workspace-change' ? 'tenant-b' : 'tenant-a',
            sessionAbsent: phase === 'login-response' || change !== 'password-fallback',
            discoveryVisible: change === 'sign-out',
            passwordVisible: change !== 'sign-out',
            passwordSecure: change !== 'sign-out',
            passwordEditable: change !== 'sign-out',
            enrollmentVisible: false,
          });
        };
        assertCurrentFlow('before late result');
        await act(async () => { finish(); });
        assertCurrentFlow('after late result');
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
