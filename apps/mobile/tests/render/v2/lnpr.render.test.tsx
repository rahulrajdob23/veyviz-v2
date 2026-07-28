// apps/mobile/tests/render/v2/lnpr.render.test.tsx
import React from 'react';
import { render, fireEvent, waitFor } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { LnprListScreen } from '../../../src/redesign-v2/insights/LnprListScreen';
import { VehicleVisitDetailScreen } from '../../../src/redesign-v2/insights/VehicleVisitDetailScreen';
import type { ProjectedVehicleVisit } from '../../../src/redesign-v2/insights/lnprProjection';
import type { ResourceState } from '../../../src/redesign-v2/state/resourceState';

jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: jest.fn(() => jest.fn()),
  fetch: jest.fn().mockResolvedValue({ isConnected: true, isInternetReachable: true }),
}));

const baseServices = { sites: [], onOpenAccount: jest.fn() };

const wrap = (node: React.ReactElement, servicesOverride: Record<string, unknown> = {}) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={{ ...baseServices, ...servicesOverride } as never}>
        <ScopeProvider>{node}</ScopeProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

const watchlistVisit: ProjectedVehicleVisit = {
  id: 'visit-1',
  plateText: 'KA05 MH 2231',
  direction: 'Entry',
  disposition: 'watchlist',
  where: 'Skyline Towers · Main Gate',
  occurredAt: '2026-07-27T12:00:00.000Z',
};

const knownVisit: ProjectedVehicleVisit = {
  id: 'visit-2',
  plateText: 'KA01 AB 1234',
  direction: 'Exit',
  disposition: 'known',
  where: 'Skyline Towers · Side Gate',
  occurredAt: '2026-07-27T09:00:00.000Z',
};

describe('v2 LnprListScreen (F5)', () => {
  const readyState: ResourceState<ProjectedVehicleVisit[]> = {
    status: 'ready',
    data: [watchlistVisit, knownVisit],
    error: null,
    truncated: null,
  };

  it('shows the design copy: title, search, filters, and the plate rows', () => {
    const view = wrap(
      <LnprListScreen onOpenVisit={jest.fn()} onRetry={jest.fn()} state={readyState} />,
    );
    // The design's own heading (Veyviz Mobile v2.dc.html line 415). The screen
    // used to read "Vehicles · LNPR" - an acronym the design system's language
    // rule keeps off screen.
    expect(view.getByText('Number plates')).toBeTruthy();
    expect(view.getByText('Plate activity')).toBeTruthy();
    // Insights is a top-bar button on this tab, not a tab of its own.
    expect(view.getByLabelText('Insights')).toBeTruthy();
    expect(view.getByText('Search a plate number')).toBeTruthy();
    expect(view.getByText('All')).toBeTruthy();
    expect(view.getAllByText('Watchlist').length).toBeGreaterThan(0);
    expect(view.getByText('Unknown')).toBeTruthy();
    expect(view.getAllByText('Known').length).toBeGreaterThan(0);
    expect(view.getByText('KA05 MH 2231')).toBeTruthy();
    expect(view.getByText('Skyline Towers · Main Gate')).toBeTruthy();
  });

  it('narrows to the Known tab without dropping the Watchlist row from data', async () => {
    const onOpenVisit = jest.fn();
    const view = wrap(
      <LnprListScreen onOpenVisit={onOpenVisit} onRetry={jest.fn()} state={readyState} />,
    );
    fireEvent.press(view.getAllByText('Known')[0]);
    await waitFor(() => expect(view.queryByText('KA05 MH 2231')).toBeNull());
    expect(view.getByText('KA01 AB 1234')).toBeTruthy();
    fireEvent.press(view.getByText('KA01 AB 1234'));
    expect(onOpenVisit).toHaveBeenCalledWith(knownVisit);
  });

  it('shows an honest empty state, never a fabricated row', () => {
    const emptyState: ResourceState<ProjectedVehicleVisit[]> = {
      status: 'empty',
      data: [],
      error: null,
      truncated: null,
    };
    const view = wrap(
      <LnprListScreen onOpenVisit={jest.fn()} onRetry={jest.fn()} state={emptyState} />,
    );
    expect(view.getByText('No plate activity yet')).toBeTruthy();
  });
});

describe('v2 VehicleVisitDetailScreen (F6)', () => {
  const detailVisit = {
    id: 'visit-1',
    plateText: 'KA05 MH 2231',
    siteId: 'site-1',
  };

  function makeServices(overrides: Record<string, unknown> = {}) {
    return {
      ...baseServices,
      session: { token: 'test' },
      api: {
        getLnprVisitDetail: jest.fn().mockResolvedValue({ ok: true, data: detailVisit }),
        listSites: jest.fn().mockResolvedValue({ ok: true, data: [] }),
        listZones: jest.fn().mockResolvedValue({ ok: true, data: [] }),
        getCameras: jest.fn().mockResolvedValue({ ok: true, data: [] }),
        getVehicleHistory: jest.fn().mockResolvedValue({
          ok: true,
          data: [
            {
              id: 'h1',
              plateText: 'KA05 MH 2231',
              direction: 'Entry',
              cameraName: 'Main Gate',
              occurredAt: '2026-07-27T21:04:00.000Z',
            },
            {
              id: 'h2',
              plateText: 'KA05 MH 2231',
              direction: 'Exit',
              cameraName: 'Main Gate',
              occurredAt: '2026-07-26T18:22:00.000Z',
            },
          ],
        }),
        ...overrides,
      },
    };
  }

  it('shows the design copy: plate, where, direction/time, visit history rows', async () => {
    const view = wrap(
      <VehicleVisitDetailScreen
        onBack={jest.fn()}
        onOpenEvidence={jest.fn()}
        onOpenRelatedAlert={jest.fn()}
        visitId="visit-1"
      />,
      makeServices(),
    );
    expect(view.getByText('Vehicle visit')).toBeTruthy();
    await waitFor(() => expect(view.getByText('KA05 MH 2231')).toBeTruthy());
    expect(view.getByText('Visit history')).toBeTruthy();
    expect(view.getByText('Entry · Main Gate')).toBeTruthy();
    expect(view.getByText('Exit · Main Gate')).toBeTruthy();
  });

  it('never invents an evidence claim: no evidence field means nothing is said about it', async () => {
    const view = wrap(
      <VehicleVisitDetailScreen
        onBack={jest.fn()}
        onOpenEvidence={jest.fn()}
        onOpenRelatedAlert={jest.fn()}
        visitId="visit-1"
      />,
      makeServices(),
    );
    await waitFor(() => expect(view.getByText('KA05 MH 2231')).toBeTruthy());
    expect(view.queryByText('View evidence')).toBeNull();
    expect(view.queryByText('Related alert')).toBeNull();
  });
});
