// apps/mobile/tests/render/v2/alerts-acknowledge.render.test.tsx
//
// Acknowledging is how the triage queue is actually worked, and v2 shipped with
// the action wired to nothing: the runtime was built and handed to every screen
// and never called. These assert what the owner sees when they clear an alert,
// and what they are told when it does not clear.
import React from 'react';
import { Alert } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  addEventListener: () => () => undefined,
  fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }),
}));

import { AlertDetailScreen } from '../../../src/redesign-v2/alerts/AlertDetailScreen';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

function apiResult<T>(data: T) {
  return Promise.resolve({ ok: true as const, data, meta: {} });
}

const names = {
  camera: new Map([['camera-1', 'Main Gate']]),
  site: new Map([['site-1', 'HQ']]),
  zone: new Map([['zone-1', 'Loading Bay']]),
};

// The row shape the wire sends, with a status from the real vocabulary -
// new | ack | closed. There is no "open".
const NEW_ALERT = {
  id: 'alert-1',
  title: 'Perimeter breach',
  severity: 'critical',
  status: 'new',
  cameraId: 'camera-1',
  siteId: 'site-1',
  zoneId: 'zone-1',
  occurredAt: '2026-07-26T11:00:00.000Z',
  hasPreview: false,
  hasClip: false,
};

const ACKNOWLEDGED = {
  status: 'acknowledged',
  alertId: 'alert-1',
  terminalStatus: 'acknowledged',
};

function buildServices(
  alert: Record<string, unknown>,
  result: Record<string, unknown> = ACKNOWLEDGED,
  confirmation: Record<string, unknown> = ACKNOWLEDGED,
) {
  return {
    api: {
      getAlertDetail: jest.fn(() =>
        apiResult({ alert, evidence: { previewPath: '', clipPath: '', downloadPath: '' } }),
      ),
    },
    session: { accessToken: 'token', tenantId: 'tenant-a', principalId: 'principal-a' },
    names,
    sites: [],
    onOpenAccount: jest.fn(),
    onRequestReauth: jest.fn(() => Promise.resolve(false)),
    acknowledgement: {
      acknowledge: jest.fn(() => Promise.resolve(result)),
      confirmTerminalReceipt: jest.fn(() => Promise.resolve(confirmation)),
    },
    evidenceRuntime: { loadPreview: jest.fn(), prepareClipPlayback: jest.fn() },
  };
}

function wrap(services: unknown) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={['live']}>
          <ScopeProvider>
            <AlertDetailScreen
              navigation={{ goBack: jest.fn() }}
              route={{ params: { alertId: 'alert-1' } }}
            />
          </ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
}

// The confirmation is a native dialog, so the only way to press its
// "Acknowledge" is to take the button the screen handed the dialog and call it.
async function confirmDialog(spy: jest.SpyInstance) {
  const buttons = spy.mock.calls[0][2] as Array<{ text: string; onPress?: () => void }>;
  await act(async () => {
    buttons.find((button) => button.text === 'Acknowledge')?.onPress?.();
    await Promise.resolve();
  });
}

describe('acknowledging an alert', () => {
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });

  afterEach(() => alertSpy.mockRestore());

  it('confirms first, then reads back as acknowledged', async () => {
    const services = buildServices(NEW_ALERT);
    const view = wrap(services);

    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Acknowledge'));

    // Recorded and not undoable, so the owner is asked before anything is sent.
    expect(alertSpy).toHaveBeenCalledWith(
      'Acknowledge alert?',
      'Confirm that this alert has been reviewed. This action is recorded.',
      expect.anything(),
    );
    expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled();

    await confirmDialog(alertSpy);

    await waitFor(() => expect(view.getByText('Alert acknowledged.')).toBeTruthy());
    expect(view.getByText('Acknowledged')).toBeTruthy();
    expect(view.queryByLabelText('Acknowledge')).toBeNull();
  });

  it('sends nothing when the owner backs out of the confirmation', async () => {
    const services = buildServices(NEW_ALERT);
    const view = wrap(services);

    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Acknowledge'));

    expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled();
    expect(view.getByLabelText('Acknowledge')).toBeTruthy();
  });

  it('says plainly why an alert did not clear, and offers the action again', async () => {
    const services = buildServices(NEW_ALERT, {
      status: 'forbidden',
      alertId: 'alert-1',
      code: 'MOBILE_FORBIDDEN',
    });
    const view = wrap(services);

    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Acknowledge'));
    await confirmDialog(alertSpy);

    await waitFor(() =>
      expect(
        view.getByText('You no longer have permission to acknowledge this alert.'),
      ).toBeTruthy(),
    );
    // The optimistic "Acknowledged" is taken back: nothing was cleared.
    expect(view.queryByText('Alert acknowledged.')).toBeNull();
    expect(view.getByLabelText('Acknowledge')).toBeTruthy();
  });

  it('never claims an alert was cleared when nothing has confirmed it', async () => {
    const services = buildServices(
      NEW_ALERT,
      { status: 'pending-confirmation', alertId: 'alert-1' },
      { status: 'pending-confirmation', alertId: 'alert-1' },
    );
    const view = wrap(services);

    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Acknowledge'));
    await confirmDialog(alertSpy);

    await waitFor(() =>
      expect(view.getByText('Acknowledgement sent. It is not confirmed yet.')).toBeTruthy(),
    );
    expect(view.queryByText('Alert acknowledged.')).toBeNull();
  });

  it('does not offer the action on an alert that has already been dealt with', async () => {
    const services = buildServices({ ...NEW_ALERT, status: 'ack' });
    const view = wrap(services);

    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    expect(view.getByText('Acknowledged')).toBeTruthy();
    expect(view.queryByLabelText('Acknowledge')).toBeNull();
  });
});
