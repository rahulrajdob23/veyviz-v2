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

describe('ResourceBoundary when updated terms are waiting to be accepted', () => {
  const TERMS: ResourceState<string[]> = {
    status: 'terms',
    data: null,
    error: { code: 'LEGAL_ACCEPTANCE_REQUIRED', message: 'failed', retryable: false },
    truncated: null,
  };

  it('names the real hold-up instead of blaming Veyviz for it', () => {
    const view = wrap(
      <ResourceBoundary emptyBody="body" emptyTitle="title" onRetry={jest.fn()} state={TERMS}>
        {() => null}
      </ResourceBoundary>,
    );
    expect(view.getByText('Updated terms need accepting')).toBeTruthy();
    expect(view.queryByText(/on our side/)).toBeNull();
    // No status code, no internal reason key.
    expect(view.queryByText(/428|LEGAL_ACCEPTANCE_REQUIRED/)).toBeNull();
  });

  // The terms can only be accepted on the Veyviz website - this app has no
  // screen for it, and the gateway lets almost nothing else through until they
  // are. "Accept them, then try again" therefore sent the owner hunting round a
  // phone that cannot do it, with no idea where else to look.
  it('says where the terms can actually be accepted, which is not on this phone', () => {
    const view = wrap(
      <ResourceBoundary emptyBody="body" emptyTitle="title" onRetry={jest.fn()} state={TERMS}>
        {() => null}
      </ResourceBoundary>,
    );
    expect(view.getByText(/only be accepted on the Veyviz website/)).toBeTruthy();
  });

  it('leaves a working way back once the terms have been accepted', () => {
    // This is the one refusal the owner can clear themselves, so unlike a
    // permission wall it keeps its button - and keeps it even though the error
    // itself is marked not retryable, which is what used to remove it.
    const view = wrap(
      <ResourceBoundary emptyBody="body" emptyTitle="title" onRetry={jest.fn()} state={TERMS}>
        {() => null}
      </ResourceBoundary>,
    );
    expect(view.getByRole('button', { name: 'Try again' })).toBeTruthy();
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
