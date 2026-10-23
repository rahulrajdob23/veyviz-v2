import React from 'react';
import { changeAppLanguage } from '../../../src/redesign-v2/i18n/translate';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { VehicleVisitEvidenceScreen } from '../../../src/redesign-v2/insights/VehicleVisitEvidenceScreen';
import { VehicleVisitDetailScreen } from '../../../src/redesign-v2/insights/VehicleVisitDetailScreen';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

beforeEach(async () => { await changeAppLanguage('en', 'en-US'); });
afterEach(async () => { await changeAppLanguage('en', 'en-US'); });

jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: jest.fn(() => jest.fn()),
  fetch: jest.fn().mockResolvedValue({ isConnected: true, isInternetReachable: true }),
}));

const session = { accessToken: 'private-token', tenantId: 'tenant-a', principalId: 'owner-a' };
const plateVisit = {
  id: 'visit-1',
  entrySnapshot: { tag: 'entry', media: { state: 'available' } },
  exitSnapshot: { tag: 'exit', media: { state: 'available' } },
};
const alertVisit = {
  id: 'visit-1',
  relationRefs: { alertRef: 'alert-1', evidence: { state: 'available', alertRef: 'alert-1' } },
};
const alertOwnerOnlyVisit = {
  id: 'visit-1',
  entrySnapshot: { tag: 'entry', media: { state: 'available', owner: 'alerts', ref: 'alert-1' } },
};

function wrap(
  visit: unknown,
  evidenceRuntime: Record<string, unknown>,
  alert: Record<string, unknown> = { id: 'alert-1', hasPreview: true, hasClip: false, occurredAt: '2026-10-13T00:00:00Z' },
  screen: 'evidence' | 'detail' = 'evidence',
) {
  const api = {
    getLnprVisitDetail: jest.fn().mockResolvedValue({ ok: true, data: visit }),
    getAlertDetail: jest.fn().mockResolvedValue({ ok: true, data: {
      alert,
    } }),
    listSites: jest.fn().mockResolvedValue({ ok: true, data: [] }),
    listZones: jest.fn().mockResolvedValue({ ok: true, data: [] }),
    getCameras: jest.fn().mockResolvedValue({ ok: true, data: [] }),
    getVehicleHistory: jest.fn().mockResolvedValue({ ok: true, data: Array.from({ length: 50 }, (_, index) => ({ id: `history-${index}`, occurredAt: '2026-10-13T00:00:00Z' })), meta: { hasMore: true } }),
  };
  const services = {
    api, session, evidenceRuntime,
    names: { camera: new Map(), site: new Map(), zone: new Map() },
    sites: [], onRequestReauth: jest.fn(), onOpenAccount: jest.fn(),
  };
  const view = render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <ScopeProvider>
          {screen === 'detail'
            ? <VehicleVisitDetailScreen visitId="visit-1" onBack={jest.fn()} onOpenEvidence={jest.fn()} onOpenRelatedAlert={jest.fn()} />
            : <VehicleVisitEvidenceScreen visitId="visit-1" onBack={jest.fn()} />}
        </ScopeProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
  return { view, api, services };
}

