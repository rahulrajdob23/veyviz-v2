import React, { useState } from 'react';
import { Text } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import * as LocalAuthentication from 'expo-local-authentication';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import {
  canOfferEnrollment,
  nextUnlockState,
  resolveAvailability,
  type UnlockOutcome,
  type UnlockState,
} from '../../../src/redesign-v2/auth/biometricState';
import { BiometricEnrollmentScreen } from '../../../src/redesign-v2/auth/screens/BiometricEnrollmentScreen';
import { FingerprintUnlockScreen } from '../../../src/redesign-v2/auth/screens/FingerprintUnlockScreen';

// The screens under test never import expo-local-authentication themselves -
// they render `availability` / `state` props the auth controller (Task 16 /
// R4 Step 5) computes. This mock, plus the harness below, stands in for that
// controller so the five biometric outcomes can be driven through the real
// hardware entry points and the real state machine, ending at the real screen.
jest.mock('expo-local-authentication', () => ({
  __esModule: true,
  hasHardwareAsync: jest.fn(),
  isEnrolledAsync: jest.fn(),
  authenticateAsync: jest.fn(),
}));

const mockHasHardware = jest.mocked(LocalAuthentication.hasHardwareAsync);
const mockIsEnrolled = jest.mocked(LocalAuthentication.isEnrolledAsync);
const mockAuthenticate = jest.mocked(LocalAuthentication.authenticateAsync);

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

// Mirrors the raw-result-to-outcome mapping R4 Step 5 gives to useAuthController's
// unlock(). It is test scaffolding standing in for that not-yet-built controller,
// never production code, and it never invents a state biometricState.ts does not
// already define.
function toOutcome(result: LocalAuthentication.LocalAuthenticationResult): UnlockOutcome {
  if (result.success) return 'success';
  if (result.error === 'lockout') return 'lockout';
  if (
    result.error === 'user_cancel' ||
    result.error === 'system_cancel' ||
    result.error === 'app_cancel'
  ) {
    return 'cancelled';
  }
  return 'failed';
}

const unlockProps = {
  accountName: 'owner@example.com',
  workspaceName: 'KGF Studio',
  onUsePassword: jest.fn(),
  onSwitchAccount: jest.fn(),
  onSubmitPassword: jest.fn(async () => ({ ok: true })),
};

