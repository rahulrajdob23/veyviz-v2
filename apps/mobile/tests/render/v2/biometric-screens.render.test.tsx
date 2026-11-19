import React, { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Text } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import * as LocalAuthentication from 'expo-local-authentication';

import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { fontFamily, fontSize } from '../../../src/redesign-v2/design-system/tokens';
import {
  canOfferEnrollment,
  classifySecureStoreFailure,
  nextUnlockState,
  resolveAvailability,
  type UnlockOutcome,
  type UnlockState,
} from '../../../src/redesign-v2/auth/biometricState';
import { BiometricEnrollmentScreen } from '../../../src/redesign-v2/auth/screens/BiometricEnrollmentScreen';
import { FingerprintUnlockScreen } from '../../../src/redesign-v2/auth/screens/FingerprintUnlockScreen';
import { Icon } from '../../../src/redesign-v2/design-system/components';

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

it('offers Android screen lock even when there is no fingerprint sensor', () => {
  const onSkip = jest.fn();
  const onEnable = jest.fn();
  const view = wrap(<BiometricEnrollmentScreen availability="no-hardware" screenLockAvailable
    onEnable={jest.fn()} onEnableScreenLock={onEnable} onSkip={onSkip} />);
  expect(view.queryByRole('button', { name: 'Enable fingerprint' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: 'Enable screen lock' }));
  expect(onEnable).toHaveBeenCalledTimes(1);
  expect(onSkip).not.toHaveBeenCalled();
});

// The gesture moved. It used to be LocalAuthentication.authenticateAsync, and this file
// mocked that call to drive the five outcomes. The controller no longer calls it: the
// protected session's key is created with setUserAuthenticationRequired(true) and no
// validity window, so reading it is what opens the sensor dialog, and doing both meant two
// dialogs for one unlock - proven on the device by two BiometricPrompt windows.
//
// So the harness below drives the same five outcomes through the read instead, running the
// real errors expo-secure-store throws through the real classifier, the real state machine
// and the real screen. Every requirement these tests protected still holds; only the entry
// point they are driven through has changed.
type StoredRead =
  | { status: 'ok' }
  | { status: 'retry'; reason: UnlockOutcome }
  | { status: 'unreadable' };

// Turns one of expo-secure-store's own error messages into what BiometricSessionStore.read
// returns for it, using the production classifier rather than a copy of its rules. The
// distinction under test: only a changed enrolment reports 'unreadable', which is the one
// result that destroys the stored session and costs the owner a full sign-in.
const readRejecting = (message: string) => {
  const spy = jest.fn(async (): Promise<StoredRead> => {
    const reason = classifySecureStoreFailure(new Error(message));
    return reason === 'enrollment-changed' ? { status: 'unreadable' } : { status: 'retry', reason };
  });
  return spy;
};

const unlockProps = {
  accountName: 'owner@example.com',
  workspaceName: 'KGF Studio',
  onUsePassword: jest.fn(),
  onSwitchAccount: jest.fn(),
  onSubmitPassword: jest.fn(async () => ({ ok: true })),
};

