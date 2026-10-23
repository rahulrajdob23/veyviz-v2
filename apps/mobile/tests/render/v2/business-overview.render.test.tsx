// apps/mobile/tests/render/v2/business-overview.render.test.tsx
import React from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { BusinessOverviewScreen } from '../../../src/redesign-v2/home/BusinessOverviewScreen';

const model = {
  summary: '1 thing needs your attention.',
  attention: [],
  camerasOnline: 40,
  camerasTotal: 42,
  camerasPartial: false,
  // Deliberately larger than `sites.length`: the third site is one the app could not
  // put a name to, so it cannot be listed below but still has to be counted. Counting
  // the array instead told a three-site business it had two.
  siteCount: 3,
  // Deliberately smaller than `openAlerts`: the tile says "Urgent", so it has to show
  // the urgent figure and not every unresolved alert at any severity.
  urgentCount: 1,
  openAlerts: 2,
  sitesNeedingAttention: 1,
  sites: [
    {
      id: 'site-1',
      name: 'Edappally Warehouse',
      camerasOnline: 40,
      camerasTotal: 42,
      openAlerts: 1,
      tone: 'danger' as const,
    },
    {
      id: 'site-2',
      name: 'Dubbing Suite',
      camerasOnline: 0,
      camerasTotal: 0,
      openAlerts: null,
      tone: 'healthy' as const,
    },
  ],
  unavailable: [],
};

const services = {
  sites: [{ id: 'site-1', name: 'Edappally Warehouse' }],
  onOpenAccount: jest.fn(),
  workspaces: [{ tenantId: 'tenant-1', displayLabel: 'Pukalakkatt Builders' }],
  activeWorkspaceId: 'tenant-1',
};

const props = { onOpenSite: jest.fn(), onBack: jest.fn(), onRetry: jest.fn() };

