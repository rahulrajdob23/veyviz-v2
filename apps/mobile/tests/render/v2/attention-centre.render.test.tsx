// apps/mobile/tests/render/v2/attention-centre.render.test.tsx
//
// The screen behind "See everything needing attention" is the one Home screen that
// is allowed to be long, and it had the three faults a long screen cannot afford:
// it built every card before drawing one, pulling down on it did nothing, and it
// showed a prefix of the open alerts while saying nothing about the rest.
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { FlatList } from 'react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { AttentionCentreScreen } from '../../../src/redesign-v2/home/AttentionCentreScreen';

function alertItem(index: number) {
  return {
    id: `alert-${index}`,
    kind: 'urgent-alert' as const,
    title: `Perimeter breach ${index}`,
    detail: 'Main Gate · Warehouse',
    siteId: 'site-1',
    occurredAt: null,
    severityRank: 0,
    evidence: { label: 'Video + still evidence', icon: 'videocam' },
    target: { screen: 'AlertDetail' as const, alertId: `alert-${index}` },
  };
}

function modelWith(attention: ReturnType<typeof alertItem>[], openAlerts: number | null) {
  return {
    summary: 'Some things need your attention.',
    attention,
    urgentCount: null,
    camerasOnline: 12,
    camerasTotal: 14,
    camerasPartial: false,
    openAlerts,
    sitesNeedingAttention: 1,
    siteCount: 1,
    sites: [],
    unavailable: [],
  };
}

const services = { sites: [{ id: 'site-1', name: 'Warehouse' }], onOpenAccount: jest.fn() };

function wrap(node: React.ReactElement) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={['live', 'recordings']}>
          <ScopeProvider>{node}</ScopeProvider>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
}

describe('the attention centre as a long list', () => {
  it('draws the first screenful without building every card behind it', () => {
    const attention = Array.from({ length: 30 }, (_unused, index) => alertItem(index + 1));
    const view = wrap(
      <AttentionCentreScreen
        state={{ status: 'ready', data: modelWith(attention, 30), error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );

    // The top of the list is there the moment the screen opens...
    expect(view.getByText('Perimeter breach 1')).toBeTruthy();
    // ...and the bottom of it is not built yet, which is the whole point: the tap
    // that opens this screen used to wait for all thirty before showing any.
    expect(view.queryByText('Perimeter breach 30')).toBeNull();
  });

  it('reloads when the owner pulls the list down', () => {
    const onRetry = jest.fn();
    const view = wrap(
      <AttentionCentreScreen
        state={{
          status: 'ready',
          data: modelWith([alertItem(1)], 1),
          error: null,
          truncated: null,
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={onRetry}
      />,
    );

    const list = view.UNSAFE_getByType(FlatList);
    const refreshControl = list.props.refreshControl as { props: { onRefresh: () => void } };
    // The pull gesture itself, invoked the way the platform invokes it.
    refreshControl.props.onRefresh();

    expect(onRetry).toHaveBeenCalled();
  });

  it('spins the pull gesture while a reload is in flight, without blanking the list', () => {
    const view = wrap(
      <AttentionCentreScreen
        state={{
          status: 'ready',
          data: modelWith([alertItem(1)], 1),
          error: null,
          truncated: null,
          refreshing: true,
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );

    const list = view.UNSAFE_getByType(FlatList);
    expect((list.props.refreshControl as { props: { refreshing: boolean } }).props.refreshing).toBe(
      true,
    );
    expect(view.getByText('Perimeter breach 1')).toBeTruthy();
  });
});

describe('the attention centre admits when it is showing a prefix', () => {
  it('says how many of the open alerts are on screen when the rest are missing', () => {
    const view = wrap(
      <AttentionCentreScreen
        state={{
          status: 'ready',
          data: modelWith([alertItem(1), alertItem(2)], 78),
          error: null,
          truncated: null,
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );

    expect(
      view.getByText('Showing 2 of 78 open alerts. Open the Alerts tab for the rest.'),
    ).toBeTruthy();
  });

  it('stays quiet when the list already holds every open alert', () => {
    const view = wrap(
      <AttentionCentreScreen
        state={{
          status: 'ready',
          data: modelWith([alertItem(1), alertItem(2)], 2),
          error: null,
          truncated: null,
        }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );

    expect(view.queryByText(/open alerts\./)).toBeNull();
  });

  it('does not contradict its own all-clear when there is nothing to show', () => {
    const view = wrap(
      <AttentionCentreScreen
        // A rollup that names open alerts while the list is empty must not put
        // "Showing 0 of 78" directly under "Everything looks normal."
        state={{ status: 'ready', data: modelWith([], 78), error: null, truncated: null }}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );

    expect(view.getByText('Everything looks normal.')).toBeTruthy();
    expect(view.queryByText(/open alerts\./)).toBeNull();
  });

  it('offers the rest as a tap target once a route into Alerts is wired in', () => {
    const onOpenAlerts = jest.fn();
    const view = wrap(
      <AttentionCentreScreen
        state={{
          status: 'ready',
          data: modelWith([alertItem(1)], 78),
          error: null,
          truncated: null,
        }}
        onOpenAlerts={onOpenAlerts}
        onOpenAttention={jest.fn()}
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );

    fireEvent.press(
      view.getByText('Showing 1 of 78 open alerts. Open the Alerts tab for the rest.'),
    );
    expect(onOpenAlerts).toHaveBeenCalled();
  });
});
