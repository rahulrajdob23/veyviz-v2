// apps/mobile/tests/render/v2/recording-card-availability.render.test.tsx
//
// A not-ready recording used to dim to half opacity across the whole row,
// taking its own "Not ready" explanation down with it, and a screen reader
// heard only camera + time for a row it could not open. This pins that the
// availability word reaches the accessible name and that the name and time
// text stay readable.
import React from 'react';
import { render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { RecordingCard } from '../../../src/redesign-v2/more/components/RecordingCard';
import type { RecordingListItem } from '../../../src/redesign-v2/more/recordingProjection';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

const notReady: RecordingListItem = {
  id: 'r-1',
  cameraName: 'Main Gate',
  startedAt: '2026-07-31T10:00:00.000Z',
  durationSeconds: 60,
  hasClip: false,
};

describe('RecordingCard availability', () => {
  it('says why a not-ready recording cannot open, in the accessible label', () => {
    const view = wrap(<RecordingCard recording={notReady} onPress={jest.fn()} />);
    const label = view.getByRole('button').props.accessibilityLabel as string;
    expect(label).toContain('Not ready');
  });

  it('does not dim the whole row for a not-ready recording', () => {
    const view = wrap(<RecordingCard recording={notReady} onPress={jest.fn()} />);
    const pressable = view.getByRole('button');
    const style = [pressable.props.style].flat();
    for (const layer of style) {
      expect(layer?.opacity).toBeUndefined();
    }
  });

  it('still marks a ready recording as Ready in its label', () => {
    const view = wrap(
      <RecordingCard recording={{ ...notReady, hasClip: true }} onPress={jest.fn()} />,
    );
    const label = view.getByRole('button').props.accessibilityLabel as string;
    expect(label).toContain('Ready');
  });
});
