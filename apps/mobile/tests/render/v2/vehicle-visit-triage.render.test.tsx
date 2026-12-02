import React from 'react';
import { changeAppLanguage } from '../../../src/redesign-v2/i18n/translate';
import { AccessibilityInfo, Modal } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { VehicleVisitDetailScreen } from '../../../src/redesign-v2/insights/VehicleVisitDetailScreen';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

beforeEach(async () => { await changeAppLanguage('en', 'en-US'); });
afterEach(async () => { await changeAppLanguage('en', 'en-US'); });

jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: jest.fn(() => jest.fn()),
  fetch: jest.fn().mockResolvedValue({ isConnected: true, isInternetReachable: true }),
}));

const visit = { id: 'visit-1', plateText: 'KA05 MH 2231', siteId: 'site-1' };

function buildServices(
  result: Record<string, unknown>,
  canTriage = true,
  pendingIntent: Record<string, unknown> | null = null,
) {
  const triage = jest.fn().mockResolvedValue(result);
  const retryPending = jest.fn().mockResolvedValue(result);
  return {
    services: {
      access: { canTriage },
      api: {
        getLnprVisitDetail: jest.fn().mockResolvedValue({ ok: true, data: visit }),
        listSites: jest.fn().mockResolvedValue({ ok: true, data: [] }),
        listZones: jest.fn().mockResolvedValue({ ok: true, data: [] }),
        getCameras: jest.fn().mockResolvedValue({ ok: true, data: [] }),
        getVehicleHistory: jest.fn().mockResolvedValue({ ok: true, data: [] }),
      },
      onOpenAccount: jest.fn(),
      session: { token: 'test' },
      sites: [],
      triageRuntime: {
        pending: jest.fn().mockResolvedValue({ ok: true, intent: pendingIntent }),
        retryPending,
        triage,
      },
    },
    retryPending,
    triage,
  };
}

function tree(services: unknown) {
  return (
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <ScopeProvider>
          <VehicleVisitDetailScreen
            onBack={jest.fn()}
            onOpenEvidence={jest.fn()}
            onOpenRelatedAlert={jest.fn()}
            visitId="visit-1"
          />
        </ScopeProvider>
      </ServicesProvider>
    </ThemeProvider>
  );
}

function wrap(services: unknown) { return render(tree(services)); }

