// apps/mobile/tests/render/v2/home-detail-screens.render.test.tsx
import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';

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
  siteCount: 0,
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
  it('opens the current site online subset and separates today/open intent with unknown counts', () => {
    const site = { id: 'site-1', name: 'Warehouse', camerasOnline: null, camerasTotal: 0, openAlerts: null, tone: 'unknown' as const, cameras: [] };
    const onOpenOnlineCameras = jest.fn();
    const onOpenIncidents = jest.fn();
    const onRetryIncidents = jest.fn();
    const onRetry = jest.fn();
    const view = wrap(<SiteOverviewScreen site={site}
      state={{ status: 'ready', data: { ...model, sites: [site] }, error: null, truncated: null }}
      incidentsState={{ status: 'error', data: null, error: { code: 'HTTP_502', message: 'Unavailable', retryable: true }, truncated: null }}
      onOpenAttention={jest.fn()} onBack={jest.fn()} onOpenCamera={jest.fn()}
      onOpenLive={jest.fn()} onOpenRecordings={jest.fn()} onRetry={onRetry} onRetryIncidents={onRetryIncidents}
      onOpenOnlineCameras={onOpenOnlineCameras} onOpenIncidents={onOpenIncidents} />);
    fireEvent.press(view.getByLabelText('Cameras online: Unavailable of 0'));
    fireEvent.press(view.getByLabelText('Incidents today: Unavailable'));
    fireEvent.press(view.getByLabelText('Open incidents today: Unavailable'));
    expect(onOpenOnlineCameras).toHaveBeenCalledWith(site);
    expect(onOpenIncidents.mock.calls).toEqual([[false], [true]]);
    fireEvent.press(view.getByText('Try again'));
    expect(onRetryIncidents).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
    expect(view.getByText('No cameras in your scope at this site.')).toBeTruthy();
  });
  it.each(['error', 'denied'] as const)('a %s incident-count response leaves readable metrics and cameras outside the error panel', (status) => {
    const onOpenCamera = jest.fn();
    const site = { id: 'aluva', name: 'Aluva', camerasOnline: null, camerasTotal: 14,
      camerasKnownOnline: 9, camerasStatusNotReported: 5, openAlerts: null,
      tone: 'unknown' as const, cameras: [{ id: 'camera-1', name: 'Dubbing Studio', health: 'online' as const }] };
    const view = wrap(<SiteOverviewScreen site={site}
      state={{ status: 'ready', data: { ...model, sites: [site] }, error: null, truncated: null }}
      incidentsState={{ status, data: null, error: { code: status === 'denied' ? 'HTTP_403' : 'HTTP_502', message: 'Incident totals unavailable', retryable: status === 'error' }, truncated: null }}
      onOpenAttention={jest.fn()} onBack={jest.fn()} onOpenCamera={onOpenCamera}
      onOpenLive={jest.fn()} onOpenRecordings={jest.fn()} onRetry={jest.fn()} />);
    const metrics = within(view.getByTestId('site-metrics'));
    expect(metrics.getByLabelText('Known online. 9. of 14 · 5 statuses not reported')).toBeTruthy();
    expect(metrics.getByLabelText('Incidents today. Unavailable')).toBeTruthy();
    const errorTitle = status === 'error' ? "We couldn’t load today’s incident count" : 'Not available to you';
    expect(metrics.queryByText(errorTitle)).toBeNull();
    expect(metrics.queryByLabelText('Incidents today. 0')).toBeNull();
    expect(view.getByText(errorTitle)).toBeTruthy();
    expect(view.getByText(status === 'error' ? 'This site’s incident count is unavailable.' : 'Your account cannot view this.')).toBeTruthy();
    fireEvent.press(view.getByLabelText('Dubbing Studio. Online'));
    expect(onOpenCamera).toHaveBeenCalledWith('camera-1');
    if (status === 'error') expect(view.getByText('Try again')).toBeTruthy();
    view.unmount();
  });

  it('renders certified site incidents and open incidents independently of raw alert totals', () => {
    const site = { id: 'site-1', name: 'Warehouse', camerasOnline: 12, camerasTotal: 14,
      openAlerts: 54884, tone: 'danger' as const, cameras: [] };
    const view = wrap(<SiteOverviewScreen site={site}
      state={{ status: 'ready', data: { ...model, sites: [site] }, error: null, truncated: null }}
      incidentsState={{ status: 'ready', data: { total: 217, openTotal: 3 }, error: null, truncated: null }}
      onOpenAttention={jest.fn()} onBack={jest.fn()} onOpenCamera={jest.fn()}
      onOpenLive={jest.fn()} onOpenRecordings={jest.fn()} onRetry={jest.fn()} />);
    expect(view.getByLabelText('Incidents today. 217')).toBeTruthy();
    expect(view.getByLabelText('Open incidents today. 3')).toBeTruthy();
    expect(view.getByText('Recent alerts and camera issues')).toBeTruthy();
    expect(view.queryByLabelText('Open alerts. 54884')).toBeNull();
  });

  it.each([9, 0])('a site with %s known online cameras distinguishes unreported health from exact zero', (known) => {
    const site = { id: 'site-1', name: 'Warehouse', camerasOnline: null, camerasTotal: 14,
      camerasKnownOnline: known, camerasStatusNotReported: 14 - known, openAlerts: 2,
      tone: 'unknown' as const, cameras: [] };
    const view = wrap(<SiteOverviewScreen site={site}
      state={{ status: 'ready', data: { ...model, sites: [site] }, error: null, truncated: null }}
      onOpenAttention={jest.fn()} onBack={jest.fn()} onOpenCamera={jest.fn()}
      onOpenLive={jest.fn()} onOpenRecordings={jest.fn()} onRetry={jest.fn()} />);
    expect(view.getByLabelText(`${known === 0 ? 'Confirmed online' : 'Known online'}. ${known}. of 14 · ${14 - known} statuses not reported`)).toBeTruthy();
    expect(view.queryByLabelText('Cameras online. 0. of 14')).toBeNull();
  });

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
          cameras: [{ id: 'camera-1', name: 'Main Gate', health: 'online' as const }],
        }}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenCamera={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getAllByText('Warehouse').length).toBeGreaterThan(0);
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
          cameras: [{ id: 'camera-1', name: 'Main Gate', health: 'online' as const }],
        }}
        state={{
          status: 'ready',
          data: { ...model, attention: [item, elsewhere] },
          error: null,
          truncated: null,
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenCamera={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Perimeter breach')).toBeTruthy();
    expect(view.queryByText('Loading bay door forced')).toBeNull();
  });

  it('says this site is quiet rather than leaving the list blank, when the alert count is a known zero', () => {
    const view = wrap(
      <SiteOverviewScreen
        site={{
          id: 'site-9',
          name: 'MG Road Store',
          camerasOnline: 4,
          camerasTotal: 4,
          openAlerts: 0,
          tone: 'healthy',
          cameras: [],
        }}
        state={{
          status: 'ready',
          data: { ...model, attention: [item, elsewhere] },
          error: null,
          truncated: null,
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenCamera={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Nothing has happened here recently.')).toBeTruthy();
    expect(view.queryByText('Perimeter breach')).toBeNull();
  });

  // site.openAlerts is null when this site's alerts failed to load or the page was
  // capped before every open alert was read - it is not a proven zero. An empty
  // incident list built from that must not read as "all clear": this site can have
  // an incident sitting behind the failure that the owner is never told about.
  it('does not call the incident list clear when this site’s alert count could not be confirmed', () => {
    const view = wrap(
      <SiteOverviewScreen
        site={{
          id: 'site-9',
          name: 'MG Road Store',
          camerasOnline: 4,
          camerasTotal: 4,
          openAlerts: null,
          tone: 'unknown',
          cameras: [],
        }}
        state={{
          status: 'ready',
          data: { ...model, attention: [item, elsewhere] },
          error: null,
          truncated: null,
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenCamera={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Recent alerts and camera issues are incomplete')).toBeTruthy();
    expect(view.queryByText('Nothing has happened here recently.')).toBeNull();
    expect(view.queryByText('Perimeter breach')).toBeNull();
  });

  // The screen named a site and then never said which cameras are at it - the design's
  // main content for this page was simply not there.
  it('lists the site’s own cameras, with what each one is doing', () => {
    const onOpenCamera = jest.fn();
    const view = wrap(
      <SiteOverviewScreen
        site={{
          id: 'site-1',
          name: 'Warehouse',
          camerasOnline: 1,
          camerasTotal: 2,
          openAlerts: null,
          tone: 'warning',
          cameras: [
            { id: 'camera-1', name: 'Main Gate', health: 'online' },
            { id: 'camera-2', name: 'Loading Bay', health: 'offline' },
          ],
        }}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenCamera={onOpenCamera}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Cameras')).toBeTruthy();
    expect(view.getByText('Main Gate')).toBeTruthy();
    expect(view.getByText('Loading Bay')).toBeTruthy();
    // Full labels distinguish reported offline from unreported status.
    expect(view.getByText('Online')).toBeTruthy();
    expect(view.getByText('Camera offline')).toBeTruthy();
    // No identifier ever reaches the screen, only the name.
    expect(view.queryByText(/camera-/)).toBeNull();

    fireEvent.press(view.getByLabelText('Main Gate. Online'));
    fireEvent.press(view.getByLabelText('Loading Bay. Camera offline'));
    expect(onOpenCamera.mock.calls).toEqual([['camera-1'], ['camera-2']]);
  });

  // The cameras endpoint really does answer "unknown" for a working camera, so this
  // must read as an unanswered question and never as a fault.
  it('shows a camera of unknown status as unknown, not as broken', () => {
    const onOpenCamera = jest.fn();
    const view = wrap(
      <SiteOverviewScreen
        site={{
          id: 'site-1',
          name: 'Warehouse',
          camerasOnline: null,
          camerasTotal: 1,
          openAlerts: null,
          tone: 'unknown',
          cameras: [{ id: 'camera-1', name: 'Reception', health: null }],
        }}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenCamera={onOpenCamera}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('Status not reported')).toBeTruthy();
    expect(view.queryByText('Camera offline')).toBeNull();
    fireEvent.press(view.getByLabelText('Reception. Status not reported'));
    expect(onOpenCamera).toHaveBeenCalledWith('camera-1');
    expect(view.queryByText('Camera not working properly')).toBeNull();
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
          cameras: [],
        }}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenCamera={jest.fn()}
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
          cameras: [{ id: 'camera-1', name: 'Main Gate', health: 'online' as const }],
        }}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenCamera={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(overview.getByLabelText('Go back')).toBeTruthy();
  });

  // The site prop is only what the tap carried at the moment it was pressed. A pull
  // to refresh (or the load simply finishing behind it) can bring back different
  // numbers for the same site, and this screen used to keep showing the snapshot
  // from the tap forever - stuck cameras, a stale alert count, nothing a refresh
  // could ever change.
  it('shows the refreshed numbers for this site once the model has them, not the tap snapshot', () => {
    const view = wrap(
      <SiteOverviewScreen
        site={{
          id: 'site-1',
          name: 'Warehouse',
          camerasOnline: 1,
          camerasTotal: 2,
          openAlerts: 9,
          tone: 'danger',
          cameras: [{ id: 'camera-1', name: 'Main Gate', health: 'offline' as const }],
        }}
        state={{
          status: 'ready',
          data: {
            ...model,
            attention: [],
            sites: [
              {
                id: 'site-1',
                name: 'Warehouse',
                camerasOnline: 2,
                camerasTotal: 2,
                openAlerts: 0,
                tone: 'healthy' as const,
                cameras: [{ id: 'camera-1', name: 'Main Gate', health: 'online' as const }],
              },
            ],
          },
          error: null,
          truncated: null,
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onOpenCamera={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecordings={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByText('2')).toBeTruthy();
    expect(view.getByText('0')).toBeTruthy();
    expect(view.getByText('Nothing has happened here recently.')).toBeTruthy();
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

it.each(['loading', 'incomplete', 'zero', 'denied'] as const)('site %s count has honest state and useful permitted actions', (variant) => {
  const site = { id: 'site-1', name: 'Warehouse', camerasOnline: null, camerasTotal: null, openAlerts: null, tone: 'unknown' as const, cameras: [] };
  const onOpenIncidents = jest.fn();
  const onRetryIncidents = jest.fn();
  const incidentsState = variant === 'loading' ? { status: 'loading' as const, data: null, error: null, truncated: null }
    : variant === 'denied' ? { status: 'denied' as const, data: null, error: { code: 'HTTP_403', message: 'Not allowed', retryable: false }, truncated: null }
    : { status: 'ready' as const, data: { total: variant === 'zero' ? 0 : null, openTotal: variant === 'zero' ? 0 : null, ...(variant === 'incomplete' ? { countState: 'incomplete' as const } : {}) }, error: null, truncated: null };
  const view = wrap(<SiteOverviewScreen site={site} state={{ status: 'ready', data: model, error: null, truncated: null }} incidentsState={incidentsState}
    onOpenAttention={jest.fn()} onBack={jest.fn()} onOpenCamera={jest.fn()} onOpenLive={jest.fn()} onOpenRecordings={jest.fn()} onRetry={jest.fn()}
    onRetryIncidents={onRetryIncidents} onOpenIncidents={onOpenIncidents} />);
  expect(view.getByText('Camera details are unavailable')).toBeTruthy();
  expect(view.queryByText('No cameras in your scope at this site.')).toBeNull();
  expect(view.queryByText('Try again')).toBeNull();
  if (variant === 'incomplete') {
    expect(view.getByText('Today’s incident count is incomplete')).toBeTruthy();
    fireEvent.press(view.getByText('View incidents'));
    expect(onOpenIncidents.mock.calls).toEqual([[false]]);
  } else if (variant === 'zero') {
    expect(view.getByText('No incidents today')).toBeTruthy();
  } else if (variant === 'loading') {
    expect(view.getByLabelText('Incidents today: Loading')).toBeTruthy();
  } else {
    expect(view.queryByText('View incidents')).toBeNull();
    expect(view.queryByRole('button', { name: 'Incidents today: Unavailable' })).toBeNull();
  }
  expect(onRetryIncidents).not.toHaveBeenCalled();
});
