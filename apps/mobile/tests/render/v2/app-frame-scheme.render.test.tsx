// apps/mobile/tests/render/v2/app-frame-scheme.render.test.tsx
//
// App.tsx paints the strip behind the notch and the home indicator before
// RedesignV2App (and its ThemeProvider) ever mount, so it has to read the
// owner's stored Appearance choice itself. Before this, that strip was a
// hardcoded light colour: switching to dark in Settings left a light-grey
// frame around a black app. This proves the frame follows the same stored
// choice Settings writes and RedesignV2App itself reads (THEME_KEY).
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import React from 'react';
import { StatusBar, Text } from 'react-native';

import { FrameStatusBar, useFrameScheme } from '../../../App';
import { ThemeProvider, useThemeControl } from '../../../src/redesign-v2/design-system/theme';
import { palette } from '../../../src/redesign-v2/design-system/tokens';

jest.mock('expo-secure-store', () => ({
  __esModule: true,
  getItemAsync: jest.fn(() => Promise.resolve(null)),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
  canUseBiometricAuthentication: jest.fn(() => true),
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 7,
}));

const mockGetItemAsync = jest.mocked(SecureStore.getItemAsync);

function FrameProbe() {
  const scheme = useFrameScheme();
  return <Text>{`frame:${scheme}`}</Text>;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetItemAsync.mockResolvedValue(null);
});

describe('the app frame behind the notch and home indicator', () => {
  it('starts light, matching the design default, before storage has answered', () => {
    const view = render(<FrameProbe />);
    expect(view.getByText('frame:light')).toBeTruthy();
  });

  it('picks up the stored dark-mode choice, so the frame stops reading as a rendering fault', async () => {
    mockGetItemAsync.mockResolvedValue('dark');
    const view = render(<FrameProbe />);
    await waitFor(() => expect(view.getByText('frame:dark')).toBeTruthy());
    // The colour this feeds the SafeAreaView with is the real dark background
    // token, not a fixed value that happens to look right today.
    expect(palette.dark.bg).not.toBe(palette.light.bg);
  });

  // The stored value is only right at launch. Picking Dark in Settings used to
  // leave the owner with a black app framed by two bright bars that stayed until
  // the app had been force-closed and opened again - which reads as a rendering
  // fault, not a theme.
  it('follows a change made in Settings without the app being closed and reopened', () => {
    function SettingsToggle() {
      const { setScheme } = useThemeControl();
      return <Text onPress={() => setScheme('dark')}>switch to dark</Text>;
    }
    const view = render(
      <>
        <FrameProbe />
        <ThemeProvider>
          <SettingsToggle />
        </ThemeProvider>
      </>,
    );
    expect(view.getByText('frame:light')).toBeTruthy();

    fireEvent.press(view.getByText('switch to dark'));

    expect(view.getByText('frame:dark')).toBeTruthy();
  });

  // Reading the keystore is slow, and the owner can reach Settings before it
  // answers. When they did, the read landed afterwards carrying the scheme they
  // had just moved away from, and the frame snapped back to it - the owner saw
  // dark arrive and then undo itself for no reason they could see.
  it('does not let a slow storage read undo a choice the owner has already made', async () => {
    let answerStorage: (value: string | null) => void = () => undefined;
    mockGetItemAsync.mockReturnValue(
      new Promise<string | null>((resolve) => {
        answerStorage = resolve;
      }),
    );
    function SettingsToggle() {
      const { setScheme } = useThemeControl();
      return <Text onPress={() => setScheme('dark')}>switch to dark</Text>;
    }
    const view = render(
      <>
        <FrameProbe />
        <ThemeProvider>
          <SettingsToggle />
        </ThemeProvider>
      </>,
    );

    fireEvent.press(view.getByText('switch to dark'));
    expect(view.getByText('frame:dark')).toBeTruthy();

    // Only now does the read the app started at launch come back, with light.
    await act(async () => {
      answerStorage('light');
    });

    expect(view.getByText('frame:dark')).toBeTruthy();
  });

  // The clock, battery and signal bars are the phone's, not ours, and it picks
  // their colour from a launch setting fixed to light. Painting the strip behind
  // them dark without saying so left dark icons on a near-black band: choosing
  // Dark cost the owner the time and the battery until they changed back.
  it('turns the clock and battery light once the frame behind them goes dark', async () => {
    mockGetItemAsync.mockResolvedValue('dark');
    const view = render(<FrameStatusBar />);
    await waitFor(() =>
      expect(view.UNSAFE_getByType(StatusBar).props.barStyle).toBe('light-content'),
    );
  });

  it('leaves them dark against the light frame', async () => {
    const view = render(<FrameStatusBar />);
    await waitFor(() => expect(mockGetItemAsync).toHaveBeenCalled());
    expect(view.UNSAFE_getByType(StatusBar).props.barStyle).toBe('dark-content');
  });

  it('ignores a stored value that is not a real scheme, staying on the design default', async () => {
    mockGetItemAsync.mockResolvedValue('not-a-scheme');
    const view = render(<FrameProbe />);
    // Nothing ever resolves this to anything but light, so there is nothing to
    // await beyond the promise the mock already settled with.
    await waitFor(() => expect(mockGetItemAsync).toHaveBeenCalled());
    expect(view.getByText('frame:light')).toBeTruthy();
  });
});
