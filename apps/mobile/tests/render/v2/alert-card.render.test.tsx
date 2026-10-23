// apps/mobile/tests/render/v2/alert-card.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { StatusPill } from '../../../src/redesign-v2/design-system/components';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AlertCard } from '../../../src/redesign-v2/alerts/components/AlertCard';
import { projectAlert, type ProjectedAlert } from '../../../src/redesign-v2/alerts/alertProjection';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

// `formatAlertAge` measures against the real clock, so the fixture is relative
// rather than a frozen literal that would drift into "2d" and then "37d".
const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

const baseAlert: ProjectedAlert = {
  id: 'alert-1',
  title: 'Perimeter breach',
  severity: 'critical',
  status: 'open',
  isWatchlistMatch: false,
  watchlistPersonName: null,
  cameraName: 'Main Gate',
  location: 'HQ \u00B7 Entrance',
  occurredAt: null,
  acknowledgedAt: null,
  hasPreview: false,
  hasClip: false,
};

describe('v2 AlertCard', () => {
  it('shows the alert title, camera, and human location, and opens on tap', () => {
    const onPress = jest.fn();
    const view = wrap(<AlertCard alert={baseAlert} onPress={onPress} />);
    expect(view.getByText('Perimeter breach')).toBeTruthy();
    expect(view.getByText('Main Gate')).toBeTruthy();
    expect(view.getByText('HQ \u00B7 Entrance')).toBeTruthy();
    fireEvent.press(view.getByRole('button'));
    expect(onPress).toHaveBeenCalledWith(baseAlert);
  });

  it('labels severity in human words, not the raw wire string', () => {
    const view = wrap(
      <AlertCard alert={{ ...baseAlert, severity: 'medium' }} onPress={jest.fn()} />,
    );
    expect(view.getByText('Medium')).toBeTruthy();
  });

  it('renders a dash for an unknown severity, never a fabricated label', () => {
    // A readable age is given so the only dash on the card is the severity's -
    // an unknown time renders a dash too, and the two must not be confused.
    const view = wrap(
      <AlertCard
        alert={{ ...baseAlert, severity: null, occurredAt: twoHoursAgo }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('\u2014')).toBeTruthy();
    expect(view.queryByText(/unknown severity|Unknown/)).toBeNull();
  });

  it('tells the owner who was matched on a watchlist alert, never a similarity score', () => {
    const view = wrap(
      <AlertCard
        alert={{ ...baseAlert, isWatchlistMatch: true, watchlistPersonName: 'Jordan Casey' }}
        onPress={jest.fn()}
      />,
    );
    expect(view.getByText('Matched: Jordan Casey')).toBeTruthy();
    expect(view.queryByText(/%/)).toBeNull();
  });

  it('speaks the matched name to a screen reader, not just the sighted card', () => {
    // TalkBack reads the row's accessibilityLabel, not the on-screen Text nodes -
    // a match visible to a sighted owner but absent from this string is a match
    // a blind owner never hears about.
    const view = wrap(
      <AlertCard
        alert={{ ...baseAlert, isWatchlistMatch: true, watchlistPersonName: 'Jordan Casey' }}
        onPress={jest.fn()}
      />,
    );
    const label = view.getByRole('button').props.accessibilityLabel as string;
    expect(label).toContain('Matched: Jordan Casey');
    expect(label).not.toMatch(/%/);
  });

  it('reports unavailable evidence when there is neither a still nor a clip', () => {
    // The list card shows only the thumbnail icon (D1's `a.thumbIcon`) - the words
    // live in its accessibility label, same as the D3 evidence viewer's own text.
    const view = wrap(<AlertCard alert={baseAlert} onPress={jest.fn()} />);
    expect(view.getByLabelText('No evidence available')).toBeTruthy();
    expect(view.queryByLabelText('Evidence is being prepared')).toBeNull();
  });

  it('offers to play video when a clip exists, and shows a still otherwise', () => {
    const clip = wrap(<AlertCard alert={{ ...baseAlert, hasClip: true }} onPress={jest.fn()} />);
    expect(clip.getByLabelText('Play video')).toBeTruthy();

    const still = wrap(
      <AlertCard alert={{ ...baseAlert, hasPreview: true }} onPress={jest.fn()} />,
    );
    expect(still.getByLabelText('Still image')).toBeTruthy();
  });

  it('never renders a raw occurred-at timestamp unformatted, and never blank when absent', () => {
    // The card carries age as a compact token (30px of room); the exact time
    // lives in the screen-reader label and on the detail screen. Both halves
    // are asserted, because dropping either is how a raw ISO string or a blank
    // gets onto the card unnoticed.
    const known = wrap(
      <AlertCard alert={{ ...baseAlert, occurredAt: twoHoursAgo }} onPress={jest.fn()} />,
    );
    expect(known.getByText('2h')).toBeTruthy();
    expect(known.queryByText(twoHoursAgo)).toBeNull();
    expect(known.queryByText(/\d{4}-\d{2}-\d{2}T/)).toBeNull();

    const unknown = wrap(<AlertCard alert={baseAlert} onPress={jest.fn()} />);
    expect(unknown.getByText('—')).toBeTruthy();
    expect(unknown.getByLabelText(/Time unknown/)).toBeTruthy();
  });

  // The decisive test for this queue. On this tenant the night is 77 High rows
  // and a single Critical one, and while both carried the same tone and the same
  // glyph the one row that mattered was invisible in the column - the owner had
  // to read 78 small words to find it.
  //
  // Hue is deliberately the last thing asserted here and must never become the
  // only one. In the light palette the two accents sit at almost the same
  // darkness (tokens.ts), which is exactly the difference red-green colour
  // blindness, greyscale and direct sunlight all remove. The glyph and the word
  // are what actually separate the rows; the colour only reinforces them.
  it('paints a High row differently from a Critical row, by more than colour', () => {
    const critical = wrap(<AlertCard alert={baseAlert} onPress={jest.fn()} />);
    const high = wrap(<AlertCard alert={{ ...baseAlert, severity: 'high' }} onPress={jest.fn()} />);

    const criticalPill = critical.UNSAFE_getByType(StatusPill).props;
    const highPill = high.UNSAFE_getByType(StatusPill).props;

    // Shape: the difference that survives greyscale.
    expect(highPill.icon).not.toBe(criticalPill.icon);
    // Word: on screen, and spoken to a screen reader that sees no pill at all.
    expect(criticalPill.label).toBe('Critical');
    expect(highPill.label).toBe('High');
    expect(critical.getByRole('button').props.accessibilityLabel).toContain('Critical alert');
    expect(high.getByRole('button').props.accessibilityLabel).toContain('High alert');
    // Colour: third, never alone.
    expect(highPill.tone).not.toBe(criticalPill.tone);
  });
});

it('configured replay alert keeps an independent visible marker beside a truncated long title', () => {
  const typeLabel = 'configured_zone_12 '.repeat(8).trim();
  const alert = projectAlert({ id: 'configured-event', typeKey: 'tenant_custom', typeLabel, testReplay: true, severity: 'high', status: 'new', hasPreview: false, hasClip: false }, { camera: new Map(), site: new Map(), zone: new Map() });
  if (!alert) throw new Error('Expected an identifiable alert');
  const view = wrap(<AlertCard alert={alert} onPress={jest.fn()} />);
  const marker = view.getByText('TEST REPLAY');
  const title = view.getByText(`TEST REPLAY — ${typeLabel}`);
  expect(marker).not.toBe(title);
  expect(marker.props.numberOfLines).toBeUndefined();
  expect(title.props.numberOfLines).toBe(2);
  expect(view.getByRole('button').props.accessibilityLabel).toContain(`TEST REPLAY — ${typeLabel}`);
});
