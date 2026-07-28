import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';

import { ACCOUNT_CONTEXT_KEY } from '../../../src/redesign-v2/auth/authAccount';
import {
  BIOMETRIC_ENABLED_KEY,
  BIOMETRIC_SESSION_KEY,
} from '../../../src/redesign-v2/auth/biometricStore';
import {
  useAuthController,
  type AuthController,
  type AuthControllerDependencies,
} from '../../../src/redesign-v2/auth/useAuthController';
import { RedesignV2App } from '../../../src/redesign-v2/RedesignV2App';
import {
  ACCESS,
  GRACE_PERIOD_MS,
  HOME_HEADER_NAME,
  NOW,
  createEnvironment,
} from './authControllerHarness';

jest.mock('expo-local-authentication', () => ({
  __esModule: true,
  hasHardwareAsync: jest.fn(),
  isEnrolledAsync: jest.fn(),
  authenticateAsync: jest.fn(),
}));

const mockHasHardware = jest.mocked(LocalAuthentication.hasHardwareAsync);
const mockIsEnrolled = jest.mocked(LocalAuthentication.isEnrolledAsync);
const mockAuthenticate = jest.mocked(LocalAuthentication.authenticateAsync);

function ControllerProbe({
  dependencies,
  onController,
}: {
  dependencies: AuthControllerDependencies;
  onController: (controller: AuthController) => void;
}) {
  const controller = useAuthController(dependencies);
  onController(controller);
  return <Text>{controller.destination?.route ?? 'Splash'}</Text>;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockHasHardware.mockResolvedValue(true);
  mockIsEnrolled.mockResolvedValue(true);
});

