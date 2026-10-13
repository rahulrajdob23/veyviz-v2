// apps/mobile/tests/render/v2/auth-navigator.render.test.tsx
import React from 'react';
import { Alert } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AuthNavigator } from '../../../src/redesign-v2/auth/AuthNavigator';
import type { AuthController } from '../../../src/redesign-v2/auth/useAuthController';
import type { SelectedAccount } from '../../../src/redesign-v2/auth/authAccount';

// Only the fields AuthNavigator actually reads. AuthController is the full return
// type of the real hook (dozens of fields the navigator never touches) - filling
// all of it here would just be a second copy of the hook to keep in sync.
function fakeController(signOut: () => void, fingerprintEnrolled = false): AuthController {
  const account: SelectedAccount = {
    tenantId: 'tenant-1' as unknown as SelectedAccount['tenantId'],
    tenantLabel: 'KGF Studio',
    email: 'owner@example.com',
  };
  return {
    destination: { route: 'Unlock' },
    account,
    availability: 'available',
    unlockState: { phase: 'prompting' },
    discover: async () => ({ ok: true, data: { tenants: [] }, meta: {} }),
    selectAccount: async () => null,
    signIn: async () => ({ ok: true }),
    completePasswordFallback: async () => true,
    enableBiometric: async () => undefined,
    continueWithoutBiometric: () => undefined,
    unlock: async () => undefined,
    usePassword: () => undefined,
    switchAccount: () => undefined,
    // The sign-out warning asks `isEnabledOrAssumed`, not `isEnabled`: a storage read
    // that cannot be answered has to assume the fingerprint IS enrolled, because saying
    // nothing about a real enrolment is the dangerous direction to fail in here.
    biometric: {
      isEnabled: jest.fn(async () => fingerprintEnrolled),
      isEnabledOrAssumed: jest.fn(async () => fingerprintEnrolled),
    },
    signOut,
  } as unknown as AuthController;
}

describe('AuthNavigator lock screen', () => {
  it('asks before signing out instead of wiping the session on a single tap', async () => {
    const signOut = jest.fn();
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const view = render(
      <ThemeProvider scheme="dark">
        <NavigationContainer>
          <AuthNavigator controller={fakeController(signOut)} />
        </NavigationContainer>
      </ThemeProvider>,
    );

    fireEvent.press(view.getByText('Switch account'));

    // The tap must not have fired the sign-out itself...
    expect(signOut).not.toHaveBeenCalled();
    // ...it must have asked a real question first, naming what is about to happen. The
    // fingerprint enrolment is looked up at the moment of the tap, so the question arrives
    // one turn later rather than during the press.
    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    const [title, message, buttons] = alertSpy.mock.calls[0];
    expect(title).toBe('Sign out?');
    expect(message).toContain('Signing out removes this account from the phone.');
    // Nothing is enrolled here, so nothing may be promised about one.
    expect(message).not.toContain('fingerprint');

    // Confirming the destructive button is what actually signs out - not the tap itself.
    const confirm = buttons?.find((button) => button.style === 'destructive');
    confirm?.onPress?.();
    expect(signOut).toHaveBeenCalledTimes(1);

    alertSpy.mockRestore();
  });

  // This button sits an inch under the one the owner reaches for after a failed
  // fingerprint, and it takes the enrolment with the session. Saying "you will need your
  // password" and stopping there hides the expensive half: setting the fingerprint up
  // again costs two prompts on this account and has failed outright before now.
  it('says the fingerprint goes with it when the owner has one', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const view = render(
      <ThemeProvider scheme="dark">
        <NavigationContainer>
          <AuthNavigator controller={fakeController(jest.fn(), true)} />
        </NavigationContainer>
      </ThemeProvider>,
    );

    fireEvent.press(view.getByText('Switch account'));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    expect(alertSpy.mock.calls[0][1]).toContain('fingerprint unlock will be turned off');

    alertSpy.mockRestore();
  });
});
