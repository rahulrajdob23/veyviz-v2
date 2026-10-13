// apps/mobile/tests/render/v2/ds-resource-boundary-stale-empty.render.test.tsx
//
// The most dangerous screen this app can draw is a calm one. An Alerts tab that
// was already quiet when the connection went kept the green tick and "No alerts
// right now" with nothing at all saying the numbers had stopped arriving - a
// security app answering "everything is fine" at the one moment nobody knows
// whether it is. "There is nothing to show" and "we could not ask" now read
// differently.
import { render } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import { ResourceBoundary } from '../../../src/redesign-v2/design-system/components';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { resolveResourceState } from '../../../src/redesign-v2/state/resourceState';

function boundary(stale: boolean) {
  // Built through the real resolver, not by hand: the flag was being dropped on
  // the way in, so a state assembled in the test would have proved nothing.
  const state = resolveResourceState<string[]>({
    result: { ok: true, data: [] },
    isEmpty: (rows) => rows.length === 0,
    isStale: stale,
  });
  return render(
    <ThemeProvider scheme="dark">
      <ResourceBoundary
        state={state}
        emptyTitle="No alerts right now"
        emptyBody="Nothing needs reviewing for the places you can see."
      >
        {(rows: string[]) => <Text>{`rows:${rows.length}`}</Text>}
      </ResourceBoundary>
    </ThemeProvider>,
  );
}

describe('ResourceBoundary on an empty list that could not be refreshed', () => {
  it('warns the all-clear may be out of date instead of showing it bare', () => {
    const view = boundary(true);

    expect(view.getByText('Showing saved information · may be out of date')).toBeTruthy();
    expect(view.getByText('No alerts right now')).toBeTruthy();
  });

  it('leaves a genuinely quiet tab reassuring, with no warning invented', () => {
    const view = boundary(false);

    expect(view.getByText('No alerts right now')).toBeTruthy();
    expect(view.queryByText('Showing saved information · may be out of date')).toBeNull();
  });
});
