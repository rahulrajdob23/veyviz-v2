// apps/mobile/tests/render/v2/ds-resource-boundary-retrying.render.test.tsx
//
// Two defects fixed together, both about a screen going silent at the exact
// moment the owner needs it to say something:
//
// 1. "Try again" gave no sign a press had landed - no busy state at all - so
//    a second press was indistinguishable from the first and could discard
//    whatever the first request was about to return. `retrying` now disables
//    the button while the resource it belongs to is actually re-fetching.
// 2. A screen that puts `ResourceBoundary` inside its own scrolling content
//    used to get the "may be out of date" banner scrolled away with it. Four
//    screens now render `StaleNotice` themselves in a pinned header and pass
//    `hideStaleNotice` so the boundary underneath does not say it twice.
import { render } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import { ResourceBoundary, StaleNotice } from '../../../src/redesign-v2/design-system/components';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import type { ResourceState } from '../../../src/redesign-v2/state/resourceState';

function wrap(node: React.ReactElement) {
  return render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);
}

const ERROR: ResourceState<string[]> & { refreshing?: boolean } = {
  status: 'error',
  data: null,
  error: { code: 'HTTP_500', message: 'failed', retryable: true },
  truncated: null,
};

const STALE_PARTIAL: ResourceState<string[]> = {
  status: 'partial',
  data: ['row-1'],
  error: null,
  truncated: { shown: 1 },
  stale: true,
};

describe('ResourceBoundary "Try again" while a retry is in flight', () => {
  it('is pressable and un-disabled when nothing is happening', () => {
    const view = wrap(
      <ResourceBoundary emptyBody="body" emptyTitle="title" onRetry={jest.fn()} state={ERROR}>
        {() => null}
      </ResourceBoundary>,
    );
    expect(view.getByRole('button', { name: 'Try again' }).props.accessibilityState).toEqual(
      expect.objectContaining({ disabled: false }),
    );
  });

  it('disables itself so a second press cannot discard the first request', () => {
    const view = wrap(
      <ResourceBoundary
        emptyBody="body"
        emptyTitle="title"
        onRetry={jest.fn()}
        state={{ ...ERROR, refreshing: true }}
      >
        {() => null}
      </ResourceBoundary>,
    );
    const button = view.getByRole('button', { name: 'Try again' });
    expect(button.props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
  });
});

describe('ResourceBoundary hideStaleNotice', () => {
  it('says "may be out of date" once by default', () => {
    const view = wrap(
      <ResourceBoundary emptyBody="body" emptyTitle="title" state={STALE_PARTIAL}>
        {(rows) => <Text>{`rows:${rows.length}`}</Text>}
      </ResourceBoundary>,
    );
    expect(view.getByText('Showing saved information · may be out of date')).toBeTruthy();
  });

  it('stays silent when a caller already renders StaleNotice itself, so it is never said twice', () => {
    const view = wrap(
      <>
        <StaleNotice state={STALE_PARTIAL} />
        <ResourceBoundary emptyBody="body" emptyTitle="title" hideStaleNotice state={STALE_PARTIAL}>
          {(rows) => <Text>{`rows:${rows.length}`}</Text>}
        </ResourceBoundary>
      </>,
    );
    // Exactly one - getByText throws if the pinned copy and the suppressed
    // inline one both rendered it.
    expect(view.getByText('Showing saved information · may be out of date')).toBeTruthy();
  });
});