describe('LP10 native vehicle visit triage', () => {
  it('drops an unconfirmed decision during the foreground access check', async () => {
    const { services, triage } = buildServices({ status: 'recorded' });
    const view = wrap(services);
    await waitFor(() => expect(view.getByLabelText('Record visit decision').props.accessibilityState.disabled).toBe(false));
    fireEvent.press(view.getByLabelText('Record visit decision'));
    fireEvent.press(view.getByLabelText('Denied entry'));
    expect(view.getByText('Confirm visit decision')).toBeTruthy();

    view.rerender(tree({ ...services, checkingForegroundAccess: true }));
    expect(view.UNSAFE_queryByType(Modal)).toBeNull();
    view.rerender(tree(services));
    expect(view.queryByText('Confirm visit decision')).toBeNull();
    expect(triage).not.toHaveBeenCalled();
  });

  it('clears denied history and fetches pages one and two in order after losing page three', async () => {
    const { services } = buildServices({ status: 'recorded' });
    services.api.getVehicleHistory
      .mockResolvedValueOnce({
        ok: true, data: [{ id: 'old', cameraName: 'Old gate', direction: 'entry' }],
        meta: { hasMore: true },
      })
      .mockResolvedValueOnce({
        ok: true, data: [{ id: 'older', cameraName: 'Older gate', direction: 'entry' }],
        meta: { hasMore: true },
      })
      .mockResolvedValueOnce({
        ok: false, error: { status: 403, code: 'HTTP_403', message: 'Forbidden', retryable: false },
      })
      .mockResolvedValueOnce({
        ok: true, data: [{ id: 'fresh', cameraName: 'Current gate', direction: 'entry' }],
        meta: { hasMore: true },
      })
      .mockResolvedValueOnce({
        ok: true, data: [{ id: 'fresh-second', cameraName: 'Previous gate', direction: 'entry' }],
        meta: { hasMore: false },
      });
    const view = wrap(services);
    expect(await view.findByText(/Old gate/)).toBeTruthy();
    fireEvent.press(view.getByLabelText('Show older visits'));
    expect(await view.findByText(/Older gate/)).toBeTruthy();
    fireEvent.press(view.getByLabelText('Show older visits'));
    expect(await view.findByLabelText('Retry visit history')).toBeTruthy();
    expect(view.queryByText(/Old gate/)).toBeNull();
    fireEvent.press(view.getByLabelText('Retry visit history'));
    expect(await view.findByText(/Current gate/)).toBeTruthy();
    fireEvent.press(view.getByLabelText('Show older visits'));
    expect(await view.findByText(/Previous gate/)).toBeTruthy();
    expect(services.api.getVehicleHistory.mock.calls.map((call) => call[2].page)).toEqual([1, 2, 3, 1, 2]);
  });

  it('does not expose the decision to an actor without triage access', async () => {
    const { services } = buildServices({ status: 'recorded' }, false);
    const view = wrap(services);

    await waitFor(() => expect(view.getByText('KA05 MH 2231')).toBeTruthy());
    expect(view.queryByLabelText('Record visit decision')).toBeNull();
  });

  it('shows every canonical decision but cancel sends nothing', async () => {
    const nodeHandle = jest.spyOn(require('react-native'), 'findNodeHandle').mockReturnValue(17);
    const focus = jest
      .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
      .mockImplementation(() => undefined);
    const { services, triage } = buildServices({
      status: 'recorded',
      visitId: 'visit-1',
      replayed: false,
      occurredAt: '2026-07-27T21:05:00.000Z',
    });
    const view = wrap(services);

    await waitFor(() =>
      expect(view.getByLabelText('Record visit decision').props.accessibilityState.disabled).toBe(
        false,
      ),
    );
    fireEvent.press(view.getByLabelText('Record visit decision'));
    for (const label of [
      'Denied entry',
      'Authorized once',
      'Authorized by manager',
      'False read',
      'Escalated',
      'Resolved',
    ]) {
      expect(view.getByLabelText(label)).toBeTruthy();
    }
    expect(triage).not.toHaveBeenCalled();
    fireEvent.press(view.getByLabelText('Cancel'));
    expect(triage).not.toHaveBeenCalled();
    await waitFor(() => expect(view.queryByText('Confirm visit decision')).toBeNull());
    await waitFor(() => expect(focus).toHaveBeenCalled());
    focus.mockRestore();
    nodeHandle.mockRestore();
  });

  it.each([
    [
      { status: 'recorded', visitId: 'visit-1', replayed: false, occurredAt: 'now' },
      'Decision recorded.',
    ],
    [{ status: 'forbidden', visitId: 'visit-1' }, 'Permission denied. No decision was confirmed.'],
    [
      { status: 'retryable-error', visitId: 'visit-1' },
      'The decision could not be confirmed. Retry safely when connected.',
    ],
  ])('reports the exact result %#', async (result, message) => {
    const { services, triage } = buildServices(result);
    const view = wrap(services);

    await waitFor(() =>
      expect(view.getByLabelText('Record visit decision').props.accessibilityState.disabled).toBe(
        false,
      ),
    );
    fireEvent.press(view.getByLabelText('Record visit decision'));
    fireEvent.press(view.getByLabelText('Denied entry'));
    fireEvent.changeText(view.getByLabelText('Optional note'), 'Gate operator confirmed');
    const confirm = view.getByLabelText('Confirm decision');
    await act(async () => {
      fireEvent.press(confirm);
      fireEvent.press(confirm);
      await Promise.resolve();
    });

    await waitFor(() => expect(view.getByText(message)).toBeTruthy());
    expect(triage).toHaveBeenCalledTimes(1);
    expect(triage).toHaveBeenCalledWith(services.session, 'visit-1', {
      decision: 'denied_entry',
      note: 'Gate operator confirmed',
    });
  });

  it('retries an exact cold pending decision without asking for a fresh choice', async () => {
    const { services, retryPending, triage } = buildServices(
      { status: 'recorded', visitId: 'visit-1', replayed: true, occurredAt: 'now' },
      true,
      { decision: 'authorized_by_manager', note: 'owner note' },
    );
    const view = wrap(services);

    const retry = await view.findByLabelText('Retry saved decision: Authorized by manager');
    await waitFor(() => expect(retry.props.accessibilityState.disabled).toBe(false));
    expect(view.getByText('A saved decision is pending confirmation.')).toBeTruthy();
    expect(view.queryByText('Confirm visit decision')).toBeNull();
    fireEvent.press(retry);

    await waitFor(() => expect(view.getByText('Decision recorded.')).toBeTruthy());
    expect(retryPending).toHaveBeenCalledWith(services.session, 'visit-1');
    expect(triage).not.toHaveBeenCalled();
  });

  it.each([
    ['denied_entry', 'Denied entry'],
    ['authorized_once', 'Authorized once'],
    ['authorized_by_manager', 'Authorized by manager'],
    ['false_read', 'False read'],
    ['escalated', 'Escalated'],
    ['resolved', 'Resolved'],
  ])('sends %s for the displayed %s choice', async (decision, label) => {
    const { services, triage } = buildServices({
      status: 'recorded',
      visitId: 'visit-1',
      replayed: false,
      occurredAt: 'now',
    });
    const view = wrap(services);

    await waitFor(() =>
      expect(view.getByLabelText('Record visit decision').props.accessibilityState.disabled).toBe(
        false,
      ),
    );
    fireEvent.press(view.getByLabelText('Record visit decision'));
    fireEvent.press(view.getByLabelText(label));
    await act(async () => {
      fireEvent.press(view.getByLabelText('Confirm decision'));
      await Promise.resolve();
    });

    await waitFor(() => expect(view.getByText('Decision recorded.')).toBeTruthy());
    expect(triage).toHaveBeenCalledWith(services.session, 'visit-1', {
      decision,
      note: undefined,
    });
  });
});

it('Arabic triage confirms the original decision code and preserves an operator note', async () => {
  await changeAppLanguage('ar', 'ar-EG');
  const { services, triage } = buildServices({ status: 'recorded', visitId: 'visit-1', replayed: false, occurredAt: 'now' });
  const view = wrap(services);
  const record = await view.findByLabelText('تسجيل قرار الزيارة');
  await waitFor(() => expect(record.props.accessibilityState.disabled).toBe(false));
  fireEvent.press(record);
  expect(view.getByText('تأكيد قرار الزيارة')).toBeTruthy();
  fireEvent.press(view.getByLabelText('مُنع الدخول'));
  fireEvent.changeText(view.getByLabelText('ملاحظة اختيارية'), 'Gate A · تأكيد المشغل');
  fireEvent.press(view.getByLabelText('تأكيد القرار'));
  await waitFor(() => expect(view.getByText('تم تسجيل القرار.')).toBeTruthy());
  expect(triage).toHaveBeenCalledTimes(1);
  expect(triage).toHaveBeenCalledWith(services.session, 'visit-1', { decision: 'denied_entry', note: 'Gate A · تأكيد المشغل' });
});
