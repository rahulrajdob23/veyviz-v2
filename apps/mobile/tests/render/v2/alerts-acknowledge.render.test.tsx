// apps/mobile/tests/render/v2/alerts-acknowledge.render.test.tsx
//
// Acknowledging is how the triage queue is actually worked, and v2 shipped with
// the action wired to nothing: the runtime was built and handed to every screen
// and never called. These assert what the owner sees when they clear an alert,
// and what they are told when it does not clear.
import React from 'react';
import { Alert, AppState, type AppStateStatus } from 'react-native';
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
import { resolveAccess } from '../../../src/redesign-v2/state/accessResolution';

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
    access: resolveAccess({ permissions: ['alerts.alerts.read', 'alerts.alerts.write'] }),
    names,
    sites: [],
    onOpenAccount: jest.fn(),
    onRequestReauth: jest.fn(() => Promise.resolve(false)),
    acknowledgement: {
      pending: jest.fn(() => Promise.resolve({ ok: true, intent: null as { note?: string } | null })),
      acknowledge: jest.fn(() => Promise.resolve(result)),
      confirmTerminalReceipt: jest.fn(() => Promise.resolve(confirmation)),
    },
    evidenceRuntime: { loadPreview: jest.fn(), prepareClipPlayback: jest.fn() },
  };
}

function tree(services: unknown) {
  return (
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
    </ThemeProvider>
  );
}

