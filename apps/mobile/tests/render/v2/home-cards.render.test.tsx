// apps/mobile/tests/render/v2/home-cards.render.test.tsx
import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider, buildTheme } from '../../../src/redesign-v2/design-system/theme';
import { AttentionCard, SiteCard } from '../../../src/redesign-v2/home/components';
import { changeAppLanguage, i18n } from '../../../src/redesign-v2/i18n/instance';
import { cameraOnlineMetric, projectHome } from '../../../src/redesign-v2/home/homeProjection';
import { buildNameMaps } from '../../../src/redesign-v2/state/records';

afterEach(async () => { await changeAppLanguage('en', 'en-US'); });

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

const item = {
  id: 'alert-1',
  kind: 'urgent-alert' as const,
  title: 'Perimeter breach',
  detail: 'Main Gate \u00B7 Warehouse',
  siteId: 'site-1',
  occurredAt: null,
  severityRank: 0,
  evidence: { labelKey: 'videoStill', label: 'Video + still evidence', icon: 'videocam' },
  target: { screen: 'AlertDetail' as const, alertId: 'alert-1' },
};

describe('v2 home cards', () => {
  it('changes an existing camera fault card to Arabic while preserving its navigation identity', async () => {
    const onPress = jest.fn();
    const fault = { ...item, kind: 'camera-fault' as const, titleKey: 'cameraUnavailable', title: 'Camera unavailable', evidence: { labelKey: 'noLiveFeed', label: 'No live feed available', icon: 'videocam-off' } };
    const view = wrap(<AttentionCard item={fault} onPress={onPress} />);
    await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
    expect(view.getByText('الكاميرا غير متاحة')).toBeTruthy();
    expect(view.getByText('لا يتوفر بث مباشر')).toBeTruthy();
    expect(view.getByText('الوقت غير معروف')).toBeTruthy();
    expect(view.getByText('Main Gate \u00B7 Warehouse')).toBeTruthy();
    fireEvent.press(view.getByRole('button'));
    expect(onPress).toHaveBeenCalledWith(fault);
  });

  it.each([0, 1, 2, 3, 11, 102])('localizes incident count %s without changing incomplete-data semantics', async (count) => {
    await changeAppLanguage('ar', 'ar-SA');
    const t = i18n.getFixedT('ar', 'home');
    const model = projectHome({ names: buildNameMaps({ cameras: [], sites: [], zones: [] }), sites: [], cameras: [], alerts: [], alertAggregate: null, failed: [], capped: { sites: false, cameras: false, alerts: false }, incidentsToday: count });
    const summary = model.summaryForLanguage!(t, 'ar-SA');
    if (count === 2) {
      expect(summary).toBe('حادثتان اليوم');
      expect(model.incidentsToday).toBe(2);
    } else if (count > 0) expect(summary).toContain(new Intl.NumberFormat('ar-SA').format(count));
    expect(summary).not.toContain('incidents');
    expect(cameraOnlineMetric({ camerasOnline: null, camerasTotal: 14, camerasKnownOnline: 9, camerasStatusNotReported: 5 }, t, 'ar-SA').caption).toContain('٥');
  });

  it.each([9, 0])('a complete partial-health site card speaks all %s confirmed online and unknown coverage', (known) => {
    const site = { id: 'aluva', name: 'Aluva', camerasOnline: null, camerasTotal: 14,
      camerasKnownOnline: known, camerasStatusNotReported: 14 - known,
      openAlerts: null, tone: 'unknown' as const, cameras: [] };
    const view = wrap(<SiteCard site={site} onPress={jest.fn()} />);
    const footer = `${known} ${known === 0 ? 'confirmed online' : 'known online'} · of 14 · ${14 - known} statuses not reported`;
    expect(view.getByText(footer)).toBeTruthy();
    expect(view.getByLabelText(`Aluva. Status unknown. ${footer}`)).toBeTruthy();
    expect(view.queryByText('All clear')).toBeNull();
    expect(view.queryByText('0 of 14 cameras online')).toBeNull();
  });

  it('unavailable coverage does not turn carried online data into a complete known count', () => {
    const view = wrap(<SiteCard site={{ id: 's1', name: 'Warehouse', camerasOnline: null, camerasTotal: null,
      camerasKnownOnline: null, camerasStatusNotReported: null, openAlerts: null, tone: 'unknown', cameras: [] }} onPress={jest.fn()} />);
    expect(view.getByText('\u2014 of \u2014 cameras online')).toBeTruthy();
    expect(view.queryByText(/known online/)).toBeNull();
  });

  it('states the incident, where it happened, and opens it in one tap', () => {
    const onPress = jest.fn();
    const view = wrap(<AttentionCard item={item} onPress={onPress} />);
    expect(view.getByText('Perimeter breach')).toBeTruthy();
    expect(view.getByText('Main Gate \u00B7 Warehouse')).toBeTruthy();
    fireEvent.press(view.getByRole('button'));
    expect(onPress).toHaveBeenCalledWith(item);
  });

  // The 4px severity bar alone is not enough: three urgent cards in a row share
  // one accent colour, so without a drop shadow the stack reads as a single
  // slab. This is what actually separates one card from the next.
  it('gives the card a shadow so it lifts off the ones next to it', () => {
    const theme = buildTheme('dark');
    const view = wrap(<AttentionCard item={item} onPress={jest.fn()} />);
    const style = view.getByRole('button').props.style;
    const flat = Array.isArray(style) ? Object.assign({}, ...style) : style;
    expect(flat.shadowColor).toBe(theme.color.text);
    expect(flat.shadowOpacity).toBeGreaterThan(0);
    expect(flat.elevation).toBeGreaterThan(0);
  });

  it('never invents a time for an incident with none', () => {
    const view = wrap(<AttentionCard item={item} onPress={jest.fn()} />);
    expect(view.getByText('Time unknown')).toBeTruthy();
  });

  // The design reads this card in four passes and each one is a separate element
  // (prototype 240-249). Asserting the strings alone is what let a card ship looking
  // nothing like the design while every copy test stayed green, so this asserts the
  // parts: severity as a word, the age beside it, and what can actually be watched.
  it('triages by severity, age and available evidence before the tap', () => {
    const view = wrap(
      <AttentionCard
        item={{ ...item, occurredAt: '2026-07-27T18:56:00.000Z' }}
        now={new Date('2026-07-27T19:00:00.000Z')}
        onPress={jest.fn()}
      />,
    );
    // The word carries the state; the colour only reinforces it.
    expect(view.getByText('URGENT')).toBeTruthy();
    expect(view.getByText('4 min ago')).toBeTruthy();
    expect(view.getByText('Video + still evidence')).toBeTruthy();
  });

  it('says a camera fault has nothing to watch, rather than staying silent', () => {
    const view = wrap(
      <AttentionCard
        item={{
          ...item,
          kind: 'camera-fault',
          title: 'Camera unavailable',
          severityRank: 2,
          evidence: { labelKey: 'noLiveFeed', label: 'No live feed available', icon: 'videocam-off' },
        }}
        onPress={jest.fn()}
      />,
    );
    // A camera fault is not urgent, and a red URGENT tag on one teaches the owner to
    // ignore the tag that matters.
    expect(view.queryByText('URGENT')).toBeNull();
    expect(view.getByText('ATTENTION')).toBeTruthy();
    expect(view.getByText('No live feed available')).toBeTruthy();
  });

  it('labels a camera fault in human words', () => {
    const view = wrap(
      <AttentionCard
        item={{ ...item, kind: 'camera-fault', title: 'Camera unavailable' }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('Camera unavailable')).toBeTruthy();

    // A degraded camera is the same kind of card with its own words. It must never be
    // dropped or shown as "unknown": the server only sends 'degraded' for a real fault.
    const degraded = wrap(
      <AttentionCard
        item={{ ...item, kind: 'camera-fault', title: 'Camera not working properly' }}
        onPress={jest.fn()}
      />,
    );
    expect(degraded.getByText('Camera not working properly')).toBeTruthy();
  });

  it('shows a site with unknown health as a dash, not zero', () => {
    const view = wrap(
      <SiteCard
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: null,
          camerasTotal: null,
          openAlerts: null,
          tone: 'unknown',
          cameras: [],
        }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('Warehouse')).toBeTruthy();
    expect(view.getByText('\u2014 of \u2014 cameras online')).toBeTruthy();
    expect(view.queryByText('0 of 0 cameras online')).toBeNull();
  });

  it('shows a healthy site with real counts', () => {
    const view = wrap(
      <SiteCard
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: 12,
          camerasTotal: 14,
          openAlerts: null,
          tone: 'healthy',
          cameras: [],
        }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('12 of 14 cameras online')).toBeTruthy();
    expect(view.getByText('All clear')).toBeTruthy();
  });

  it('shows a site needing attention with its open alert count', () => {
    const view = wrap(
      <SiteCard
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: 12,
          camerasTotal: 14,
          openAlerts: 2,
          tone: 'danger',
          cameras: [],
        }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('2 need attention')).toBeTruthy();
  });

  // The alerts list arrives one page of fifty at a time against a tenant total of 78,
  // so the share of that page carrying this site's id is not this site's total. The
  // card still says the site needs attention; it just stops naming a number it cannot
  // stand behind.
  it('says a site needs attention without inventing a count it does not have', () => {
    const view = wrap(
      <SiteCard
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: null,
          camerasTotal: null,
          openAlerts: null,
          tone: 'danger',
          cameras: [],
        }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('Needs attention')).toBeTruthy();
    expect(view.queryByText(/need attention$/)).toBeNull();
  });

  // Scanning a list of sites for the one in trouble should not require reading
  // to the bottom of every card. The status has to render before the name,
  // which has to render before the camera count in the footer.
  it('reads the status pill before the name and the name before the camera count', () => {
    const view = wrap(
      <SiteCard
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: 12,
          camerasTotal: 14,
          openAlerts: null,
          tone: 'danger',
          cameras: [],
        }}
        onPress={jest.fn()}
      />,
    );
    // The accessibilityLabel prop reads "name. status. count" for a screen
    // reader (a sensible order of its own) and serializes before a node's
    // children, so leaving it in would make indexOf find the name inside
    // that label first and call it "before" the status pill. Strip it so
    // this only measures the order things actually render in.
    const json = JSON.stringify(view.toJSON(), (key, value) =>
      key === 'accessibilityLabel' ? undefined : value,
    );
    const statusIndex = json.indexOf('Needs attention');
    const nameIndex = json.indexOf('Warehouse');
    const cameraIndex = json.indexOf('12 of 14 cameras online');
    expect(statusIndex).toBeGreaterThan(-1);
    expect(statusIndex).toBeLessThan(nameIndex);
    expect(nameIndex).toBeLessThan(cameraIndex);
  });

  // The footer glyph used to be a hard-coded green checkmark no matter what the
  // numbers beside it said - a site with every camera dark still showed the same
  // reassuring green dot as one with every camera up.
  it('shows a red fault glyph in the footer when every camera is offline, never green', () => {
    const view = wrap(
      <SiteCard
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: 0,
          camerasTotal: 4,
          openAlerts: null,
          tone: 'danger',
          cameras: [],
        }}
        onPress={jest.fn()}
      />,
    );
    expect(view.UNSAFE_getAllByProps({ name: 'error' }).length).toBeGreaterThan(0);
    expect(view.UNSAFE_queryAllByProps({ name: 'online' }).length).toBe(0);
  });

  // An unresolved camera count is an open question, not a green all-clear.
  it('shows a neutral footer glyph, never green, when the camera count is unknown', () => {
    const view = wrap(
      <SiteCard
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: null,
          camerasTotal: null,
          openAlerts: null,
          tone: 'unknown',
          cameras: [],
        }}
        onPress={jest.fn()}
      />,
    );
    expect(view.UNSAFE_getAllByProps({ name: 'help-outline' }).length).toBeGreaterThan(0);
    expect(view.UNSAFE_queryAllByProps({ name: 'online' }).length).toBe(0);
  });

  // A site name in the phone's system font next to an Inter status pill reads
  // as an unfinished screen even to someone who cannot name what is wrong.
  it('renders the site name and camera count in the app’s own typeface', () => {
    const view = wrap(
      <SiteCard
        site={{
          id: 's1',
          name: 'Warehouse',
          camerasOnline: 12,
          camerasTotal: 14,
          openAlerts: null,
          tone: 'healthy',
          cameras: [],
        }}
        onPress={jest.fn()}
      />,
    );
    const name = view.getByText('Warehouse');
    expect(name.props.style).toEqual(expect.objectContaining({ fontFamily: 'Inter_700Bold' }));
    const cameras = view.getByText('12 of 14 cameras online');
    expect(cameras.props.style).toEqual(
      expect.objectContaining({ fontFamily: 'Inter_600SemiBold' }),
    );
  });
});
