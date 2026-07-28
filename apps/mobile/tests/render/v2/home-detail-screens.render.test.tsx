// apps/mobile/tests/render/v2/home-detail-screens.render.test.tsx
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { AttentionCentreScreen } from '../../../src/redesign-v2/home/AttentionCentreScreen';
import { SiteOverviewScreen } from '../../../src/redesign-v2/home/SiteOverviewScreen';

const item = {
  id: 'alert-1',
  kind: 'urgent-alert' as const,
  title: 'Perimeter breach',
  detail: 'Main Gate \u00B7 Warehouse',
  siteId: 'site-1',
  occurredAt: null,
  severityRank: 0,
  evidence: { label: 'Video + still evidence', icon: 'videocam' },
  target: { screen: 'AlertDetail' as const, alertId: 'alert-1' },
};

// An incident at a different site of the same portfolio.
const elsewhere = {
  ...item,
  id: 'alert-2',
  title: 'Loading bay door forced',
  detail: 'Dock 3 \u00B7 Apex Warehouse',
  siteId: 'site-2',
};

const model = {
  summary: '1 thing needs your attention.',
  attention: [item],
  camerasOnline: 12,
  camerasTotal: 14,
  camerasPartial: false,
  openAlerts: 2,
  sitesNeedingAttention: 1,
  sites: [],
  unavailable: [],
};

// Sites reach AppShell through the services seam, so no screen takes a `sites` prop.
const services = { sites: [{ id: 'site-1', name: 'Warehouse' }], onOpenAccount: jest.fn() };

const wrap = (node: React.ReactElement, granted: string[] = ['live', 'recordings']) =>
  render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={granted}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );

describe('v2 home detail screens', () => {
  it('lists everything needing attention', () => {
    const view = wrap(
      <AttentionCentreScreen
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Perimeter breach')).toBeTruthy();
  });

  it('reassures when the attention list is clear', () => {
    const view = wrap(
      <AttentionCentreScreen
        state={{
          status: 'ready',
          data: { ...model, attention: [] },
          error: null,
          truncated: null,
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Everything looks normal.')).toBeTruthy();
  });

  it('names the site and shows its health', () => {
    const view = wrap(
      <SiteOverviewScreen
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: 12,
          camerasTotal: 14,
          openAlerts: 2,
          tone: 'danger',
        }}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Warehouse')).toBeTruthy();
    expect(view.getByText('12')).toBeTruthy();
    // "12" on its own says nothing. The denominator is what makes it readable.
    expect(view.getByText('of 14')).toBeTruthy();
  });

  // The screen is titled with one site's name, so every row beneath it is read as that
  // site's. It used to render the portfolio-wide list: open MG Road Store and be shown
  // Apex Warehouse's intruder. Answering the question wrongly and confidently is worse
  // than not answering it.
  it('shows only this site’s incidents, never the whole portfolio’s', () => {
    const view = wrap(
      <SiteOverviewScreen
        site={{
          id: 'site-1',
          name: 'Warehouse',
          camerasOnline: 12,
          camerasTotal: 14,
          openAlerts: 2,
          tone: 'danger',
        }}
        state={{
          status: 'ready',
          data: { ...model, attention: [item, elsewhere] },
          error: null,
          truncated: null,
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Perimeter breach')).toBeTruthy();
    expect(view.queryByText('Loading bay door forced')).toBeNull();
  });

  it('says this site is quiet rather than leaving the list blank', () => {
    const view = wrap(
      <SiteOverviewScreen
        site={{
          id: 'site-9',
          name: 'MG Road Store',
          camerasOnline: 4,
          camerasTotal: 4,
          openAlerts: null,
          tone: 'healthy',
        }}
        state={{
          status: 'ready',
          data: { ...model, attention: [item, elsewhere] },
          error: null,
          truncated: null,
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Nothing has happened here recently.')).toBeTruthy();
    expect(view.queryByText('Perimeter breach')).toBeNull();
  });

  it('hides recordings when the tenant cannot use them', () => {
    const view = wrap(
      <SiteOverviewScreen
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: 12,
          camerasTotal: 14,
          openAlerts: null,
          tone: 'healthy',
        }}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
      ['live'],
    );
    expect(view.queryByRole('button', { name: 'View recordings' })).toBeNull();
    expect(view.getByRole('button', { name: 'Open live view' })).toBeTruthy();
  });

  it('gives both pushed screens a way back', () => {
    const centre = wrap(
      <AttentionCentreScreen
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(centre.getByLabelText('Go back')).toBeTruthy();

    const overview = wrap(
      <SiteOverviewScreen
        site={{
          id: 'site-1',
          name: 'Warehouse',
          camerasOnline: 12,
          camerasTotal: 14,
          openAlerts: 2,
          tone: 'danger',
        }}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(overview.getByLabelText('Go back')).toBeTruthy();
  });

  it('does not claim a site is clear while a source is missing', () => {
    const view = wrap(
      <AttentionCentreScreen
        state={{
          status: 'partial',
          data: { ...model, attention: [], unavailable: ['alerts'] },
          error: null,
          truncated: { shown: 0 },
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.queryByText('Everything looks normal.')).toBeNull();
    expect(view.getByText('Alerts could not be loaded.')).toBeTruthy();
  });
});
