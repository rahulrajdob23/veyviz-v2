// apps/mobile/tests/render/v2/home-cards.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AttentionCard, SiteCard } from '../../../src/redesign-v2/home/components';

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
  evidence: { label: 'Video + still evidence', icon: 'videocam' },
  target: { screen: 'AlertDetail' as const, alertId: 'alert-1' },
};

describe('v2 home cards', () => {
  it('states the incident, where it happened, and opens it in one tap', () => {
    const onPress = jest.fn();
    const view = wrap(<AttentionCard item={item} onPress={onPress} />);
    expect(view.getByText('Perimeter breach')).toBeTruthy();
    expect(view.getByText('Main Gate \u00B7 Warehouse')).toBeTruthy();
    fireEvent.press(view.getByRole('button'));
    expect(onPress).toHaveBeenCalledWith(item);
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
          evidence: { label: 'No live feed available', icon: 'videocam-off' },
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
        }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('2 need attention')).toBeTruthy();
  });
});
