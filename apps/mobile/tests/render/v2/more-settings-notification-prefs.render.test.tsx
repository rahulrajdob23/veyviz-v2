// apps/mobile/tests/render/v2/more-settings-notification-prefs.render.test.tsx
//
// The server has stored notification preferences all along and the app's API
// client could already read and write them; nothing on the phone ever did. The
// owner could not turn critical alerts off, stop watchlist plate matches, or
// stop being told while the app is closed.
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { SettingsScreen } from '../../../src/redesign-v2/more/SettingsScreen';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

const serverPrefs = {
  criticalAlerts: true,
  systemUpdates: false,
  lnprHits: true,
  backgroundPush: false,
  defaultCameraQuality: 'sd',
  autoStartLive: true,
};

function wrap(api: Record<string, unknown>) {
  const services = {
    api,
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

describe('the Settings screen notification choices', () => {
  it('shows each choice in the position the server actually holds it', async () => {
    const view = wrap({
      getPreferences: jest.fn(async () => ({ ok: true, data: { notificationPrefs: serverPrefs } })),
      updatePreferences: jest.fn(),
    });

    await waitFor(() => expect(view.getByLabelText('Critical alerts')).toBeTruthy());
    expect(view.getByLabelText('Critical alerts').props.value).toBe(true);
    expect(view.getByLabelText('Camera and system problems').props.value).toBe(false);
    expect(view.getByLabelText('Watchlist plate matches').props.value).toBe(true);
    expect(view.getByLabelText('Tell me while the app is closed').props.value).toBe(false);
  });

  it('never promises that a notification will actually arrive on this phone', async () => {
    const view = wrap({
      getPreferences: jest.fn(async () => ({ ok: true, data: { notificationPrefs: serverPrefs } })),
      updatePreferences: jest.fn(),
    });
    await waitFor(() => expect(view.getByText(/A saved preference does not confirm notification delivery/)).toBeTruthy());
    expect(view.getByText(/Push is not configured in this build/)).toBeTruthy();
    expect(view.getByText(/Your in-app inbox remains available/)).toBeTruthy();
    expect(view.queryByText(/you will receive|notifications will arrive/i)).toBeNull();
  });

  it('saves the one choice that changed, under the name the server stores it by', async () => {
    // A key the server does not recognise is dropped silently, so the switch
    // would move on screen and change nothing at all. The exact patch matters.
    const updatePreferences = jest.fn(async () => ({
      ok: true,
      data: { notificationPrefs: { ...serverPrefs, criticalAlerts: false } },
    }));
    const view = wrap({
      getPreferences: jest.fn(async () => ({ ok: true, data: { notificationPrefs: serverPrefs } })),
      updatePreferences,
    });

    await waitFor(() => expect(view.getByLabelText('Critical alerts')).toBeTruthy());
    fireEvent(view.getByLabelText('Critical alerts'), 'valueChange', false);

    await waitFor(() =>
      expect(updatePreferences).toHaveBeenCalledWith(expect.anything(), {
        notificationPrefs: { criticalAlerts: false },
      }),
    );
    await waitFor(() => expect(view.getByLabelText('Critical alerts').props.value).toBe(false));
    // The other three are untouched - one switch never rewrites the whole set.
    expect(view.getByLabelText('Watchlist plate matches').props.value).toBe(true);
  });

  it('puts the switch back where it was when the save does not go through', async () => {
    const view = wrap({
      getPreferences: jest.fn(async () => ({ ok: true, data: { notificationPrefs: serverPrefs } })),
      updatePreferences: jest.fn(async () => ({
        ok: false,
        error: { code: 'HTTP_503', message: 'Unavailable', retryable: true },
      })),
    });

    await waitFor(() => expect(view.getByLabelText('Critical alerts')).toBeTruthy());
    fireEvent(view.getByLabelText('Critical alerts'), 'valueChange', false);

    // It must not sit at "off" while the account still says on.
    await waitFor(() => expect(view.getByLabelText('Critical alerts').props.value).toBe(true));
  });

  it('draws no switch for a choice the server did not send, rather than guessing one', async () => {
    const view = wrap({
      getPreferences: jest.fn(async () => ({
        ok: true,
        data: { notificationPrefs: { criticalAlerts: true } },
      })),
      updatePreferences: jest.fn(),
    });

    await waitFor(() => expect(view.getByLabelText('Critical alerts')).toBeTruthy());
    expect(view.queryByLabelText('Watchlist plate matches')).toBeNull();
    expect(view.queryByLabelText('Tell me while the app is closed')).toBeNull();
  });

  it('keeps the last confirmed choice after a second save fails, then permits retry', async () => {
    const updatePreferences = jest.fn()
      .mockResolvedValueOnce({ ok: true, data: { notificationPrefs: { ...serverPrefs, criticalAlerts: false } } })
      .mockResolvedValueOnce({ ok: false, error: { code: 'HTTP_503', message: 'Unavailable', retryable: true } })
      .mockResolvedValueOnce({ ok: true, data: { notificationPrefs: serverPrefs } });
    const view = wrap({
      getPreferences: jest.fn(async () => ({ ok: true, data: { notificationPrefs: serverPrefs } })),
      updatePreferences,
    });
    await waitFor(() => expect(view.getByLabelText('Critical alerts').props.value).toBe(true));
    fireEvent(view.getByLabelText('Critical alerts'), 'valueChange', false);
    await waitFor(() => {
      expect(view.getByLabelText('Critical alerts').props.value).toBe(false);
      expect(view.getByLabelText('Critical alerts').props.disabled).toBe(false);
    });
    fireEvent(view.getByLabelText('Critical alerts'), 'valueChange', true);
    await waitFor(() => {
      expect(updatePreferences).toHaveBeenCalledTimes(2);
      expect(view.getByLabelText('Critical alerts').props.value).toBe(false);
      expect(view.getByLabelText('Critical alerts').props.disabled).toBe(false);
    });
    expect(view.getByLabelText('Watchlist plate matches').props.value).toBe(true);
    fireEvent(view.getByLabelText('Critical alerts'), 'valueChange', true);
    await waitFor(() => {
      expect(updatePreferences).toHaveBeenCalledTimes(3);
      expect(view.getByLabelText('Critical alerts').props.value).toBe(true);
      expect(view.getByLabelText('Critical alerts').props.disabled).toBe(false);
    });
    expect(updatePreferences.mock.calls.map((call) => call[1])).toEqual([
      { notificationPrefs: { criticalAlerts: false } },
      { notificationPrefs: { criticalAlerts: true } },
      { notificationPrefs: { criticalAlerts: true } },
    ]);
  });

  it('says so plainly when the choices cannot be loaded at all, with a working Try again', async () => {
    // ResourceBoundary now wraps this section (finding: a bare sentence with no
    // button used to be the whole failure state). A generic server fault gets
    // "Could not load" plus a retry that actually calls the same loader again.
    const getPreferences = jest
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        error: { code: 'HTTP_503', message: 'Unavailable', retryable: true },
      })
      .mockResolvedValueOnce({ ok: true, data: { notificationPrefs: serverPrefs } });
    const view = wrap({ getPreferences, updatePreferences: jest.fn() });

    await waitFor(() => expect(view.getByText('Could not load')).toBeTruthy());
    expect(view.queryByLabelText('Critical alerts')).toBeNull();

    fireEvent.press(view.getByText('Try again'));
    await waitFor(() => expect(view.getByLabelText('Critical alerts')).toBeTruthy());
    expect(getPreferences).toHaveBeenCalledTimes(2);
  });

  it('offers a way back to sign-in, not a dead end, when the session has expired', async () => {
    // The finding this fixes: an expired session used to read as "failed to
    // load" with nothing to press, so the owner was stuck until a force-quit.
    const view = wrap({
      getPreferences: jest.fn(async () => ({
        ok: false,
        error: { code: 'HTTP_401', message: 'Unauthenticated', retryable: false },
      })),
      updatePreferences: jest.fn(),
    });

    await waitFor(() => expect(view.getByText('Sign in again')).toBeTruthy());
    expect(view.getByText('Sign in')).toBeTruthy();
  });
});
