import React from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { RecordingPlayerScreen } from '../../../src/redesign-v2/more/RecordingPlayerScreen';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

const mockStartPlayback = jest.fn();
jest.mock('../../../src/services/mobileRecordingPlaybackRuntime', () => ({
  recordingPlaybackUrl: (_base: string, id: string) => `https://staging.veyviz.com/api/mobile/v1/recordings/${encodeURIComponent(id)}/clip`,
  createExpoRecordingPlaybackRuntimeFromEnv: (onSource: (source: undefined) => void) => ({
    startPlayback: (input: unknown) => mockStartPlayback(input),
    clear: () => onSource(undefined),
  }),
}));

const services = {
  session: { accessToken: 'private-token', tenantId: 'tenant-a' },
  access: { granted: ['recordings'] },
  api: { getRecordingDetail: jest.fn().mockResolvedValue({ ok: true, data: { recording: { id: 'recording-1', cameraName: 'Entrance', hasClip: true } } }) },
  names: { camera: new Map(), site: new Map(), zone: new Map() }, sites: [], onOpenAccount: jest.fn(),
};

function screen(goBack: jest.Mock) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <RecordingPlayerScreen
          navigation={{ goBack } as never}
          route={{ params: { recordingId: 'recording-1' } }}
        />
      </ServicesProvider>
    </ThemeProvider>,
  );
}

describe('recording player exit while landscape chrome is hidden', () => {
  it('keeps an accessible 44dp exit while protected playback is loading', () => {
    const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 1600, height: 720, scale: 2, fontScale: 1 } as ReturnType<typeof Dimensions.get>);
    mockStartPlayback.mockImplementation(() => new Promise(() => undefined));
    try {
      const goBack = jest.fn();
      const view = screen(goBack);
      const close = view.getByLabelText('Close recording');
      expect(StyleSheet.flatten(close.props.style).minHeight).toBeGreaterThanOrEqual(44);
      fireEvent.press(close);
      expect(goBack).toHaveBeenCalledTimes(1);
    } finally {
      dimensions.mockRestore();
    }
  });

  it('keeps the same exit after an authorization or playback failure', async () => {
    const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 1600, height: 720, scale: 2, fontScale: 1 } as ReturnType<typeof Dimensions.get>);
    mockStartPlayback.mockResolvedValue({ ok: false, error: { message: 'Recording is unavailable.' } });
    try {
      const goBack = jest.fn();
      const view = screen(goBack);
      fireEvent.press(await view.findByText('Play recording'));
      await waitFor(() => expect(view.getByText('Could not open recording')).toBeTruthy());
      fireEvent.press(view.getByLabelText('Close recording'));
      expect(goBack).toHaveBeenCalledTimes(1);
    } finally {
      dimensions.mockRestore();
    }
  });
});