describe('vehicle visit evidence ownership', () => {
  it('preserves the English configured alert title and independent replay warning for linked alert evidence', async () => {
    const evidenceRuntime = {
      loadPreview: jest.fn().mockResolvedValue({ ok: true, data: { uri: 'file:///private/alert.jpg' } }),
      handleNavigationAway: jest.fn().mockResolvedValue(undefined),
    };
    const { view } = wrap(alertVisit, evidenceRuntime, {
      id: 'alert-1', typeLabel: '  operator_code_01  ', testReplay: true, hasPreview: true, hasClip: false,
    });
    const header = await view.findByRole('header', { name: /operator_code_01/ });
    expect(header.props.children).toBe('TEST REPLAY —   operator_code_01  ');
    expect(view.getByLabelText('TEST REPLAY')).toBeTruthy();
  });

  it.each([
    { visit: plateVisit, marker: 'View evidence' },
    { visit: { id: 'visit-1', entrySnapshot: { tag: 'entry', media: { state: 'missing' } } }, marker: 'No evidence is available for this visit.' },
  ])('shows $marker before a full page of visit history', async ({ visit, marker }) => {
    const evidenceRuntime = { loadPreview: jest.fn(), loadVisitSnapshot: jest.fn(), handleNavigationAway: jest.fn() };
    const { view } = wrap(visit, evidenceRuntime, undefined, 'detail');
    await view.findByText(marker);
    expect(view.getByText('Visit history')).toBeTruthy();
    expect(view.getAllByText('Direction unknown · —')).toHaveLength(50);
    const tree = JSON.stringify(view.toJSON());
    expect(tree.indexOf(marker)).toBeLessThan(tree.indexOf('Visit history'));
    expect(evidenceRuntime.loadPreview).not.toHaveBeenCalled();
    expect(evidenceRuntime.loadVisitSnapshot).not.toHaveBeenCalled();
  });

  it('opens both available plate captures by the fixed visit identity and kind', async () => {
    const evidenceRuntime = {
      loadVisitSnapshot: jest.fn(({ kind }) => Promise.resolve({ ok: true, data: { uri: `file:///private/${kind}.jpg` } })),
      handleNavigationAway: jest.fn().mockResolvedValue(undefined),
    };
    const { view, api } = wrap(plateVisit, evidenceRuntime);
    await waitFor(() => expect(view.getByLabelText('Entry visit capture')).toBeTruthy());
    fireEvent.press(view.getByText('Exit capture'));
    await waitFor(() => expect(view.getByLabelText('Exit visit capture')).toBeTruthy());
    expect(evidenceRuntime.loadVisitSnapshot).toHaveBeenNthCalledWith(1, {
      session, visitId: 'visit-1', kind: 'entry',
    });
    expect(evidenceRuntime.loadVisitSnapshot).toHaveBeenNthCalledWith(2, {
      session, visitId: 'visit-1', kind: 'exit',
    });
    expect(api.getAlertDetail).not.toHaveBeenCalled();
  });

  it('uses the linked alert identity only for alert-owned evidence', async () => {
    const evidenceRuntime = {
      loadPreview: jest.fn().mockResolvedValue({ ok: true, data: { uri: 'file:///private/alert.jpg' } }),
      loadVisitSnapshot: jest.fn(),
      handleNavigationAway: jest.fn().mockResolvedValue(undefined),
    };
    const { api } = wrap(alertVisit, evidenceRuntime);
    await waitFor(() => expect(evidenceRuntime.loadPreview).toHaveBeenCalledWith({
      session, alertId: 'alert-1',
    }));
    expect(api.getAlertDetail).toHaveBeenCalledWith(session, 'alert-1');
    expect(evidenceRuntime.loadVisitSnapshot).not.toHaveBeenCalled();
  });

  it('opens a clip-only linked alert without claiming a still or using the visit id', async () => {
    const evidenceRuntime = {
      loadPreview: jest.fn(),
      prepareClipPlayback: jest.fn().mockResolvedValue({ ok: false, error: {
        code: 'MOBILE_MEDIA_UNAVAILABLE', message: 'No video evidence is available.', retryable: false,
      } }),
      loadVisitSnapshot: jest.fn(),
      handleNavigationAway: jest.fn().mockResolvedValue(undefined),
    };
    wrap(alertVisit, evidenceRuntime, { id: 'alert-1', hasPreview: false, hasClip: true });
    await waitFor(() => expect(evidenceRuntime.prepareClipPlayback).toHaveBeenCalledWith({
      session, alertId: 'alert-1',
    }));
    expect(evidenceRuntime.loadPreview).not.toHaveBeenCalled();
    expect(evidenceRuntime.loadVisitSnapshot).not.toHaveBeenCalled();
  });

  it('uses an alerts-owned snapshot ref over a different related alert', async () => {
    const evidenceRuntime = {
      loadPreview: jest.fn().mockResolvedValue({ ok: true, data: { uri: 'file:///private/alert.jpg' } }),
      loadVisitSnapshot: jest.fn(),
      handleNavigationAway: jest.fn().mockResolvedValue(undefined),
    };
    const visit = { ...alertOwnerOnlyVisit, relationRefs: { alertRef: 'related-alert-2' } };
    const { api } = wrap(visit, evidenceRuntime);
    await waitFor(() => expect(evidenceRuntime.loadPreview).toHaveBeenCalledWith({
      session, alertId: 'alert-1',
    }));
    expect(api.getAlertDetail).toHaveBeenCalledWith(session, 'alert-1');
    expect(evidenceRuntime.loadVisitSnapshot).not.toHaveBeenCalled();
  });

  it('accepts an alerts-owned owner/ref-only snapshot', async () => {
    const evidenceRuntime = {
      loadPreview: jest.fn().mockResolvedValue({ ok: true, data: { uri: 'file:///private/alert.jpg' } }),
      loadVisitSnapshot: jest.fn(),
      handleNavigationAway: jest.fn().mockResolvedValue(undefined),
    };
    const { api } = wrap(alertOwnerOnlyVisit, evidenceRuntime);
    await waitFor(() => expect(api.getAlertDetail).toHaveBeenCalledWith(session, 'alert-1'));
    expect(evidenceRuntime.loadVisitSnapshot).not.toHaveBeenCalled();
  });

  it('does not misroute a recordings-owned snapshot to the plate media proxy', async () => {
    const evidenceRuntime = { loadVisitSnapshot: jest.fn(), loadPreview: jest.fn(), handleNavigationAway: jest.fn() };
    const visit = {
      id: 'visit-1',
      entrySnapshot: { tag: 'entry', media: { state: 'available', owner: 'recordings', ref: 'recording-1' } },
    };
    const { view, api } = wrap(visit, evidenceRuntime);
    await waitFor(() => expect(view.getByText('No evidence available')).toBeTruthy());
    expect(api.getAlertDetail).not.toHaveBeenCalled();
    expect(evidenceRuntime.loadVisitSnapshot).not.toHaveBeenCalled();
  });

  it('shows denial without rendering a rejected plate snapshot', async () => {
    const evidenceRuntime = {
      loadVisitSnapshot: jest.fn().mockResolvedValue({ ok: false, error: {
        code: 'MOBILE_PERMISSION_DENIED', message: 'You no longer have access to this evidence.', retryable: false,
      } }),
      handleNavigationAway: jest.fn().mockResolvedValue(undefined),
    };
    const { view } = wrap(plateVisit, evidenceRuntime);
    await waitFor(() => expect(view.getByText('Evidence restricted')).toBeTruthy());
    expect(view.queryByLabelText('Entry visit capture')).toBeNull();
  });

  it('does not request media when the visit has no available capture or alert owner', async () => {
    const evidenceRuntime = { loadVisitSnapshot: jest.fn(), loadPreview: jest.fn(), handleNavigationAway: jest.fn() };
    const { view, api } = wrap({ id: 'visit-1', entrySnapshot: { tag: 'entry', media: { state: 'missing' } } }, evidenceRuntime);
    await waitFor(() => expect(view.getByText('No evidence available')).toBeTruthy());
    expect(evidenceRuntime.loadVisitSnapshot).not.toHaveBeenCalled();
    expect(evidenceRuntime.loadPreview).not.toHaveBeenCalled();
    expect(api.getAlertDetail).not.toHaveBeenCalled();
  });

  it('honors a newly restricted visit even if an old capture field still says available', async () => {
    const evidenceRuntime = { loadVisitSnapshot: jest.fn(), loadPreview: jest.fn(), handleNavigationAway: jest.fn() };
    const visit = { ...plateVisit, relationRefs: { evidence: { state: 'restricted' } } };
    const { view } = wrap(visit, evidenceRuntime);
    await waitFor(() => expect(view.getByText('Evidence is restricted for your current role or camera scope.')).toBeTruthy());
    expect(evidenceRuntime.loadVisitSnapshot).not.toHaveBeenCalled();
  });

  it('offers the existing sign-in action when the snapshot request expires', async () => {
    const evidenceRuntime = {
      loadVisitSnapshot: jest.fn().mockResolvedValue({ ok: false, error: {
        code: 'MOBILE_SESSION_EXPIRED', message: 'Your session expired. Sign in again.', retryable: false,
      } }),
      handleNavigationAway: jest.fn().mockResolvedValue(undefined),
    };
    const { view, services } = wrap(plateVisit, evidenceRuntime);
    await waitFor(() => expect(view.getByText('Sign in again')).toBeTruthy());
    fireEvent.press(view.getByText('Sign in'));
    expect(services.onRequestReauth).toHaveBeenCalledTimes(1);
  });
});

it('Arabic capture controls retain entry/exit identity and localize restricted evidence', async () => {
  await changeAppLanguage('ar', 'ar-EG');
  const evidenceRuntime = {
    loadVisitSnapshot: jest.fn(({ kind }) => Promise.resolve(kind === 'entry'
      ? { ok: true, data: { uri: 'file:///private/entry.jpg' } }
      : { ok: false, error: { code: 'MOBILE_PERMISSION_DENIED', message: 'Untranslated upstream detail', retryable: false } })),
    handleNavigationAway: jest.fn().mockResolvedValue(undefined),
  };
  const { view } = wrap(plateVisit, evidenceRuntime);
  await view.findByLabelText('لقطة دخول المركبة');
  fireEvent.press(view.getByText('لقطة الخروج'));
  await view.findByText('الأدلة مقيدة');
  expect(view.getByText('الأدلة مقيدة بحسب دورك الحالي أو نطاق الكاميرات.')).toBeTruthy();
  expect(view.queryByText('Untranslated upstream detail')).toBeNull();
  expect(evidenceRuntime.loadVisitSnapshot).toHaveBeenNthCalledWith(2, { session, visitId: 'visit-1', kind: 'exit' });
});
