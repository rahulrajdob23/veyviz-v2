// apps/mobile/tests/render/v2/business-overview.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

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
  openAlerts: 1,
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
    expect(view.getByText('2')).toBeTruthy();
    expect(view.getByText('Open urgent')).toBeTruthy();
    expect(view.getByText('1')).toBeTruthy();
    expect(view.getByText('40')).toBeTruthy();
    expect(view.getByText('/ 42 online')).toBeTruthy();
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

  it('shows an unknown camera total as a dash, never a zero', () => {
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
    expect(view.getByText('— online')).toBeTruthy();
    expect(view.getAllByText('—').length).toBeGreaterThan(0);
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
    expect(view.getByText('/ 50+ online')).toBeTruthy();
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