describe('v2 auth controller bootstrap and unlock', () => {
  it('a cold start with no stored session lands on account discovery', async () => {
    const environment = await createEnvironment({ selectedAccount: false });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByText('Welcome back')).toBeTruthy();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
  });

  it('a failed biometric capability probe fails closed to discovery', async () => {
    const environment = await createEnvironment({ selectedAccount: false });
    mockHasHardware.mockRejectedValueOnce(new Error('capability unavailable'));
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByText('Welcome back')).toBeTruthy();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
  });

  it('a stored session without account context is cleared before discovery', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      selectedAccount: false,
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByText('Welcome back')).toBeTruthy();
    await waitFor(async () => expect(await environment.sessions.loadSession()).toBeNull());
  });

  it('a stored session within the grace period goes straight into the app', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - 60_000,
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Touch to unlock' })).toBeNull();
  });

  // The defect this guards: /me carries a human name but the app rendered the
  // sign-in email address to the user instead. More > Account is where that
  // label is shown whole, so it is the honest place to read it back.
  async function accountBlock(displayName: string | undefined) {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - 60_000,
    });
    environment.api.me.mockResolvedValue({
      ok: true as const,
      data: { ...ACCESS, displayName },
      meta: {},
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    fireEvent.press(await view.findByText('More'));
    // MoreHubScreen has no literal "Account" heading - Sign out is the stable,
    // always-present element that proves the hub actually mounted.
    expect(await view.findByLabelText('Sign out')).toBeTruthy();
    return view;
  }

  it('shows the signed-in owner by name instead of their email address', async () => {
    const view = await accountBlock('Rajan Mehta');

    expect(view.getByText('Rajan Mehta')).toBeTruthy();
    expect(view.queryByText('owner@example.com')).toBeNull();
  });

  it('falls back to the business name, never the raw email, when the server sends no display name', async () => {
    // MoreHubScreen.tsx's own guard: accountLabel resolves to the login email
    // when the server sends no displayName, but the card refuses to show an
    // email as a person's name - the business name (this account's
    // "KGF Studio") takes the primary line instead, and the email never
    // reaches the screen at all.
    const view = await accountBlock(undefined);

    expect(view.getByText('KGF Studio')).toBeTruthy();
    expect(view.queryByText('owner@example.com')).toBeNull();
  });

  it('a stored session past the grace period reaches Unlock', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    // Past the grace period the app may not walk in on the strength of a stored session: it
    // has to pass the biometric gate. The gate is the protected read - the key requires a
    // per-use gesture - and the screen now opens that dialog on arrival rather than waiting
    // to be pressed, so this reaches the app through the gate without a tap.
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    await waitFor(() =>
      expect(environment.secureStore.module.getItemAsync).toHaveBeenCalledWith(
        BIOMETRIC_SESSION_KEY,
        expect.objectContaining({ requireAuthentication: true }),
      ),
    );
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    // One gesture, not two. The call that used to precede the protected read - and cost the
    // owner a second sensor dialog for the same unlock - must never come back.
    expect(mockAuthenticate).not.toHaveBeenCalled();
  });

  it('password fallback signs in only with the tenant selected during discovery', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    // The owner dismisses the sensor dialog. That dialog belongs to the protected read now,
    // so this is where a cancellation enters the controller.
    environment.secureStore.failNextProtectedRead.message =
      'Could not Authenticate the user: User canceled the authentication';
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    fireEvent.changeText(await view.findByLabelText('Password'), 'transient-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(environment.api.signIn).toHaveBeenCalledTimes(1));
    expect(environment.api.signIn).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        email: 'owner@example.com',
        password: 'transient-password',
      }),
    );
  });

  it('a native prompt failure reaches password fallback instead of freezing', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    // A failure the sensor cannot explain. The owner must still get in by password, and must
    // NOT be silently un-enrolled on the way - an unrecognised error is not evidence that
    // their fingerprints changed.
    environment.secureStore.failNextProtectedRead.message = 'native prompt unavailable';
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByLabelText('Password')).toBeTruthy();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
    expect(
      view.queryByText('Your device fingerprints changed. Sign in with your password to continue.'),
    ).toBeNull();
    await waitFor(async () => expect(await environment.biometric.isEnabled()).toBe(true));
  });

  it('the controller refuses an empty tenant before any sign-in call', async () => {
    const environment = await createEnvironment({ selectedAccount: false });
    let controller: AuthController | undefined;
    const view = render(
      <ControllerProbe
        dependencies={environment.dependencies}
        onController={(value) => {
          controller = value;
        }}
      />,
    );
    await view.findByText('Discovery');

    let selected;
    await act(async () => {
      selected = await controller?.selectAccount({
        tenantId: '',
        tenantLabel: 'Ghost workspace',
        email: 'owner@example.com',
      });
    });
    expect(selected).toBeNull();

    await act(async () => {
      expect(await controller?.signIn('transient-password')).toEqual({
        ok: false,
        message: 'Select a workspace before signing in.',
      });
    });
    expect(environment.api.signIn).not.toHaveBeenCalled();
  });

  it('sign-in surfaces distinct messages for wrong password, forbidden account, and a malformed request', async () => {
    const environment = await createEnvironment({ selectedAccount: true });
    let controller: AuthController | undefined;
    const view = render(
      <ControllerProbe
        dependencies={environment.dependencies}
        onController={(value) => {
          controller = value;
        }}
      />,
    );
    await view.findByText('Splash');

    environment.api.signIn.mockResolvedValueOnce({
      ok: false,
      error: { code: 'HTTP_401', message: 'invalid credentials', retryable: false, status: 401 },
      meta: {},
    });
    let wrongPassword;
    await act(async () => {
      wrongPassword = await controller?.signIn('bad-password');
    });
    expect(wrongPassword).toEqual({ ok: false, message: 'That password did not match.' });

    environment.api.signIn.mockResolvedValueOnce({
      ok: false,
      error: { code: 'HTTP_403', message: 'not allowed', retryable: false, status: 403 },
      meta: {},
    });
    let notAllowed;
    await act(async () => {
      notAllowed = await controller?.signIn('some-password');
    });
    expect(notAllowed).toEqual({
      ok: false,
      message: 'Your account is not allowed to sign in here.',
    });

    environment.api.signIn.mockResolvedValueOnce({
      ok: false,
      error: {
        code: 'HTTP_400',
        message: 'One or more validations failed.',
        retryable: false,
        status: 400,
      },
      meta: {},
    });
    let malformed;
    await act(async () => {
      malformed = await controller?.signIn('some-password');
    });
    expect(malformed).toEqual({
      ok: false,
      message:
        'The app sent a sign-in request the server could not read. Please update the app and try again.',
    });

    // The three messages must all read differently from one another - a 400
    // must never look like a 401, and neither may collapse onto the generic
    // network-failure string.
    const messages = [wrongPassword, notAllowed, malformed].map((result) => result?.message);
    expect(new Set(messages).size).toBe(3);
  });

  it('enrollment change clears local authority and forces reauthentication', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    environment.secureStore.values.delete(BIOMETRIC_SESSION_KEY);
    mockAuthenticate.mockResolvedValueOnce({ success: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    fireEvent.press(await view.findByRole('button', { name: 'Touch to unlock' }));

    expect(
      await view.findByText(
        'Your device fingerprints changed. Sign in with your password to continue.',
      ),
    ).toBeTruthy();
    await waitFor(async () => {
      expect(await environment.sessions.loadSession()).toBeNull();
      expect(await environment.biometric.isEnabled()).toBe(false);
    });
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
  });

  it('sign-out clears protected state and returns to discovery', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    // Switch account lives on the lock screen, so the owner has to still be on it. The
    // screen now opens the sensor dialog on arrival, and a successful read would take them
    // straight into the app - so this dismisses that dialog, which is exactly how someone
    // reaches "Switch account" in practice.
    environment.secureStore.failNextProtectedRead.message =
      'Could not Authenticate the user: User canceled the authentication';
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    fireEvent.press(await view.findByRole('button', { name: 'Switch account' }));

    expect(await view.findByText('Welcome back')).toBeTruthy();
    await waitFor(async () => {
      expect(await environment.sessions.loadSession()).toBeNull();
      expect(await environment.biometric.isEnabled()).toBe(false);
    });
    expect(environment.secureStore.values.has(BIOMETRIC_SESSION_KEY)).toBe(false);
    expect(environment.secureStore.values.has(BIOMETRIC_ENABLED_KEY)).toBe(false);
    expect(environment.secureStore.values.has(ACCOUNT_CONTEXT_KEY)).toBe(false);
  });
});