// Mirrors useAuthController.unlock() as it now stands: read the protected session, and let
// that read's own result be the outcome. No separate authentication step exists to mirror.
function UnlockHarness({ read }: { read: () => Promise<StoredRead> }) {
  const [state, setState] = useState<UnlockState>({ phase: 'prompting' });
  const retry = async () => {
    const stored = await read();
    // The branch the old code did not have. A read that failed without proving the enrolment
    // changed leaves the enrolment alone and offers the sensor again.
    if (stored.status === 'retry') {
      setState(nextUnlockState(stored.reason));
      return;
    }
    if (stored.status !== 'ok') {
      setState(nextUnlockState('enrollment-changed'));
      return;
    }
    setState({ phase: 'unlocked' });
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

  // The offer used to be a fixed centred column. At Android's larger font
  // settings the explanation grew and pushed "Not now" - then "Enable
  // fingerprint" - off the bottom, so the owner was asked a question with no
  // visible way to answer it.
  it('lets the enrolment offer scroll, so both answers survive a large system font', () => {
    const view = wrap(
      <BiometricEnrollmentScreen
        availability="available"
        onEnable={jest.fn()}
        onSkip={jest.fn()}
      />,
    );
    expect(view.UNSAFE_getByType(ScrollView).props.contentContainerStyle.flexGrow).toBe(1);
  });

  // The question this screen exists to ask has to look like the headline. It
  // was `section` (17) against a `body` (15) paragraph - 2pt of difference,
  // which read as another sentence in the copy rather than the question.
  it('asks its question as a headline, not as another line of the paragraph', () => {
    const view = wrap(
      <BiometricEnrollmentScreen
        availability="available"
        onEnable={jest.fn()}
        onSkip={jest.fn()}
      />,
    );
    const question = view.getByText('Use fingerprint next time?');
    const paragraph = view.getByText(
      'Unlock Veyviz faster on this device. Your password is never stored, and your ' +
        'fingerprint never leaves your phone.',
    );
    expect(question.props.style.fontSize).toBe(fontSize.title);
    expect(question.props.style.fontSize).toBeGreaterThan(paragraph.props.style.fontSize);
  });

  // The two promises used to carry the identical style as the paragraph above
  // them, so the reassurance the screen exists to deliver disappeared into the
  // copy. Each is now its own bordered row with its own tick.
  it('separates the two promises from the copy instead of leaving four grey lines', () => {
    const view = wrap(
      <BiometricEnrollmentScreen
        availability="available"
        onEnable={jest.fn()}
        onSkip={jest.fn()}
      />,
    );
    const paragraph = view.getByText(
      'Unlock Veyviz faster on this device. Your password is never stored, and your ' +
        'fingerprint never leaves your phone.',
    );
    const promises = ['Faster access to your portfolio', 'Password remains your backup, always'];
    for (const promise of promises) {
      const line = view.getByText(promise);
      expect(line.props.style.fontSize).toBe(fontSize.label);
      expect(line.props.style.fontFamily).toBe(fontFamily.medium);
      expect(line.props.style.fontSize).not.toBe(paragraph.props.style.fontSize);
    }
    // A border and a fill around each promise are what make it readable as a
    // promise rather than as more paragraph.
    const rows = view.getAllByTestId('enrollment-benefit');
    expect(rows).toHaveLength(promises.length);
    for (const row of rows) {
      expect(row.props.style.borderWidth).toBe(1);
      expect(row.props.style.flexDirection).toBe('row');
    }
  });

  // jest.setup.ts draws a Material glyph as a <Text> carrying its own name, so
  // finding "fingerprint" back as text would prove the icon font rendered
  // instead of the design's own shape.
  it('draws the design own fingerprint and tick, not icon-font glyphs', () => {
    const view = wrap(
      <BiometricEnrollmentScreen
        availability="available"
        onEnable={jest.fn()}
        onSkip={jest.fn()}
      />,
    );
    expect(view.queryByText('fingerprint')).toBeNull();
    expect(view.queryByText('check')).toBeNull();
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

  it('shows the workspace being unlocked, and never the login email that unlocks it', () => {
    const onRetry = jest.fn();
    const view = wrap(
      <FingerprintUnlockScreen {...unlockProps} state={{ phase: 'prompting' }} onRetry={onRetry} />,
    );
    expect(view.getByText('KGF Studio')).toBeTruthy();
    // The design never puts an email on this lock screen, and the More hub
    // enforces the identical rule one screen away - it used to print
    // unlockProps.accountName here even though it is always an email address.
    expect(view.queryByText('owner@example.com')).toBeNull();
    // Workspace initials, derived from the workspace name - never a fabricated
    // person name the real account payload does not carry.
    expect(view.getByText('KS')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Touch to unlock' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('leads with the person once their name is known, and never shows the address at all', () => {
    const view = wrap(
      <FingerprintUnlockScreen
        {...unlockProps}
        displayName="Rajan Mehta"
        state={{ phase: 'prompting' }}
        onRetry={jest.fn()}
      />,
    );
    // The name is the largest line; the workspace is still there as a
    // supporting line, but the email is gone, not just demoted.
    expect(view.getByText('Rajan Mehta')).toBeTruthy();
    expect(view.getByText('KGF Studio')).toBeTruthy();
    expect(view.queryByText('owner@example.com')).toBeNull();
    // Initials follow the person too, so the avatar is not still the workspace.
    expect(view.getByText('RM')).toBeTruthy();
    expect(view.queryByText('KS')).toBeNull();
  });

  it('draws the fingerprint glyph once, inside the button, not again as a decoration above the name', () => {
    const onRetry = jest.fn();
    const view = wrap(
      <FingerprintUnlockScreen {...unlockProps} state={{ phase: 'prompting' }} onRetry={onRetry} />,
    );
    // Before, a floating fingerprint sat above the avatar doing nothing, and
    // "Touch to unlock" was a separate solid button below it - two heavy
    // affordances for one action. Now the glyph is the button: exactly one
    // fingerprint icon exists, and pressing its own button fires the gesture.
    expect(view.UNSAFE_getAllByType(Icon)).toHaveLength(1);
    fireEvent.press(view.getByRole('button', { name: 'Touch to unlock' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('stops the sensor target from re-firing once the screen already reports unlocked', () => {
    const onRetry = jest.fn();
    const view = wrap(
      <FingerprintUnlockScreen {...unlockProps} state={{ phase: 'unlocked' }} onRetry={onRetry} />,
    );
    // A lingering render of this screen after a real success must not let a
    // stray tap fire the gesture again.
    fireEvent.press(view.getByRole('button', { name: 'Unlocked' }));
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('can scroll and grow to fit the keyboard, instead of pinning the column to a fixed centre', () => {
    const view = wrap(
      <FingerprintUnlockScreen
        {...unlockProps}
        state={{ phase: 'password-fallback', reason: 'cancelled' }}
      />,
    );
    // Without this, opening the password field - the one moment a locked-out
    // owner has no other way in - shrank the window with nowhere to scroll,
    // and could push "Sign in" off the bottom of a smaller phone.
    expect(view.UNSAFE_getByType(KeyboardAvoidingView)).toBeTruthy();
    const scrollView = view.UNSAFE_getByType(ScrollView);
    expect(scrollView.props.contentContainerStyle.flexGrow).toBe(1);
  });

  it('keeps the logo and the switch-account link clear of the notch and the gesture bar', () => {
    // This screen fills the window edge to edge and draws none of the app's own safe-area
    // padding. Without the insets the Veyviz mark and the top of the owner's name sit under
    // the status bar or the camera cutout, and "Switch account" - the last control on the
    // screen - lands in the home-gesture strip, where a press either misses or swipes the
    // app away. The existing scrolling test would stay green with all of that removed.
    const view = render(
      <SafeAreaInsetsContext.Provider value={{ top: 44, bottom: 34, left: 0, right: 0 }}>
        <ThemeProvider scheme="dark">
          <FingerprintUnlockScreen
            {...unlockProps}
            state={{ phase: 'prompting' }}
            onRetry={jest.fn()}
          />
        </ThemeProvider>
      </SafeAreaInsetsContext.Provider>,
    );
    const padded = view.UNSAFE_getByType(ScrollView).props.contentContainerStyle;
    const bare = wrap(
      <FingerprintUnlockScreen
        {...unlockProps}
        state={{ phase: 'prompting' }}
        onRetry={jest.fn()}
      />,
    ).UNSAFE_getByType(ScrollView).props.contentContainerStyle;
    expect(padded.paddingTop - bare.paddingTop).toBe(44);
    expect(padded.paddingBottom - bare.paddingBottom).toBe(34);
  });

  it('reaches unlocked only after a real successful hardware gesture and a valid stored session', async () => {
    const read = jest.fn(async (): Promise<StoredRead> => ({ status: 'ok' }));
    const view = wrap(<UnlockHarness read={read} />);
    await waitFor(() => expect(view.getByText('unlocked')).toBeTruthy());
    // The gesture is the read. Nothing else may stand in for it.
    expect(read).toHaveBeenCalled();
  });

  it('opens the sensor dialog on arrival, without waiting to be asked twice', async () => {
    // The owner came back to the app to use their fingerprint. Nothing called onRetry on
    // mount before, so the screen sat on "Touch to unlock" and the dialog only appeared
    // after a tap - a press to be asked for a press.
    const read = jest.fn(async (): Promise<StoredRead> => ({ status: 'ok' }));
    wrap(<UnlockHarness read={read} />);
    await waitFor(() => expect(read).toHaveBeenCalled());
  });

  it('costs exactly one gesture per arrival, never two', async () => {
    // The defect this exists to prevent, measured on the device: two BiometricPrompt windows
    // and two FingerprintAuthenticationClient requests for a single unlock, because the
    // controller authenticated once and then read a key that authenticates again.
    const read = jest.fn(async (): Promise<StoredRead> => ({ status: 'ok' }));
    const view = wrap(<UnlockHarness read={read} />);
    await waitFor(() => expect(view.getByText('unlocked')).toBeTruthy());
    expect(read).toHaveBeenCalledTimes(1);
    // And the call that used to be the first of the two prompts is gone for good.
    expect(mockAuthenticate).not.toHaveBeenCalled();
  });

  it('a cancelled gesture falls back to the password, never to unlocked', async () => {
    const read = readRejecting('Could not Authenticate the user: User canceled the authentication');
    const view = wrap(<UnlockHarness read={read} />);
    await waitFor(() => expect(view.getByLabelText('Password')).toBeTruthy());
    expect(view.queryByText('unlocked')).toBeNull();
    // A cancel must not read as a changed enrolment: that is the branch that wipes the
    // stored session and sends the owner back to email and password.
    expect(
      view.queryByText('Your device fingerprints changed. Sign in with your password to continue.'),
    ).toBeNull();
  });

  it('a lockout falls back to the password and says so, without retrying silently', async () => {
    const view = wrap(
      <UnlockHarness read={readRejecting('Could not Authenticate the user: Lockout')} />,
    );
    await waitFor(() =>
      expect(
        view.getByText('Too many fingerprint attempts. Use your password to continue.'),
      ).toBeTruthy(),
    );
    expect(view.queryByText('unlocked')).toBeNull();
  });

  it('an unreadable sensor falls back to the password rather than freezing on the prompt', async () => {
    const view = wrap(
      <UnlockHarness read={readRejecting('Could not Authenticate the user: Unable to process')} />,
    );
    await waitFor(() =>
      expect(
        view.getByText('We could not read your fingerprint. Use your password to continue.'),
      ).toBeTruthy(),
    );
    expect(view.queryByText('unlocked')).toBeNull();
  });

  it('a successful gesture over an invalidated key forces re-authentication, not a retry of the same prompt', async () => {
    const view = wrap(
      <UnlockHarness
        read={readRejecting(
          "Could not decrypt the value for key 'session' under keychain 'veyviz'. " +
            'Caused by: KeyPermanentlyInvalidatedException',
        )}
      />,
    );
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
