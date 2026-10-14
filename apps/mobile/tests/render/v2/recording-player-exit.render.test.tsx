import React from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { RecordingPlayerScreen } from '../../../src/redesign-v2/more/RecordingPlayerScreen';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

const mockStartPlayback = jest.fn();
jest.mock('../../../src/services/mobileRecordingPlaybackRuntime', () => ({
  createExpoRecordingPlaybackRuntimeFromEnv: (onSource: (source: undefined) => void) => ({
    startPlayback: (input: unknown) => mockStartPlayback(input, onSource),
    clear: () => onSource(undefined),
  }),
}));
jest.mock('../../../src/native/media/NativeRecordingVideoSurface', () => ({
  NativeRecordingVideoSurface: () => require('react').createElement(
    require('react-native').Text,
    { testID: 'recording-native-surface' },
    'Native recording',
  ),
}));

const services = {
  session: { accessToken: 'private-token', tenantId: 'tenant-a' },
  api: {}, sites: [], onOpenAccount: jest.fn(),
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
  beforeEach(() => mockStartPlayback.mockReset());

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
      await waitFor(() => expect(view.getByText('Could not open recording')).toBeTruthy());
      fireEvent.press(view.getByLabelText('Close recording'));
      expect(goBack).toHaveBeenCalledTimes(1);
    } finally {
      dimensions.mockRestore();
    }
  });

  it('shows a repeated playback failure and can retry again into the native source', async () => {
    mockStartPlayback
      .mockResolvedValueOnce({ ok: false, error: { message: 'First failure.' } })
      .mockResolvedValueOnce({ ok: false, error: { message: 'Still unavailable.' } })
      .mockImplementationOnce((_input: unknown, onSource: (source: unknown) => void) => {
        onSource({ uri: 'https://example.invalid/clip', headers: {}, contentType: 'progressive', useCaching: false });
        return Promise.resolve({ ok: true, data: { recordingId: 'recording-1', status: 'ready' } });
      });
    const view = screen(jest.fn());
    await waitFor(() => expect(view.getByText('First failure.')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Try again'));
    await waitFor(() => expect(view.getByText('Still unavailable.')).toBeTruthy());
    expect(view.getByLabelText('Try again')).toBeTruthy();
    fireEvent.press(view.getByLabelText('Try again'));
    await waitFor(() => expect(view.getByTestId('recording-native-surface')).toBeTruthy());
    expect(mockStartPlayback).toHaveBeenCalledTimes(3);
  });

  it('keeps a rejected retry visible without exposing the rejection text', async () => {
    mockStartPlayback
      .mockResolvedValueOnce({ ok: false, error: { message: 'Connection failed.' } })
      .mockRejectedValueOnce(new Error('private transport details'));
    const view = screen(jest.fn());
    await waitFor(() => expect(view.getByText('Connection failed.')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Try again'));
    await waitFor(() => expect(view.getByText('Could not open this recording. Check your connection and try again.')).toBeTruthy());
    expect(view.queryByText('private transport details')).toBeNull();
    expect(view.getByLabelText('Try again')).toBeTruthy();
  });
});
