// apps/mobile/tests/render/v2/portfolio-home.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { PortfolioHomeScreen } from '../../../src/redesign-v2/home/PortfolioHomeScreen';

const model = {
  summary: '1 thing needs your attention.',
  attention: [
    {
      id: 'alert-1',
      kind: 'urgent-alert' as const,
      title: 'Perimeter breach',
      detail: 'Main Gate \u00B7 Warehouse',
      siteId: 'site-1',
      occurredAt: null,
      severityRank: 0,
      evidence: { label: 'Video + still evidence', icon: 'videocam' },
      target: { screen: 'AlertDetail' as const, alertId: 'alert-1' },
    },
  ],
  urgentCount: 1,
  camerasOnline: 18,
  camerasTotal: 21,
  camerasPartial: false,
  openAlerts: 2,
  sitesNeedingAttention: 1,
  sites: [
    {
      id: 'site-1',
      name: 'Warehouse',
      camerasOnline: 12,
      camerasTotal: 14,
      openAlerts: 2,
      tone: 'danger' as const,
    },
  ],
  unavailable: [],
};

const props = {
  greeting: 'Good evening, Rajan',
  hasUnreadNotifications: false,
  onOpenAlerts: jest.fn(),
  onOpenAttention: jest.fn(),
  onOpenAttentionCentre: jest.fn(),
  onOpenBusiness: jest.fn(),
  onOpenCameras: jest.fn(),
  onOpenNotifications: jest.fn(),
  onOpenSite: jest.fn(),
  onRetry: jest.fn(),
};

const services = {
  sites: [{ id: 'site-1', name: 'Warehouse' }],
  workspaces: [{ tenantId: 'kgf-studio', displayLabel: 'Mehta Group' }],
  activeWorkspaceId: 'kgf-studio',
  onOpenAccount: jest.fn(),
};

const wrap = (node: React.ReactElement, granted: string[] = ['live']) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={granted}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('PortfolioHomeScreen', () => {
  it('leads with what needs attention, not with a grid of statistics', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    expect(view.getByText('1 thing needs your attention.')).toBeTruthy();
    expect(view.getByText('Needs your attention')).toBeTruthy();
    expect(view.getByText('Perimeter breach')).toBeTruthy();
  });

  it('shows portfolio health with real values', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    expect(view.getByText('18')).toBeTruthy();
    expect(view.getByText('2')).toBeTruthy();
    // The total lives in the caption so it can be qualified when it is only a floor.
    expect(view.getByText('of 21')).toBeTruthy();
  });

  it('marks a camera total taken off a capped page as a floor', () => {
    // getCameras is paged at DEFAULT_PAGE_LIMIT = 50 exactly as getAlerts is. A
    // 200-camera tenant must never read "18 of 50" as though 50 were the total.
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{
          status: 'partial',
          data: { ...model, camerasOnline: 18, camerasTotal: 50, camerasPartial: true },
          error: null,
          truncated: { shown: 50 },
        }}
      />,
    );
    expect(view.getByText('of 50+')).toBeTruthy();
  });

  it('shows sites needing attention as unknown, not zero, when no site health is known', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{
          status: 'ready',
          data: { ...model, sitesNeedingAttention: null },
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('Sites needing attention')).toBeTruthy();
    // A portfolio nobody could read is not a portfolio with nothing wrong in it.
    expect(view.queryByText('0')).toBeNull();
  });

  it('reassures rather than alarms when nothing needs attention', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{
          status: 'ready',
          data: { ...model, attention: [], summary: 'All 4 sites look normal.' },
          error: null,
          truncated: null,
        }}
      />,
    );
    expect(view.getByText('All 4 sites look normal.')).toBeTruthy();
    expect(view.getByText('Nothing needs your attention right now.')).toBeTruthy();
  });

  it('never shows a green all-clear on top of a source that failed', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{
          status: 'partial',
          data: {
            ...model,
            attention: [],
            summary: 'Some information could not be loaded, so this is not the full picture.',
            openAlerts: null,
            unavailable: ['alerts'],
          },
          error: null,
          truncated: { shown: 1 },
        }}
      />,
    );
    expect(view.queryByText(/look normal/)).toBeNull();
    expect(view.queryByText('Nothing needs your attention right now.')).toBeNull();
    expect(view.getByText('Alerts could not be loaded.')).toBeTruthy();
    // An unknown count is a dash, never a zero.
    expect(view.getByText('\u2014')).toBeTruthy();
  });

  // The design's right-hand slot on this header is a count, not an action
  // (prototype 238): it triages the list before the list is read. A "See all" here
  // sends the owner away from the very rows they were about to read.
  it('triages the attention list with an urgent count, not an escape hatch', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    expect(view.getByText('1 urgent')).toBeTruthy();
    expect(view.queryByText('See all')).toBeNull();
  });

  // "Every number on this screen is a door." A count with no follow-up is a dead end:
  // "18 cameras online" is useless if it will not say which two are not.
  it('makes every portfolio number lead somewhere', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    fireEvent.press(view.getByLabelText('Cameras online: 18. Opens live cameras'));
    expect(props.onOpenCameras).toHaveBeenCalled();

    fireEvent.press(view.getByLabelText('Open alerts: 2. Opens alerts'));
    expect(props.onOpenAlerts).toHaveBeenCalled();

    fireEvent.press(
      view.getByLabelText('Sites needing attention: 1. Opens everything needing attention'),
    );
    expect(props.onOpenAttentionCentre).toHaveBeenCalled();
  });

  // A tenant slug in this header - "Sites in kgf-studio" - breaks the register of the
  // whole page in one string, so the name has to be the human one or nothing.
  it('names the business whose sites these are', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    expect(view.getByText('Sites in Mehta Group')).toBeTruthy();
  });

  it('stays generic rather than inventing a business name', () => {
    const view = render(
      <ThemeProvider scheme="dark">
        <ServicesProvider value={{ ...services, workspaces: [], activeWorkspaceId: null } as never}>
          <CapabilityProvider granted={['live']}>
            <ScopeProvider>
              <PortfolioHomeScreen
                {...props}
                state={{ status: 'ready', data: model, error: null, truncated: null }}
              />
            </ScopeProvider>
          </CapabilityProvider>
        </ServicesProvider>
      </ThemeProvider>,
    );
    expect(view.getByText('Your sites')).toBeTruthy();
    expect(view.queryByText(/Sites in/)).toBeNull();
  });

  it('tells the user it is offline rather than showing an empty portfolio', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'offline', data: null, error: null, truncated: null }}
      />,
    );
    expect(view.getByText("You're offline")).toBeTruthy();
  });
});
