// apps/mobile/tests/render/v2/plates-vehicle-visit-detail.render.test.tsx
import React from 'react';
import { render, waitFor } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { VehicleVisitDetailScreen } from '../../../src/redesign-v2/insights/VehicleVisitDetailScreen';

jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: jest.fn(() => jest.fn()),
  fetch: jest.fn().mockResolvedValue({ isConnected: true, isInternetReachable: true }),
}));

// A visit whose snapshot is owned by an alert. That is the only shape the phone
// can reach a real photo for today - the LNPR payload itself carries a media
// state and an opaque owner reference, never a URL.
const linkedVisit = {
  id: 'visit-1',
  plateText: 'KA05 MH 2231',
  siteId: 'site-1',
  relationRefs: { alertRef: 'alert-1', evidence: { state: 'available', alertRef: 'alert-1' } },
};

const unlinkedVisit = { id: 'visit-1', plateText: 'KA05 MH 2231', siteId: 'site-1' };

function makeServices(visit: unknown, loadPreview: jest.Mock) {
  return {
    sites: [],
    onOpenAccount: jest.fn(),
    session: { token: 'test' },
    evidenceRuntime: { loadPreview },
    api: {
      getLnprVisitDetail: jest.fn().mockResolvedValue({ ok: true, data: visit }),
      listSites: jest.fn().mockResolvedValue({ ok: true, data: [] }),
      listZones: jest.fn().mockResolvedValue({ ok: true, data: [] }),
      getCameras: jest.fn().mockResolvedValue({ ok: true, data: [] }),
      getVehicleHistory: jest.fn().mockResolvedValue({ ok: true, data: [] }),
    },
  };
}

const wrap = (services: unknown) =>
  render(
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
    </ThemeProvider>,
  );

describe('v2 VehicleVisitDetailScreen photo (F6)', () => {
  it('shows the photo of the visit once the owner check passes', async () => {
    const loadPreview = jest
      .fn()
      .mockResolvedValue({ ok: true, data: { uri: 'file:///private/evidence/still.jpg' } });
    const view = wrap(makeServices(linkedVisit, loadPreview));

    await waitFor(() => expect(view.getByLabelText('Photo of this vehicle visit')).toBeTruthy());
    expect(view.getByText('KA05 MH 2231')).toBeTruthy();
  });

  it('says the photo could not be loaded rather than leaving a broken frame', async () => {
    const loadPreview = jest.fn().mockResolvedValue({
      ok: false,
      error: { code: 'MOBILE_PERMISSION_DENIED', message: 'denied', retryable: false },
    });
    const view = wrap(makeServices(linkedVisit, loadPreview));

    await waitFor(() =>
      expect(view.getByText('The photo for this visit could not be loaded.')).toBeTruthy(),
    );
    expect(view.queryByLabelText('Photo of this vehicle visit')).toBeNull();
    // The rest of the screen still works - a refused photo is not a dead screen.
    expect(view.getByText('KA05 MH 2231')).toBeTruthy();
    expect(view.getByText('Visit history')).toBeTruthy();
  });

  it('never mentions an alert when explaining a missing plate photo', async () => {
    const loadPreview = jest.fn().mockRejectedValue(new Error('network'));
    const view = wrap(makeServices(linkedVisit, loadPreview));

    await waitFor(() =>
      expect(view.getByText('The photo for this visit could not be loaded.')).toBeTruthy(),
    );
    expect(view.queryByText(/[Aa]lert evidence/)).toBeNull();
  });

  it('asks for nothing and claims nothing when no photo is reachable at all', async () => {
    const loadPreview = jest.fn();
    const view = wrap(makeServices(unlinkedVisit, loadPreview));

    await waitFor(() => expect(view.getByText('KA05 MH 2231')).toBeTruthy());
    expect(view.queryByLabelText('Photo of this vehicle visit')).toBeNull();
    expect(view.queryByText('The photo for this visit could not be loaded.')).toBeNull();
    // No linked alert means no endpoint can answer, so nothing is attempted.
    expect(loadPreview).not.toHaveBeenCalled();
    expect(view.getByText('No evidence is available for this visit.')).toBeTruthy();
  });
});
