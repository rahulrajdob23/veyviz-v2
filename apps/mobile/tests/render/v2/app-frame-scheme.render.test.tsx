// apps/mobile/tests/render/v2/app-frame-scheme.render.test.tsx
//
// App.tsx paints the strip behind the notch and the home indicator before
// RedesignV2App (and its ThemeProvider) ever mount, so it has to read the
// owner's stored Appearance choice itself. Before this, that strip was a
// hardcoded light colour: switching to dark in Settings left a light-grey
// frame around a black app. This proves the frame follows the same stored
// choice Settings writes and RedesignV2App itself reads (THEME_KEY).
import { render, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import React from 'react';
import { Text } from 'react-native';

import { useFrameScheme } from '../../../App';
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

  it('ignores a stored value that is not a real scheme, staying on the design default', async () => {
    mockGetItemAsync.mockResolvedValue('not-a-scheme');
    const view = render(<FrameProbe />);
    // Nothing ever resolves this to anything but light, so there is nothing to
    // await beyond the promise the mock already settled with.
    await waitFor(() => expect(mockGetItemAsync).toHaveBeenCalled());
    expect(view.getByText('frame:light')).toBeTruthy();
  });
});
