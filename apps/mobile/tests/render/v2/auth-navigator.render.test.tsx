// apps/mobile/tests/render/v2/auth-navigator.render.test.tsx
import React from 'react';
import { Alert } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AuthNavigator } from '../../../src/redesign-v2/auth/AuthNavigator';
import type { AuthController } from '../../../src/redesign-v2/auth/useAuthController';
import type { SelectedAccount } from '../../../src/redesign-v2/auth/authAccount';

// Only the fields AuthNavigator actually reads. AuthController is the full return
// type of the real hook (dozens of fields the navigator never touches) - filling
// all of it here would just be a second copy of the hook to keep in sync.
function fakeController(signOut: () => void): AuthController {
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
    signOut,
  } as unknown as AuthController;
}

describe('AuthNavigator lock screen', () => {
  it('asks before signing out instead of wiping the session on a single tap', () => {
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
    // ...it must have asked a real question first, naming what is about to happen.
    expect(alertSpy).toHaveBeenCalledTimes(1);
    const [title, message, buttons] = alertSpy.mock.calls[0];
    expect(title).toBe('Sign out?');
    expect(message).toContain('Signing out removes this account from the phone.');

    // Confirming the destructive button is what actually signs out - not the tap itself.
    const confirm = buttons?.find((button) => button.style === 'destructive');
    confirm?.onPress?.();
    expect(signOut).toHaveBeenCalledTimes(1);

    alertSpy.mockRestore();
  });
});
