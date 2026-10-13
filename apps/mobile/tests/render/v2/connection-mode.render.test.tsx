import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import {
  NativeLiveVideoSurface,
  RawLiveVideoView,
} from '../../../src/native/media/NativeLiveVideoSurface';

jest.mock('react-native-webrtc', () => ({ RTCView: 'RTCView' }));

test('badge follows active route, explains it on tap, and clears unavailable statistics', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const view = render(<RawLiveVideoView />);
  expect(view.getByText('Connecting')).toBeTruthy();
  view.rerender(<RawLiveVideoView streamUrl="local-stream" connectionMode="Cloud relay · TURN" />);
  fireEvent.press(view.getByRole('button', { name: /Cloud relay · TURN/ }));
  expect(alert).toHaveBeenCalledWith(
    'Cloud relay · TURN',
    expect.stringContaining('network relay'),
  );
  view.rerender(<RawLiveVideoView streamUrl="local-stream" connectionMode="P2P · Direct" />);
  expect(view.getByText('P2P · Direct')).toBeTruthy();
  expect(view.queryByText('Cloud relay · TURN')).toBeNull();
  view.rerender(
    <RawLiveVideoView streamUrl="local-stream" connectionMode="Connection mode unknown" />,
  );
  expect(view.getByText('Connection mode unknown')).toBeTruthy();
  alert.mockRestore();
});

test('grid opt-out removes transport and duplicate startup copy without changing the media fit', () => {
  const view = render(
    <RawLiveVideoView
      streamUrl="local-stream"
      connectionMode="Cloud relay · TURN"
      objectFit="contain"
      showConnectionBadge={false}
      startupSlow
    />,
  );
  expect(view.queryByText('Cloud relay · TURN')).toBeNull();
  expect(view.queryByText('Taking longer than expected')).toBeNull();
  expect(view.UNSAFE_getByType('RTCView' as never).props.objectFit).toBe('contain');
  view.rerender(<RawLiveVideoView startupSlow />);
  expect(view.getByText('Connecting')).toBeTruthy();
  expect(view.getByText('Taking longer than expected')).toBeTruthy();
});

test('fullscreen retains connection diagnostics and whole-frame video', () => {
  const view = render(
    <NativeLiveVideoSurface
      streamUrl="local-stream"
      connectionMode="P2P · Direct"
      onClose={jest.fn()}
    />,
  );
  expect(view.getByText('P2P · Direct')).toBeTruthy();
  expect(view.UNSAFE_getByType('RTCView' as never).props.objectFit).toBe('contain');
});