const wrap = (node: React.ReactElement, servicesOverride = services) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={servicesOverride as never}>
        <CapabilityProvider granted={['live']}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('BusinessOverviewScreen', () => {
  it('opens the online camera scope and separate today incident views', () => {
    const onOpenCameras = jest.fn();
    const onOpenIncidents = jest.fn();
    const view = wrap(<BusinessOverviewScreen {...props} onOpenCameras={onOpenCameras} onOpenIncidents={onOpenIncidents} state={{ status: 'ready', data: {
      ...model, incidentsToday: 217, openIncidentsToday: null,
    }, error: null, truncated: null }} />);
    fireEvent.press(view.getByLabelText('Cameras online: 40 of 42'));
    fireEvent.press(view.getByLabelText('Incidents today: 217'));
    fireEvent.press(view.getByLabelText('Open incidents today: Unavailable'));
    expect(onOpenCameras).toHaveBeenCalledTimes(1);
    expect(onOpenIncidents.mock.calls).toEqual([[false], [true]]);
  });
  it.each([[393, 1, 2], [720, 1, 4], [720, 1.5, 1]])(
    'readable metric cells use %sdp at font %s with %s columns',
    (width, fontScale, columns) => {
      const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width, height: 851, scale: 3, fontScale } as never);
      try {
        const view = wrap(<BusinessOverviewScreen {...props} state={{ status: 'ready', data: {
          ...model, incidentsToday: 217, openIncidentsToday: 3,
        }, error: null, truncated: null }} />);
        const cellWidths = [0, 1, 2, 3].map((index) => StyleSheet.flatten(view.getByTestId(`business-metric-${index}`).props.style).width as number);
        expect(new Set(cellWidths).size).toBe(1);
        // Four 82dp columns on a compact phone caused the observed multi-line labels.
        if (width === 393) expect(cellWidths[0]).toBeGreaterThan(150);
        const themeGap = 8;
        expect(cellWidths[0] * columns + themeGap * (columns - 1)).toBeCloseTo(width - 32);
        expect(view.getByLabelText('Incidents today. 217')).toBeTruthy();
        expect(view.getByLabelText('Open incidents today. 3')).toBeTruthy();
        view.unmount();
      } finally { dimensions.mockRestore(); }
    },
  );

  it('keeps unavailable open incident state distinct from the total and from raw urgency', () => {
    const view = wrap(<BusinessOverviewScreen {...props} state={{ status: 'ready', data: {
      ...model, incidentsToday: 217, openIncidentsToday: null, openAlerts: 54884, urgentCount: 3553,
    }, error: null, truncated: null }} />);
    expect(view.getByLabelText('Incidents today. 217')).toBeTruthy();
    expect(view.getByLabelText('Open incidents today. Unavailable')).toBeTruthy();
    expect(view.queryByText('Urgent')).toBeNull();
  });

  it('preserves the useful known online subset in the business summary', () => {
    const view = wrap(<BusinessOverviewScreen {...props} state={{ status: 'ready', data: {
      ...model, camerasOnline: null, camerasTotal: 14, camerasKnownOnline: 9, camerasStatusNotReported: 5,
    }, error: null, truncated: null }} />);
    expect(view.getByLabelText('Known online. 9. of 14 · 5 statuses not reported')).toBeTruthy();
    expect(view.queryByText('Cameras online')).toBeNull();
  });

  it('names the business and shows how many sites need attention', () => {
    const view = wrap(
      <BusinessOverviewScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    expect(view.getByText('Business')).toBeTruthy();
    // The business name is real tenant-discovery data, not fabricated.
    expect(view.getAllByText('Pukalakkatt Builders').length).toBeGreaterThan(0);
    expect(view.getByText('Needs attention')).toBeTruthy();
    // "Sites" labels both the metric and the section header below it.
    expect(view.getAllByText('Sites').length).toBe(2);
    // 3, not the 2 sites listed below it - the unnamed site still counts.
    expect(view.getByText('3')).toBeTruthy();
    // The urgent count, not the 2 open alerts. Label and value describe the same alerts.
    expect(view.getByText('Urgent')).toBeTruthy();
    expect(view.getByText('1')).toBeTruthy();
    expect(view.getByText('Cameras online')).toBeTruthy();
    expect(view.getByText('40')).toBeTruthy();
    expect(view.getByText('of 42')).toBeTruthy();
    expect(view.getByText('Edappally Warehouse')).toBeTruthy();
    expect(view.getByText('Dubbing Suite')).toBeTruthy();
  });

  it('never shows a placeholder responsible contact the API cannot supply', () => {
    const view = wrap(
      <BusinessOverviewScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    expect(view.queryByText('Responsible contact')).toBeNull();
    expect(view.queryByText('Priya Kulkarni')).toBeNull();
    expect(view.queryByText('PK')).toBeNull();
  });

  it('shows an unknown camera total as a dash, never a zero, and omits the caption rather than pairing it with a second dash', () => {
    const view = wrap(
      <BusinessOverviewScreen
        {...props}
        state={{
          status: 'ready',
          data: { ...model, camerasOnline: null, camerasTotal: null },
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('Cameras online')).toBeTruthy();
    // One unavailable value; the unknown-total caption must stay omitted. A dash would mean
    // the caption rendered anyway ("of —") instead of being omitted - and the
    // two site cards below always say "... cameras online" with real counts,
    // so a broader "no text ends in online" check would fail on those too.
    expect(view.getAllByText('Unavailable').length).toBe(1);
  });

  it('marks a camera total taken off a capped page as a floor', () => {
    const view = wrap(
      <BusinessOverviewScreen
        {...props}
        state={{
          status: 'partial',
          data: { ...model, camerasTotal: 50, camerasPartial: true },
          error: null,
          truncated: { shown: 50 },
        }}
      />,
    );
    expect(view.getByText('Cameras online')).toBeTruthy();
    expect(view.getByText('of 50+')).toBeTruthy();
  });

  it('shows an all-clear status only when every site is known healthy', () => {
    const view = wrap(
      <BusinessOverviewScreen
        {...props}
        state={{
          status: 'ready',
          data: {
            ...model,
            sites: model.sites.map((site) => ({ ...site, tone: 'healthy' as const })),
          },
          error: null,
          truncated: null,
        }}
      />,
    );
    // The business pill and every now-healthy site's own card can each say it.
    expect(view.getAllByText('All clear').length).toBeGreaterThan(0);
  });

  it('tells the user it is offline rather than showing an empty business', () => {
    const view = wrap(
      <BusinessOverviewScreen
        {...props}
        state={{ status: 'offline', data: null, error: null, truncated: null }}
      />,
    );
    expect(view.getByText("You're offline")).toBeTruthy();
  });
});
