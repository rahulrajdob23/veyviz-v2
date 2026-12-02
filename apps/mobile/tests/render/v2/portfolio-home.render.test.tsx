import type { TFunction } from 'i18next';
import { localizedNumber } from '../../../src/redesign-v2/state/localizedFormatting';
// apps/mobile/tests/render/v2/portfolio-home.render.test.tsx
import React from 'react';
import { Dimensions, StyleSheet, Text } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { fontFamily } from '../../../src/redesign-v2/design-system/tokens';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { PortfolioHomeScreen } from '../../../src/redesign-v2/home/PortfolioHomeScreen';
import { changeAppLanguage, i18n } from '../../../src/redesign-v2/i18n/instance';

const mockScrollTo = jest.fn();
jest.mock('react-native/Libraries/Components/ScrollView/ScrollView', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { __esModule: true, default: React.forwardRef((props: { children: React.ReactNode }, ref: React.Ref<unknown>) => {
    React.useImperativeHandle(ref, () => ({ scrollTo: mockScrollTo }));
    return React.createElement(View, props, props.children);
  }) };
});
const model = {
  summaryForLanguage: (t: TFunction<'home'>, locale: string) => t('attentionSummary', { count: 1, number: localizedNumber(1, locale) }) + '.', summary: '1 thing needs your attention.',
  attention: [
    {
      id: 'alert-1',
      kind: 'urgent-alert' as const,
      title: 'Perimeter breach',
      detail: 'Main Gate · Warehouse',
      siteId: 'site-1',
      occurredAt: null,
      severityRank: 0,
      evidence: { labelKey: 'videoStill', label: 'Video + still evidence', icon: 'videocam' },
      target: { screen: 'AlertDetail' as const, alertId: 'alert-1' },
    },
  ],
  urgentCount: 1,
  camerasOnline: 18,
  camerasTotal: 21,
  camerasPartial: false,
  openAlerts: 2,
  sitesNeedingAttention: 1,
  siteCount: 1,
  sites: [
    {
      id: 'site-1',
      name: 'Warehouse',
      camerasOnline: 12,
      camerasTotal: 14,
      openAlerts: 2,
      tone: 'danger' as const,
      cameras: [],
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
  onOpenReports: jest.fn(),
  onOpenSite: jest.fn(),
  onRetry: jest.fn(),
};

const services = {
  sites: [{ id: 'site-1', name: 'Warehouse' }],
  workspaces: [{ tenantId: 'kgf-studio', displayLabel: 'Mehta Group' }],
  activeWorkspaceId: 'kgf-studio',
  onOpenAccount: jest.fn(),
};

// react-native's own jest mock reports the device as running at double the normal
// font size, which is the setting this screen deliberately lays out differently.
// Pinning it to the ordinary setting keeps every other test here describing the
// phone as most owners hold it; the one test about large type sets its own.
function setFontScale(fontScale: number, width = 393) {
  jest
    .spyOn(Dimensions, 'get')
    .mockReturnValue({ width, height: 851, scale: 3, fontScale } as never);
}

beforeEach(() => { setFontScale(1); mockScrollTo.mockClear(); });
afterEach(() => jest.restoreAllMocks());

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
  it('puts portfolio status before attention and offers the full route before one intact leading card', () => {
    const onOpenAttention = jest.fn();
    const onOpenAttentionCentre = jest.fn();
    const view = wrap(<PortfolioHomeScreen {...props} onOpenAttention={onOpenAttention} onOpenAttentionCentre={onOpenAttentionCentre} state={{ status: 'ready', data: {
      ...model, attention: [model.attention[0], { ...model.attention[0], id: 'alert-2', title: 'Second attention item' }, { ...model.attention[0], id: 'alert-3', title: 'Third attention item' }],
    }, error: null, truncated: null }} />);
    const text = view.UNSAFE_getAllByType(Text).map((node) => node.props.children);
    expect(text.indexOf('Portfolio status')).toBeLessThan(text.indexOf('Needs your attention'));
    expect(text.indexOf('See everything needing attention')).toBeLessThan(text.indexOf('Perimeter breach'));
    expect(view.queryByText('Second attention item')).toBeNull();
    expect(view.queryByText('Third attention item')).toBeNull();
    fireEvent.press(view.getByLabelText('See everything needing attention'));
    expect(onOpenAttentionCentre).toHaveBeenCalledTimes(1);
    fireEvent.press(view.getByText('Perimeter breach'));
    expect(onOpenAttention).toHaveBeenCalledWith(model.attention[0]);
  });
  it('scrolls View sites to the existing section after layout and retains site navigation', () => {
    const onOpenSite = jest.fn();
    const view = wrap(<PortfolioHomeScreen {...props} onOpenSite={onOpenSite} state={{ status: 'ready', data: model, error: null, truncated: null }} />);
    const layout = (id: string, y: number) => fireEvent(view.getByTestId(id), 'layout', { nativeEvent: { layout: { x: 0, y, width: 360, height: 200 } } });
    layout('home-resource-section', 180);
    layout('home-summary-sections', 24);
    layout('home-sites-section', 630);
    fireEvent.press(view.getByLabelText('View sites'));
    expect(mockScrollTo).toHaveBeenLastCalledWith({ y: 834, animated: true });
    expect(onOpenSite).not.toHaveBeenCalled();
    layout('home-sites-section', 900); // A larger font or longer location moves this section.
    fireEvent.press(view.getByLabelText('View sites'));
    expect(mockScrollTo).toHaveBeenLastCalledWith({ y: 1104, animated: true });
    fireEvent.press(view.getByText('Warehouse'));
    expect(onOpenSite).toHaveBeenCalledWith(model.sites[0]);
  });
  it('does not offer a sites jump when no site cards could be named', () => {
    const view = wrap(<PortfolioHomeScreen {...props} state={{ status: 'ready', data: { ...model, sites: [], unavailable: ['sites'] }, error: null, truncated: null }} />);
    expect(view.queryByLabelText('View sites')).toBeNull();
    expect(view.getByText('Sites could not be named.')).toBeTruthy();
  });

  it('opens today and open today with separate intent even when the open total is unavailable', () => {
    const onOpenIncidents = jest.fn();
    const view = wrap(<PortfolioHomeScreen {...props} onOpenIncidents={onOpenIncidents} state={{ status: 'ready', data: {
      ...model, incidentsToday: 217, openIncidentsToday: null,
    }, error: null, truncated: null }} />);
    fireEvent.press(view.getByLabelText("Incidents today: 217. Opens today's incidents"));
    fireEvent.press(view.getByLabelText("Open incidents today: Unavailable. Opens today's open incidents"));
    expect(onOpenIncidents.mock.calls).toEqual([[false], [true]]);
  });

  it('uses balanced cards and explains a missing today count only once', () => {
    const view = wrap(<PortfolioHomeScreen {...props} state={{ status: 'partial', data: {
      ...model, summaryForLanguage: (t: TFunction<'home'>) => t('incidentLoadFailure'), summary: 'We couldn’t load today’s incident count', incidentsToday: null, openIncidentsToday: null,
      unavailable: ['incident totals today', 'cameras'],
    }, error: null, truncated: null }} />);
    expect(view.getByText('We couldn’t load today’s incident count')).toBeTruthy();
    expect(view.queryByText('Incident totals today could not be loaded.')).toBeNull();
    expect(view.getByText('Cameras could not be loaded.')).toBeTruthy();
    expect(within(view.getByTestId('home-metric-row-0')).getByText('Incidents today')).toBeTruthy();
    expect(within(view.getByTestId('home-metric-row-1')).getByText('Open incidents today')).toBeTruthy();
  });

  it.each(['en', 'ar'])('places four %s metric doors in two explicit rows and preserves all four destinations', async (language) => {
    await act(async () => { await i18n.changeLanguage(language); });
    const onOpenCameras = jest.fn();
    const onOpenIncidents = jest.fn();
    const onOpenAttentionCentre = jest.fn();
    const view = wrap(<PortfolioHomeScreen {...props} onOpenCameras={onOpenCameras} onOpenIncidents={onOpenIncidents} onOpenAttentionCentre={onOpenAttentionCentre}
      state={{ status: 'ready', data: { ...model, incidentsToday: 217, openIncidentsToday: null }, error: null, truncated: null }} />);
    try {
      const first = view.getByTestId('home-metric-row-0');
      const second = view.getByTestId('home-metric-row-1');
      const tx = i18n.getFixedT(language, 'home');
      for (const row of [first, second]) {
        expect(StyleSheet.flatten(row.props.style).flexDirection).toBe('row');
        expect(within(row).getAllByRole('button')).toHaveLength(2);
      }
      const camera = within(first).getByRole('button', { name: new RegExp(`^${tx('camerasOnline')}:`) });
      fireEvent.press(camera);
      fireEvent.press(within(first).getByRole('button', { name: new RegExp(`^${tx('incidentsToday')}:`) }));
      fireEvent.press(within(second).getByRole('button', { name: new RegExp(`^${tx('openIncidentsToday')}:`) }));
      fireEvent.press(within(second).getByRole('button', { name: new RegExp(`^${tx('sitesNeedAttention')}:`) }));
      expect(onOpenCameras).toHaveBeenCalledTimes(1);
      expect(onOpenIncidents.mock.calls).toEqual([[false], [true]]);
      expect(onOpenAttentionCentre).toHaveBeenCalledTimes(1);
      expect(StyleSheet.flatten(camera.props.style)).toEqual(expect.objectContaining({ flex: 1, minWidth: 0 }));
      expect(StyleSheet.flatten(camera.props.style).flexBasis).toBeUndefined();
    } finally { view.unmount(); await act(async () => { await i18n.changeLanguage('en'); }); }
  });

  it.each([
    ['en', 320, 1], ['ar', 320, 1], ['en', 393, 1.3], ['ar', 393, 1.3],
  ] as const)('stacks every %s metric at width %s and font scale %s without dropping its doors', async (language, width, fontScale) => {
    setFontScale(fontScale, width);
    await act(async () => { await i18n.changeLanguage(language); });
    const view = wrap(<PortfolioHomeScreen {...props} onOpenIncidents={jest.fn()}
      state={{ status: 'ready', data: { ...model, incidentsToday: 217, openIncidentsToday: 3 }, error: null, truncated: null }} />);
    try {
      for (const id of ['home-metric-row-0', 'home-metric-row-1']) {
        const row = view.getByTestId(id);
        expect(StyleSheet.flatten(row.props.style).flexDirection).toBe('column');
        const doors = within(row).getAllByRole('button');
        expect(doors).toHaveLength(2);
        for (const door of doors) expect(StyleSheet.flatten(door.props.style).flex).toBeUndefined();
      }
    } finally { view.unmount(); await act(async () => { await i18n.changeLanguage('en'); }); }
  });
  it('labels grouped today counts and keeps raw detections and unsupported urgency separate', () => {
    const view = wrap(<PortfolioHomeScreen {...props} state={{ status: 'ready', data: {
      ...model, incidentsToday: 217, openIncidentsToday: 3, openAlerts: 54884, urgentCount: 3553,
    }, error: null, truncated: null }} />);
    expect(view.getByLabelText('Incidents today. 217')).toBeTruthy();
    expect(view.getByLabelText('Open incidents today. 3')).toBeTruthy();
    expect(view.getByText('Alerts and camera issues')).toBeTruthy();
    expect(view.getByText('Perimeter breach')).toBeTruthy();
    expect(view.queryByText('3553 urgent')).toBeNull();
    expect(view.queryByLabelText('Open alerts: 54884. Opens alerts')).toBeNull();
    expect(view.queryByLabelText(/Incidents today.*Opens alerts/)).toBeNull();
  });

  it('shows known online cameras without claiming unreported statuses are offline', () => {
    const view = wrap(<PortfolioHomeScreen {...props} state={{ status: 'ready', data: {
      ...model, camerasOnline: null, camerasTotal: 14, camerasKnownOnline: 9, camerasStatusNotReported: 5,
    }, error: null, truncated: null }} />);
    expect(view.getByText('Known online')).toBeTruthy();
    expect(view.getByText('9')).toBeTruthy();
    expect(view.getByText('of 14 · 5 statuses not reported')).toBeTruthy();
    expect(view.queryByText('Cameras online')).toBeNull();
  });

  it('keeps the human greeting, summary and attention entry', () => {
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

  // The sentence under the greeting is the second-largest line on the screen and it
  // carried no typeface at all, so it rendered in the phone's system font next to a
  // greeting set in the design's own. One page, two faces.
  it('sets the summary sentence in the design’s own typeface', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    const summary = StyleSheet.flatten(
      view.getByText('1 thing needs your attention.').props.style,
    ) as { fontFamily?: string };
    expect(summary.fontFamily).toBe(fontFamily.medium);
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
          data: { ...model, sites: model.sites.map((site) => ({ ...site, tone: 'unknown' as const })), sitesNeedingAttention: null },
          error: null,
          truncated: null,
        }}
      />,
    );
    // The design's own wording for this tile (prototype 1182). The build had grown it
    // to "Sites needing attention", the longest of the three labels in the narrowest
    // box on the screen.
    expect(view.getByText('Sites need attention')).toBeTruthy();
    // A portfolio nobody could read is not a portfolio with nothing wrong in it.
    expect(view.queryByText('0')).toBeNull();
    expect(view.getByText('Unavailable')).toBeTruthy();
  });

  it('shows a lower bound when known affected sites exist and keeps the attention route', () => {
    const onOpenAttentionCentre = jest.fn();
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        onOpenAttentionCentre={onOpenAttentionCentre}
        state={{
          status: 'partial',
          data: {
            ...model,
            sites: [
              { ...model.sites[0], tone: 'danger' },
              { ...model.sites[0], id: 'site-2', name: 'Aluva', tone: 'warning' },
              { ...model.sites[0], id: 'site-3', name: 'Depot', tone: 'unknown' },
            ],
            sitesNeedingAttention: null,
          },
          error: null,
          truncated: { shown: 3 },
        }}
      />,
    );
    expect(view.getByText('At least 2 sites')).toBeTruthy();
    expect(view.getByText('The total isn’t available yet.')).toBeTruthy();
    fireEvent.press(view.getByLabelText('Sites need attention: At least 2 sites The total isn’t available yet. Opens everything needing attention'));
    expect(onOpenAttentionCentre).toHaveBeenCalledTimes(1);
  });

  it('reassures rather than alarms when nothing needs attention', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{
          status: 'ready',
          data: { ...model, attention: [], summaryForLanguage: (t: TFunction<'home'>, locale: string) => t('sitesNormal', { count: 4, number: localizedNumber(4, locale) }), summary: 'All 4 sites look normal.' },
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
            summaryForLanguage: (t: TFunction<'home'>) => t('informationIncomplete'), summary: 'Some information could not be loaded, so this is not the full picture.',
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
    expect(view.getByText('Unavailable')).toBeTruthy();
    // The one line that admits a number is missing was set in the system font too.
    const warning = StyleSheet.flatten(
      view.getByText('Alerts could not be loaded.').props.style,
    ) as { fontFamily?: string };
    expect(warning.fontFamily).toBe(fontFamily.medium);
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
    fireEvent.press(view.getByLabelText('Cameras online: 18 of 21. Opens live cameras'));
    expect(props.onOpenCameras).toHaveBeenCalled();

    fireEvent.press(view.getByLabelText('Open alerts: 2. Opens alerts'));
    expect(props.onOpenAlerts).toHaveBeenCalled();

    fireEvent.press(
      view.getByLabelText('Sites need attention: 1. Opens everything needing attention'),
    );
    expect(props.onOpenAttentionCentre).toHaveBeenCalled();
  });

  // Three tiles across a 393dp phone leave about 83dp of label width each. Turn the
  // phone's font up and "attention" is wider than that on its own - one word cannot
  // wrap, so it is simply cut in half, and a three-digit alert count goes with it.
  it('keeps all three portfolio numbers whole when the phone’s font is turned up', () => {
    setFontScale(1.8);
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );

    // Nothing has been dropped or abbreviated to make room.
    expect(view.getByText('Cameras online')).toBeTruthy();
    expect(view.getByText('Open alerts')).toBeTruthy();
    expect(view.getByText('Sites need attention')).toBeTruthy();
    expect(view.getByText('of 21')).toBeTruthy();

    // Each tile now takes the whole width instead of a third of it.
    const tile = StyleSheet.flatten(
      view.getByLabelText('Sites need attention: 1. Opens everything needing attention').props
        .style,
    ) as { flex?: number };
    expect(tile.flex).toBeUndefined();
  });

  // MetricDoor's accessibilityLabel used to override MetricCard's own descendant
  // label without repeating its "of N" caption, so a screen-reader owner heard
  // "Cameras online: 18" and never learned it was 18 of 21.
  it('speaks the camera total, not only the count, to a screen reader', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    expect(view.getByLabelText('Cameras online: 18 of 21. Opens live cameras')).toBeTruthy();
  });

  // A page-capped camera total ("of 50+") must reach TalkBack too, not only the
  // visible caption.
  it('speaks the partial-page plus suffix in the camera door label', () => {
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
    expect(view.getByLabelText('Cameras online: 18 of 50+. Opens live cameras')).toBeTruthy();
  });

  it('speaks unavailable camera health and the capped total entirely in Arabic', async () => {
    await changeAppLanguage('ar', 'ar-EG');
    const onOpenCameras = jest.fn();
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        onOpenCameras={onOpenCameras}
        state={{
          status: 'partial',
          data: { ...model, camerasOnline: null, camerasTotal: 50, camerasPartial: true },
          error: null,
          truncated: { shown: 50 },
        }}
      />,
    );
    try {
      const camera = view.getByRole('button', { name: 'الكاميرات المتصلة: غير متاح من ٥٠+. يفتح الكاميرات المباشرة' });
      fireEvent.press(camera);
      expect(onOpenCameras).toHaveBeenCalledTimes(1);
    } finally {
      view.unmount();
      await changeAppLanguage('en', 'en-US');
    }
  });

  // The stack threshold is inclusive: a phone whose largest font setting is exactly
  // 1.3 must already get one tile per row, not the row layout that starts clipping.
  it('stacks the metrics at exactly the threshold font scale, not only above it', () => {
    setFontScale(1.3);
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    const tile = StyleSheet.flatten(
      view.getByLabelText('Sites need attention: 1. Opens everything needing attention').props
        .style,
    ) as { flex?: number };
    expect(tile.flex).toBeUndefined();
  });

  it('shares the row three ways at the ordinary font size', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
    );
    const tile = StyleSheet.flatten(
      view.getByLabelText('Sites need attention: 1. Opens everything needing attention').props
        .style,
    ) as { flex?: number };
    expect(tile.flex).toBe(1);
    expect(within(view.getByTestId('home-metric-row-0')).getAllByRole('button')).toHaveLength(3);
    expect(view.queryByTestId('home-metric-row-1')).toBeNull();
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

  // The design's Home ends on the site cards (prototype 296-311). The build ended on a
  // lone outlined button that appears nowhere in it, and Reports already has a row of
  // its own in the More tab - so the button was a second front door to one room.
  it('ends on the site cards, not on a Reports button the design never draws', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{ status: 'ready', data: model, error: null, truncated: null }}
      />,
      ['live', 'reports'],
    );
    expect(view.getByText('Warehouse')).toBeTruthy();
    expect(view.queryByText('Reports')).toBeNull();
  });

  it('explains empty sections when site names and attention details are unavailable', () => {
    const view = wrap(
      <PortfolioHomeScreen
        {...props}
        state={{
          status: 'partial',
          data: {
            ...model,
            attention: [],
            sites: [],
            unavailable: ['sites'],
          },
          error: null,
          truncated: { shown: 0 },
        }}
      />,
    );
    expect(view.getByText('Attention details could not be fully checked.')).toBeTruthy();
    expect(view.queryByText('Nothing needs your attention right now.')).toBeNull();
    expect(view.getByText('Sites could not be named.')).toBeTruthy();
    expect(view.queryByText('Sites in Mehta Group')).toBeNull();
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

it.each(['error', 'incomplete'] as const)('Home gives the correct action for a %s count without inventing zero', (incidentCountState) => {
  const onRetry = jest.fn();
  const onOpenIncidents = jest.fn();
  const summary = incidentCountState === 'error' ? 'We couldn’t load today’s incident count' : 'Today’s incident count is incomplete';
  const view = wrap(<PortfolioHomeScreen {...props} onRetry={onRetry} onOpenIncidents={onOpenIncidents}
    state={{ status: 'ready', data: { ...model, summaryForLanguage: (t: TFunction<'home'>) => t(incidentCountState === 'error' ? 'incidentLoadFailure' : 'incidentIncomplete'), summary, incidentsToday: null, openIncidentsToday: null, incidentCountState, incidentCountRetryable: incidentCountState === 'error' }, error: null, truncated: null }} />);
  expect(view.getByText(summary)).toBeTruthy();
  expect(view.getByLabelText("Incidents today: Unavailable. Opens today's incidents")).toBeTruthy();
  fireEvent.press(view.getByText('View incidents'));
  expect(onOpenIncidents.mock.calls).toEqual([[false]]);
  if (incidentCountState === 'error') {
    fireEvent.press(view.getByText('Try again'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  } else {
    expect(view.queryByText('Try again')).toBeNull();
    expect(onRetry).not.toHaveBeenCalled();
  }
});

it.each([
  ['en', 'Active incidents and camera issues', 'View active incidents and camera issues', 'Active incidents could not be loaded.'],
  ['ar', 'الحوادث النشطة ومشكلات الكاميرات', 'عرض الحوادث النشطة ومشكلات الكاميرات', 'تعذّر تحميل الحوادث النشطة.'],
])('Home names the active grouped lifecycle separately from Today in %s', async (language, heading, action, warning) => {
  const previous = i18n.language;
  await act(async () => { await i18n.changeLanguage(language); });
  const onOpenAttentionCentre = jest.fn();
  const view = wrap(<PortfolioHomeScreen {...props} onOpenAttentionCentre={onOpenAttentionCentre}
    state={{ status: 'ready', data: { ...model, activeIncidentTotal: null, incidentsToday: 217, openIncidentsToday: 3, unavailable: ['active incidents'] }, error: null, truncated: null }} />);
  try {
    expect(view.getByText(heading)).toBeTruthy();
    expect(view.getByText(warning)).toBeTruthy();
    fireEvent.press(view.getByLabelText(action));
    expect(onOpenAttentionCentre).toHaveBeenCalledTimes(1);
    expect(view.queryByText('Alert totals could not be loaded.')).toBeNull();
  } finally { view.unmount(); await act(async () => { await i18n.changeLanguage(previous); }); }
});
