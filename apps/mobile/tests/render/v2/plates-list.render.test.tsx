// apps/mobile/tests/render/v2/plates-list.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { LnprListScreen } from '../../../src/redesign-v2/insights/LnprListScreen';
import type { ProjectedVehicleVisit } from '../../../src/redesign-v2/insights/lnprProjection';
import type { ResourceState } from '../../../src/redesign-v2/state/resourceState';

jest.mock('@react-native-community/netinfo', () => ({
  addEventListener: jest.fn(() => jest.fn()),
  fetch: jest.fn().mockResolvedValue({ isConnected: true, isInternetReachable: true }),
}));

const services = { sites: [], onOpenAccount: jest.fn() };

const wrap = (node: React.ReactElement) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <ScopeProvider>{node}</ScopeProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

const visit: ProjectedVehicleVisit = {
  id: 'visit-1',
  plateText: 'KA05 MH 2231',
  direction: 'Entry',
  disposition: 'watchlist',
  where: 'Skyline Towers · Main Gate',
  occurredAt: '2026-07-27T12:00:00.000Z',
};

const state: ResourceState<ProjectedVehicleVisit[]> = {
  status: 'ready',
  data: [visit],
  error: null,
  truncated: null,
};

describe('v2 Plates tab header (F5)', () => {
  it('carries the counts the design draws above the list', () => {
    const view = wrap(
      <LnprListScreen
        onOpenVisit={jest.fn()}
        onRetry={jest.fn()}
        scopeLabel="All sites"
        state={state}
        summary={{
          headline: '312',
          caption: 'plate reads · 186 unique plates · 4 watchlist matches',
        }}
        summaryWindow="7 days"
      />,
    );
    expect(view.getByText('312')).toBeTruthy();
    expect(view.getByText('plate reads · 186 unique plates · 4 watchlist matches')).toBeTruthy();
    // The window those counts cover, so the total is never read as a lifetime one.
    expect(view.getByText('7 days')).toBeTruthy();
    // The design's subtitle slot, in words - never a tenant slug or a site id.
    expect(view.getByText('All sites')).toBeTruthy();
  });

  it('keeps the narrowing note off the screen when the counts and the list agree', () => {
    const view = wrap(
      <LnprListScreen
        onOpenVisit={jest.fn()}
        onRetry={jest.fn()}
        scopeLabel="Skyline Towers"
        state={state}
        summary={{ headline: '312', caption: 'plate reads' }}
        summaryWindow="7 days"
      />,
    );
    // The owner picked this site, so the counts and the list are about the same
    // place and a disclosure would only add doubt where there is none.
    expect(view.queryByText(/cover one site at a time/)).toBeNull();
  });

  it('shows no count at all rather than a zero when the summary could not be fetched', () => {
    const view = wrap(
      <LnprListScreen
        onOpenVisit={jest.fn()}
        onRetry={jest.fn()}
        scopeLabel="Skyline Towers"
        state={state}
        summary={null}
      />,
    );
    expect(view.queryByText('0')).toBeNull();
    expect(view.queryByText(/plate reads/)).toBeNull();
    // The list itself is unaffected by a failed summary. The plate is masked
    // by default (see maskPlateForList) - only the last two characters stay
    // legible, the same privacy stance the screen already takes with the
    // watchlist confidence figure it never shows at all.
    expect(view.getByText('•••• •• ••31')).toBeTruthy();
    expect(view.queryByText('KA05 MH 2231')).toBeNull();
  });

  it('never shows a change against last week, which no field on the wire carries', () => {
    const view = wrap(
      <LnprListScreen
        onOpenVisit={jest.fn()}
        onRetry={jest.fn()}
        state={state}
        summary={{ headline: '312', caption: 'plate reads' }}
        summaryWindow="7 days"
      />,
    );
    expect(view.queryByText(/vs last/)).toBeNull();
    expect(view.queryByText(/%/)).toBeNull();
  });

  it('still reads as the design without a header, so nothing regressed', () => {
    const view = wrap(<LnprListScreen onOpenVisit={jest.fn()} onRetry={jest.fn()} state={state} />);
    // AppShell/TopBar is the only place "Number plates" appears now - the
    // screen used to print a second, bigger "Plate activity" heading over it.
    expect(view.getByText('Number plates')).toBeTruthy();
    expect(view.queryByText('Plate activity')).toBeNull();
    expect(view.getByLabelText('Insights')).toBeTruthy();
    expect(view.getByText('•••• •• ••31')).toBeTruthy();
  });
});
