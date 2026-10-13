// apps/mobile/tests/render/v2/ds-resource-boundary-scroll.render.test.tsx
//
// Three things ResourceBoundary used to get wrong on its own, proven here:
//
// 1. Its ready-state box had no way to take a bounded height, so a FlatList
//    placed inside it (Notifications, Recordings, Reports) believed it was
//    already showing everything and never scrolled past the first screenful.
// 2. A capped list said "more not loaded" with nothing pressable under it on
//    half the screens that show that sentence - a dead end in the owner's
//    own words for what "not loaded" meant on Alerts.
// 3. Every empty state - including ones that are a real problem, like "no
//    cameras yet" for a tenant that has cameras - wore the same green
//    all-clear checkmark as a screen that is genuinely calm, through a
//    Material glyph name ("check-circle") the design does not even define.
import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import { ResourceBoundary } from '../../../src/redesign-v2/design-system/components';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import type { ResourceState } from '../../../src/redesign-v2/state/resourceState';

function wrap(node: React.ReactElement) {
  return render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);
}

const READY: ResourceState<string[]> = {
  status: 'ready',
  data: ['row-1'],
  error: null,
  truncated: null,
};

const PARTIAL: ResourceState<string[]> = {
  status: 'partial',
  data: ['row-1'],
  error: null,
  truncated: { shown: 1 },
};

const EMPTY: ResourceState<string[]> = {
  status: 'empty',
  data: null,
  error: null,
  truncated: null,
};

function flatStyles(style: unknown): Record<string, unknown>[] {
  const list = Array.isArray(style) ? style : [style];
  return list.filter((entry): entry is Record<string, unknown> => Boolean(entry));
}

describe('ResourceBoundary ready-state box', () => {
  it('stays auto-height by default, the shape every ScrollView-hosted caller needs', () => {
    const view = wrap(
      <ResourceBoundary emptyBody="body" emptyTitle="title" state={READY}>
        {(rows) => <Text>{`rows:${rows.length}`}</Text>}
      </ResourceBoundary>,
    );
    const root = view.toJSON() as { props: { style: unknown } };
    expect(flatStyles(root.props.style).some((s) => s.flex === 1)).toBe(false);
  });

  it('takes a bounded height when a caller passes flex: 1, so the list inside it can scroll', () => {
    const view = wrap(
      <ResourceBoundary emptyBody="body" emptyTitle="title" state={READY} style={{ flex: 1 }}>
        {(rows) => <Text>{`rows:${rows.length}`}</Text>}
      </ResourceBoundary>,
    );
    const root = view.toJSON() as { props: { style: unknown } };
    expect(flatStyles(root.props.style).some((s) => s.flex === 1)).toBe(true);
  });
});

describe('ResourceBoundary "more not loaded" banner', () => {
  it('says nothing changed for a screen that has not asked for the button', () => {
    const view = wrap(
      <ResourceBoundary emptyBody="body" emptyTitle="title" state={PARTIAL}>
        {(rows) => <Text>{`rows:${rows.length}`}</Text>}
      </ResourceBoundary>,
    );
    expect(view.getByText('Showing 1 · more not loaded')).toBeTruthy();
    expect(view.queryByText('Show older')).toBeNull();
  });

  it('renders a working "Show older" button right under the sentence that raised it', () => {
    const onLoadMore = jest.fn();
    const view = wrap(
      <ResourceBoundary
        emptyBody="body"
        emptyTitle="title"
        hasMore
        onLoadMore={onLoadMore}
        state={PARTIAL}
      >
        {(rows) => <Text>{`rows:${rows.length}`}</Text>}
      </ResourceBoundary>,
    );
    fireEvent.press(view.getByText('Show older'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('disables the button while an older page is already loading', () => {
    const view = wrap(
      <ResourceBoundary
        emptyBody="body"
        emptyTitle="title"
        hasMore
        loadingMore
        onLoadMore={jest.fn()}
        state={PARTIAL}
      >
        {(rows) => <Text>{`rows:${rows.length}`}</Text>}
      </ResourceBoundary>,
    );
    expect(view.getByRole('button', { name: 'Show older' }).props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: true }),
    );
  });
});

describe('ResourceBoundary empty state icon', () => {
  it('no longer falls back to the Material glyph the design does not define', () => {
    const view = wrap(
      <ResourceBoundary emptyBody="Nothing here yet." emptyTitle="No rows" state={EMPTY} />,
    );
    // jest.setup.ts renders a Material fallback as a <Text> carrying its name -
    // finding it back would prove the old, undefined "check-circle" glyph ran.
    expect(view.queryByText('check-circle')).toBeNull();
    expect(view.getByText('No rows')).toBeTruthy();
  });

  it('lets a screen where empty is bad news pass its own shape instead of the all-clear tick', () => {
    const view = wrap(
      <ResourceBoundary
        emptyBody="Nothing here yet."
        emptyIcon="videocam"
        emptyTitle="No cameras yet"
        state={EMPTY}
      />,
    );
    // "videocam" is a Material-only name (see icon.render.test.tsx) - seeing it
    // rendered as text proves the caller's shape reached the icon, not the
    // default checkmark.
    expect(view.getByText('videocam')).toBeTruthy();
  });
});
