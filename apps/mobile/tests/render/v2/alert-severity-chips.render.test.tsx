import React from 'react';
import { render, within } from '@testing-library/react-native';

import { AlertChipRail } from '../../../src/redesign-v2/alerts/components/AlertChipRail';
import { buildSeverityChips } from '../../../src/redesign-v2/alerts/alertFilters';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';

// The real bySeverity aggregate for this tenant: 77 high, 1 medium, no critical.
// This is the exact shape that used to draw 77 identically-red "High" chips
// beside a Critical chip that looked no different, so the day a genuine Critical
// arrived nothing on screen would have changed.
const FACETS = {
  bySeverity: [
    { severity: 'high', count: 77 },
    { severity: 'medium', count: 1 },
  ],
  byCategory: null,
};

const flatten = (style: unknown): Record<string, unknown> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.flat(Infinity).filter(Boolean))
    : ((style ?? {}) as Record<string, unknown>);

const renderRail = (scheme: 'light' | 'dark', selected: 'all' | 'critical' | 'high' = 'all') =>
  render(
    <ThemeProvider scheme={scheme}>
      <AlertChipRail
        accessibilityLabel="Filter alerts by urgency"
        chips={buildSeverityChips(FACETS, selected)}
        onSelect={() => {}}
        showCounts
      />
    </ThemeProvider>,
  );

describe('severity chips separate Critical from High', () => {
  it.each(['light', 'dark'] as const)(
    'draws Critical and High differently in the %s theme, not one flat red',
    (scheme) => {
      const view = renderRail(scheme);
      const critical = flatten(view.getByTestId('alert-chip-critical').props.style);
      const high = flatten(view.getByTestId('alert-chip-high').props.style);
      // The whole point. If a future edit paints both chips the same way again,
      // this is the assertion that stops it.
      expect(critical.backgroundColor).not.toBe(high.backgroundColor);
    },
  );

  it('marks Critical - and only Critical - with a glyph, so the difference is not colour alone', () => {
    const view = renderRail('light');
    // Exactly one mark in the whole rail: Critical never loses it, and High,
    // Medium, Low and All never gain one.
    expect(view.getAllByTestId(/^alert-chip-mark-/)).toHaveLength(1);
    expect(view.getByTestId('alert-chip-mark-critical')).toBeTruthy();
  });

  it('keeps the two apart when either one is the selected chip', () => {
    for (const selected of ['critical', 'high'] as const) {
      const view = renderRail('light', selected);
      const critical = flatten(view.getByTestId('alert-chip-critical').props.style);
      const high = flatten(view.getByTestId('alert-chip-high').props.style);
      expect(critical.backgroundColor).not.toBe(high.backgroundColor);
      expect(view.getAllByTestId(/^alert-chip-mark-/)).toHaveLength(1);
    }
  });

  it('still names every severity and shows the counts the rail is tapped for', () => {
    const view = renderRail('light');
    expect(view.getByText('Critical')).toBeTruthy();
    expect(view.getByText('High')).toBeTruthy();
    expect(within(view.getByTestId('alert-chip-high')).getByText('77')).toBeTruthy();
    // Scoped to the Critical chip on purpose: Low is also 0 here, and "0" appearing
    // twice in this rail is right - two severities really do have nothing in them.
    // No bucket in the aggregate is the server saying "none", a real zero, not the
    // dash that stands for an unreadable count.
    expect(within(view.getByTestId('alert-chip-critical')).getByText('0')).toBeTruthy();
  });
});