function wrap(services: unknown) {
  return render(tree(services));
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

  it('holds alert detail and saved acknowledgements until foreground access is validated', async () => {
    const services = buildServices(NEW_ALERT);
    const view = wrap({ ...services, checkingForegroundAccess: true });
    expect(services.api.getAlertDetail).not.toHaveBeenCalled();
    expect(services.acknowledgement.pending).not.toHaveBeenCalled();
    expect(view.queryByText('Perimeter breach')).toBeNull();

    view.rerender(tree({ ...services, checkingForegroundAccess: false }));
    await view.findByText('Perimeter breach');
    expect(services.api.getAlertDetail).toHaveBeenCalledWith(services.session, 'alert-1');
    expect(services.acknowledgement.pending).toHaveBeenCalledWith(services.session, 'alert-1');
  });

  it('requires a new confirmation after the app backgrounds and returns', async () => {
    const listeners: Array<(state: AppStateStatus) => void> = [];
    const subscribe = AppState.addEventListener;
    AppState.addEventListener = (event, listener) => {
      if (event === 'change') listeners.push(listener);
      return { remove: jest.fn() };
    };
    try {
      const services = buildServices(NEW_ALERT);
      const view = wrap(services);
      await waitFor(() => expect(view.getByLabelText('Acknowledge').props.accessibilityState.disabled).toBe(false));
      fireEvent.press(view.getByLabelText('Acknowledge'));
      expect(alertSpy).toHaveBeenCalledTimes(1);
      act(() => { listeners.forEach(listener => listener('background')); });
      act(() => { listeners.forEach(listener => listener('active')); });
      await confirmDialog(alertSpy);
      expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled();

      alertSpy.mockClear();
      await waitFor(() => expect(view.getByLabelText('Acknowledge').props.accessibilityState.disabled).toBe(false));
      fireEvent.press(view.getByLabelText('Acknowledge'));
      await confirmDialog(alertSpy);
      expect(services.acknowledgement.acknowledge).toHaveBeenCalledTimes(1);
    } finally {
      AppState.addEventListener = subscribe;
    }
  });

  it('invalidates a confirmation when the saved-intent check starts again in the same session', async () => {
    const services = buildServices(NEW_ALERT);
    const view = wrap(services);
    await waitFor(() => expect(view.getByLabelText('Acknowledge').props.accessibilityState.disabled).toBe(false));
    fireEvent.press(view.getByLabelText('Acknowledge'));
    expect(alertSpy).toHaveBeenCalledTimes(1);

    let finish!: (value: { ok: boolean; intent: null }) => void;
    const pending = jest.fn(() => new Promise<{ ok: boolean; intent: null }>(resolve => { finish = resolve; }));
    view.rerender(tree({ ...services, acknowledgement: { ...services.acknowledgement, pending } }));
    await waitFor(() => expect(pending).toHaveBeenCalledTimes(1));
    await confirmDialog(alertSpy);
    expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled();
    await act(async () => { finish({ ok: true, intent: null }); });
    await confirmDialog(alertSpy);
    expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled();
  });

  it('cold reopen shows the authenticated saved note locked and sends only that retry note', async () => {
    const services = buildServices(NEW_ALERT);
    services.acknowledgement.pending.mockResolvedValue({ ok: true, intent: { note: 'Original pending note' } });
    const view = wrap(services);
    await view.findByText('Saved acknowledgement is waiting. Retry uses this original note.');
    const field = view.getByLabelText('Acknowledgement note (optional)');
    expect(field.props.value).toBe('Original pending note');
    expect(field.props.editable).toBe(false);
    fireEvent.changeText(field, 'Fake replacement note');
    expect(view.getByLabelText('Acknowledgement note (optional)').props.value).toBe('Original pending note');
    fireEvent.press(view.getByLabelText('Acknowledge'));
    await confirmDialog(alertSpy);
    expect(services.acknowledgement.pending).toHaveBeenCalledWith(services.session, 'alert-1');
    expect(services.acknowledgement.acknowledge).toHaveBeenCalledTimes(1);
    expect(services.acknowledgement.acknowledge).toHaveBeenLastCalledWith(services.session, 'alert-1', { note: 'Original pending note' });
  });

  it('token renewal rereads the saved intent and never enables replacement of its note', async () => {
    const services = buildServices(NEW_ALERT);
    const saved = { ok: true, intent: { note: 'Before renewal note' } };
    services.acknowledgement.pending.mockResolvedValue(saved);
    const view = wrap(services);
    await view.findByText('Saved acknowledgement is waiting. Retry uses this original note.');
    const renewed = { ...services, session: { ...services.session, accessToken: 'renewed' } };
    view.rerender(tree(renewed));
    // The detail itself can be loading on renewal; absence also prevents editing.
    expect(view.queryByLabelText('Acknowledgement note (optional)')?.props.editable ?? false).toBe(false);
    await waitFor(() => {
      expect(services.acknowledgement.pending).toHaveBeenLastCalledWith(renewed.session, 'alert-1');
      expect(view.getByLabelText('Acknowledgement note (optional)').props.value).toBe('Before renewal note');
      expect(view.getByLabelText('Acknowledgement note (optional)').props.editable).toBe(false);
    });
    fireEvent.press(view.getByLabelText('Acknowledge'));
    await confirmDialog(alertSpy);
    expect(services.acknowledgement.acknowledge).toHaveBeenLastCalledWith(renewed.session, 'alert-1', { note: 'Before renewal note' });
  });

  it('a failed saved-intent read blocks writing until its explicit check retry succeeds', async () => {
    const services = buildServices(NEW_ALERT);
    services.acknowledgement.pending.mockResolvedValue({ ok: false, intent: null });
    const view = wrap(services);
    await view.findByText('Saved acknowledgement could not be checked.');
    expect(view.getByLabelText('Acknowledgement note (optional)').props.editable).toBe(false);
    fireEvent.press(view.getByLabelText('Acknowledge'));
    expect(alertSpy).not.toHaveBeenCalled();
    expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled();
    const attempts = services.acknowledgement.pending.mock.calls.length;
    services.acknowledgement.pending.mockResolvedValue({ ok: true, intent: null });
    fireEvent.press(view.getByLabelText('Check saved acknowledgement'));
    await waitFor(() => expect(view.getByLabelText('Acknowledgement note (optional)').props.editable).toBe(true));
    expect(services.acknowledgement.pending).toHaveBeenCalledTimes(attempts + 1);
  });

  it('a late pending-note read cannot leak into a replacement actor', async () => {
    const services = buildServices(NEW_ALERT);
    let finish!: (value: { ok: boolean; intent: { note?: string } | null }) => void;
    services.acknowledgement.pending.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = wrap(services);
    await waitFor(() => expect(services.acknowledgement.pending).toHaveBeenCalledTimes(1));
    const replacement = { ...services, session: { accessToken: 'replacement', tenantId: 'tenant-b', principalId: 'principal-b' } };
    view.rerender(tree(replacement));
    await waitFor(() => expect(services.acknowledgement.pending).toHaveBeenLastCalledWith(replacement.session, 'alert-1'));
    await act(async () => { finish({ ok: true, intent: { note: 'Old actor note' } }); });
    await waitFor(() => expect(view.getByLabelText('Acknowledgement note (optional)').props.value).toBe(''));
    expect(view.queryByText('Saved acknowledgement is waiting. Retry uses this original note.')).toBeNull();
  });

  it('cancels a note without writing, then sends one acknowledgement with the confirmed note', async () => {
    const services = buildServices(NEW_ALERT);
    const view = wrap(services);
    const field = await view.findByLabelText('Acknowledgement note (optional)');
    fireEvent.changeText(field, '  Gate checked; no intrusion.  ');
    fireEvent.press(view.getByLabelText('Acknowledge'));
    const cancelled = alertSpy.mock.calls[0][2] as Array<{ text: string; onPress?: () => void }>;
    await act(async () => { cancelled.find(button => button.text === 'Cancel')?.onPress?.(); });
    expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled();
    expect(view.getByLabelText('Acknowledgement note (optional)').props.editable).toBe(true);
    alertSpy.mockClear();
    fireEvent.press(view.getByLabelText('Acknowledge'));
    await confirmDialog(alertSpy);
    await view.findByText('Alert acknowledged.');
    expect(services.acknowledgement.acknowledge).toHaveBeenCalledTimes(1);
    expect(services.acknowledgement.acknowledge).toHaveBeenLastCalledWith(services.session, 'alert-1', { note: 'Gate checked; no intrusion.' });
  });

  it('keeps the confirmed note unchanged through failed acknowledgement and retry', async () => {
    const services = buildServices(NEW_ALERT);
    services.acknowledgement.acknowledge.mockResolvedValueOnce({ status: 'retryable-error', alertId: 'alert-1' });
    const view = wrap(services);
    fireEvent.changeText(await view.findByLabelText('Acknowledgement note (optional)'), 'Reviewed at the gate');
    fireEvent.press(view.getByLabelText('Acknowledge'));
    await confirmDialog(alertSpy);
    await view.findByText('The acknowledgement could not be confirmed. Retry safely when connected.');
    const field = view.getByLabelText('Acknowledgement note (optional)');
    expect(field.props.editable).toBe(false);
    fireEvent.changeText(field, 'Changed after submission');
    expect(view.getByLabelText('Acknowledgement note (optional)').props.value).toBe('Reviewed at the gate');
    alertSpy.mockClear();
    fireEvent.press(view.getByLabelText('Acknowledge'));
    await confirmDialog(alertSpy);
    await view.findByText('Alert acknowledged.');
    expect(services.acknowledgement.acknowledge).toHaveBeenCalledTimes(2);
    for (const call of services.acknowledgement.acknowledge.mock.calls) {
      expect(call).toEqual([services.session, 'alert-1', { note: 'Reviewed at the gate' }]);
    }
  });

  it('clears the note for a replacement actor and rejects the old note confirmation', async () => {
    const services = buildServices(NEW_ALERT);
    const view = wrap(services);
    fireEvent.changeText(await view.findByLabelText('Acknowledgement note (optional)'), 'Actor A private note');
    fireEvent.press(view.getByLabelText('Acknowledge'));
    const replacement = { ...services, session: { accessToken: 'replacement', tenantId: 'tenant-b', principalId: 'principal-b' } };
    view.rerender(tree(replacement));
    await waitFor(() => expect(view.getByLabelText('Acknowledgement note (optional)').props.value).toBe(''));
    await confirmDialog(alertSpy);
    expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled();
    alertSpy.mockClear();
    fireEvent.press(view.getByLabelText('Acknowledge'));
    await confirmDialog(alertSpy);
    expect(services.acknowledgement.acknowledge).toHaveBeenCalledTimes(1);
    expect(services.acknowledgement.acknowledge).toHaveBeenLastCalledWith(replacement.session, 'alert-1');
  });

  it('keeps a read-only alert readable without opening confirmation or sending a write', async () => {
    const services = buildServices(NEW_ALERT);
    services.access = resolveAccess({ permissions: ['alerts.alerts.read'] });
    const view = wrap(services);
    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    expect(view.getByRole('button', { name: 'Acknowledge' }).props.accessibilityState.disabled).toBe(true);
    expect(view.queryByLabelText('Acknowledgement note (optional)')).toBeNull();
    fireEvent.press(view.getByLabelText('Acknowledge'));
    expect(alertSpy).not.toHaveBeenCalled();
    expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled();
  });

  it('does not send an old confirmation after write permission is revoked', async () => {
    const services = buildServices(NEW_ALERT);
    const view = wrap(services);
    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Acknowledge'));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    view.rerender(tree({ ...services, access: resolveAccess({ permissions: ['alerts.alerts.read'] }) }));
    await confirmDialog(alertSpy);
    expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled();
  });

  it('does not send an old confirmation after leaving the alert', async () => {
    const services = buildServices(NEW_ALERT);
    const view = wrap(services);
    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Acknowledge'));
    view.unmount();
    await confirmDialog(alertSpy);
    expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled();
  });

  it('does not send an old confirmation under a replacement session', async () => {
    const services = buildServices(NEW_ALERT);
    const view = wrap(services);
    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Acknowledge'));
    view.rerender(tree({
      ...services,
      session: { accessToken: 'replacement', tenantId: 'tenant-b', principalId: 'principal-b' },
    }));
    await confirmDialog(alertSpy);
    expect(services.acknowledgement.acknowledge).not.toHaveBeenCalled();
  });

  it('does not reauthenticate a replacement session after an old in-flight acknowledgement expires', async () => {
    const services = buildServices(NEW_ALERT);
    let finish!: (result: Record<string, unknown>) => void;
    services.acknowledgement.acknowledge.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const view = wrap(services);
    await waitFor(() => expect(view.getByText('Perimeter breach')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Acknowledge'));
    await confirmDialog(alertSpy);
    expect(services.acknowledgement.acknowledge).toHaveBeenCalledTimes(1);
    view.rerender(tree({
      ...services,
      session: { accessToken: 'replacement', tenantId: 'tenant-b', principalId: 'principal-b' },
    }));
    await act(async () => { finish({ status: 'unauthorized', alertId: 'alert-1' }); });
    expect(services.onRequestReauth).not.toHaveBeenCalled();
    expect(view.queryByText('Your session ended. Sign in again to acknowledge this alert.')).toBeNull();
    expect(view.getByRole('button', { name: 'Acknowledge' }).props.accessibilityState.disabled).toBe(false);
  });

  it('does not confirm an old pending receipt after its authority changes during the detail read', async () => {
    const services = buildServices(NEW_ALERT);
    let finish!: (result: { ok: true; data: { alert: typeof NEW_ALERT; evidence: { previewPath: string; clipPath: string; downloadPath: string } }; meta: object }) => void;
    services.acknowledgement.acknowledge.mockImplementationOnce(async () => {
      services.api.getAlertDetail.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      return { status: 'pending-confirmation', alertId: 'alert-1' };
    });
    const view = wrap(services);
    await view.findByText('Perimeter breach');
    await waitFor(() => expect(view.getByLabelText('Acknowledge').props.accessibilityState.disabled).toBe(false));
    fireEvent.press(view.getByLabelText('Acknowledge'));
    await confirmDialog(alertSpy);
    await waitFor(() => expect(finish).toEqual(expect.any(Function)));
    view.rerender(tree({
      ...services,
      session: { accessToken: 'replacement', tenantId: 'tenant-b', principalId: 'principal-b' },
    }));
    await act(async () => { finish({
      ok: true, data: { alert: NEW_ALERT, evidence: { previewPath: '', clipPath: '', downloadPath: '' } }, meta: {},
    }); });
    expect(services.acknowledgement.confirmTerminalReceipt).not.toHaveBeenCalled();
    expect(view.queryByText('Acknowledgement sent. It is not confirmed yet.')).toBeNull();
  });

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
