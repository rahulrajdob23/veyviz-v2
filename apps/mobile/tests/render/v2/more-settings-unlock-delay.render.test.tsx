// apps/mobile/tests/render/v2/more-settings-unlock-delay.render.test.tsx
//
// The fingerprint grace chips used to force four equal-width single-line
// choices into one row and shrink their font down to 85% to fit - "Immediately"
// still truncated on a narrow phone, and the shrink fought the owner's own
// text-size setting. This pins that every chip keeps its full, unshrunk label.
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { SettingsScreen } from '../../../src/redesign-v2/more/SettingsScreen';
import {
  UNLOCK_DELAY_OPTIONS,
  unlockDelayLabel,
} from '../../../src/redesign-v2/more/settingsModel';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

function wrap() {
  const services = {
    api: { getPreferences: jest.fn(async () => ({ ok: true, data: { notificationPrefs: {} } })) },
    session: {},
    biometric: { isEnabled: jest.fn(async () => false) },
  };
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <SettingsScreen />
      </ServicesProvider>
    </ThemeProvider>,
  );
}

describe('Settings unlock-delay chips', () => {
  it('renders every grace option with its full label, never shrunk to fit', () => {
    const view = wrap();
    for (const option of UNLOCK_DELAY_OPTIONS) {
      const text = view.getByText(unlockDelayLabel(option));
      expect(text.props.adjustsFontSizeToFit).toBeFalsy();
      expect(text.props.minimumFontScale).toBeUndefined();
    }
  });

  it('lets chips wrap onto more than one line instead of forcing one row', () => {
    const view = wrap();
    const firstLabel = view.getByLabelText(unlockDelayLabel(UNLOCK_DELAY_OPTIONS[0]));
    expect(firstLabel.props.style.flexBasis).toBe('47%');
  });
});