// Simulates the controller driving the real screen: a press calls the real
// (mocked) hardware entry point, runs the result through the real
// nextUnlockState, and only re-renders the real FingerprintUnlockScreen.
// `completeAfterSuccess` stands in for the protected-storage read R4 Step 5
// performs after a successful gesture - resolving false is how
// 'enrollment-changed' is reached honestly, without inventing a sixth
// expo-local-authentication result the real API does not have.
function UnlockHarness({
  completeAfterSuccess = async () => true,
}: {
  completeAfterSuccess?: () => Promise<boolean>;
}) {
  const [state, setState] = useState<UnlockState>({ phase: 'prompting' });
  const retry = async () => {
    const result = await LocalAuthentication.authenticateAsync({
      promptMessage: 'Unlock Veyviz',
      disableDeviceFallback: false,
    });
    const outcome = toOutcome(result);
    const next = nextUnlockState(outcome);
    if (next.phase === 'unlocked') {
      const ok = await completeAfterSuccess();
      setState(ok ? next : nextUnlockState('enrollment-changed'));
      return;
    }
    setState(next);
  };
  return (
    <>
      <FingerprintUnlockScreen {...unlockProps} state={state} onRetry={retry} />
      <Text>{state.phase}</Text>
    </>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('v2 biometric screens', () => {
  it('offers enrollment only when the device can do it', () => {
    const view = wrap(
      <BiometricEnrollmentScreen
        availability="available"
        onEnable={jest.fn()}
        onSkip={jest.fn()}
      />,
    );
    expect(
      view.getByText(
        'Unlock Veyviz faster on this device. Your password is never stored, and your ' +
          'fingerprint never leaves your phone.',
      ),
    ).toBeTruthy();
    expect(view.getByText('Faster access to your portfolio')).toBeTruthy();
    expect(view.getByText('Password remains your backup, always')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Enable fingerprint' })).toBeTruthy();
  });

  it('skips itself entirely when there is no hardware, rather than showing a dead control', () => {
    const onSkip = jest.fn();
    const view = wrap(
      <BiometricEnrollmentScreen availability="no-hardware" onEnable={jest.fn()} onSkip={onSkip} />,
    );
    expect(onSkip).toHaveBeenCalled();
    expect(view.queryByRole('button', { name: 'Enable fingerprint' })).toBeNull();
  });

  it('skips itself when the hardware exists but nothing is enrolled', () => {
    const onSkip = jest.fn();
    const view = wrap(
      <BiometricEnrollmentScreen
        availability="not-enrolled"
        onEnable={jest.fn()}
        onSkip={onSkip}
      />,
    );
    expect(onSkip).toHaveBeenCalled();
    expect(view.queryByRole('button', { name: 'Enable fingerprint' })).toBeNull();
  });

  it('derives the same eligibility the real hardware probe reports, through the real state machine', async () => {
    mockHasHardware.mockResolvedValue(true);
    mockIsEnrolled.mockResolvedValue(false);
    const capability = {
      hasHardware: await LocalAuthentication.hasHardwareAsync(),
      isEnrolled: await LocalAuthentication.isEnrolledAsync(),
    };
    expect(resolveAvailability(capability)).toBe('not-enrolled');
    expect(canOfferEnrollment(capability)).toBe(false);
  });

  it('always offers a password way in after a cancellation', () => {
    const view = wrap(
      <FingerprintUnlockScreen
        {...unlockProps}
        state={{ phase: 'password-fallback', reason: 'cancelled' }}
      />,
    );
    expect(view.getByLabelText('Password')).toBeTruthy();
  });

  it('explains a lockout in human terms', () => {
    const view = wrap(
      <FingerprintUnlockScreen
        {...unlockProps}
        state={{ phase: 'password-fallback', reason: 'lockout' }}
      />,
    );
    expect(
      view.getByText('Too many fingerprint attempts. Use your password to continue.'),
    ).toBeTruthy();
  });

  it('never blames a sensor failure on a denied permission or shows a raw error code', () => {
    const view = wrap(
      <FingerprintUnlockScreen
        {...unlockProps}
        state={{ phase: 'password-fallback', reason: 'failed' }}
      />,
    );
    expect(
      view.getByText('We could not read your fingerprint. Use your password to continue.'),
    ).toBeTruthy();
    expect(view.queryByText(/denied/i)).toBeNull();
    expect(view.queryByText(/authentication_failed/i)).toBeNull();
  });

  it('demands a full sign-in when enrollment changed', () => {
    const view = wrap(
      <FingerprintUnlockScreen
        {...unlockProps}
        state={{ phase: 'reauthenticate-required', reason: 'enrollment-changed' }}
      />,
    );
    expect(
      view.getByText('Your device fingerprints changed. Sign in with your password to continue.'),
    ).toBeTruthy();
  });

  it('shows the account and workspace being unlocked', () => {
    const onRetry = jest.fn();
    const view = wrap(
      <FingerprintUnlockScreen {...unlockProps} state={{ phase: 'prompting' }} onRetry={onRetry} />,
    );
    expect(view.getByText('KGF Studio')).toBeTruthy();
    expect(view.getByText('owner@example.com')).toBeTruthy();
    // Workspace initials, derived from the workspace name - never a fabricated
    // person name the real account payload does not carry.
    expect(view.getByText('KS')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Touch to unlock' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('reaches unlocked only after a real successful hardware gesture and a valid stored session', async () => {
    mockAuthenticate.mockResolvedValueOnce({ success: true });
    const view = wrap(<UnlockHarness />);
    fireEvent.press(view.getByRole('button', { name: 'Touch to unlock' }));
    await waitFor(() => expect(view.getByText('unlocked')).toBeTruthy());
  });

  it('a cancelled gesture falls back to the password, never to unlocked', async () => {
    mockAuthenticate.mockResolvedValueOnce({ success: false, error: 'user_cancel' });
    const view = wrap(<UnlockHarness />);
    fireEvent.press(view.getByRole('button', { name: 'Touch to unlock' }));
    await waitFor(() => expect(view.getByLabelText('Password')).toBeTruthy());
    expect(view.queryByText('unlocked')).toBeNull();
  });

  it('a lockout falls back to the password and says so, without retrying silently', async () => {
    mockAuthenticate.mockResolvedValueOnce({ success: false, error: 'lockout' });
    const view = wrap(<UnlockHarness />);
    fireEvent.press(view.getByRole('button', { name: 'Touch to unlock' }));
    await waitFor(() =>
      expect(
        view.getByText('Too many fingerprint attempts. Use your password to continue.'),
      ).toBeTruthy(),
    );
    expect(view.queryByText('unlocked')).toBeNull();
  });

  it('an unreadable sensor falls back to the password rather than freezing on the prompt', async () => {
    mockAuthenticate.mockResolvedValueOnce({ success: false, error: 'authentication_failed' });
    const view = wrap(<UnlockHarness />);
    fireEvent.press(view.getByRole('button', { name: 'Touch to unlock' }));
    await waitFor(() =>
      expect(
        view.getByText('We could not read your fingerprint. Use your password to continue.'),
      ).toBeTruthy(),
    );
  });

  it('a successful gesture over an invalidated key forces re-authentication, not a retry of the same prompt', async () => {
    mockAuthenticate.mockResolvedValueOnce({ success: true });
    const view = wrap(<UnlockHarness completeAfterSuccess={async () => false} />);
    fireEvent.press(view.getByRole('button', { name: 'Touch to unlock' }));
    await waitFor(() =>
      expect(
        view.getByText('Your device fingerprints changed. Sign in with your password to continue.'),
      ).toBeTruthy(),
    );
    expect(view.queryByText('unlocked')).toBeNull();
  });

  it('exposes no control that reaches a signed-in state other than success or the password path', () => {
    const view = wrap(
      <FingerprintUnlockScreen
        {...unlockProps}
        state={{ phase: 'password-fallback', reason: 'failed' }}
      />,
    );
    const allowed = new Set(['Sign in', 'Switch account', 'Show password', 'Hide password']);
    for (const button of view.getAllByRole('button')) {
      expect(allowed.has(button.props.accessibilityLabel)).toBe(true);
    }
  });
});
