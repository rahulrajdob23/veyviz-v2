import React from 'react';
import { Alert } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { RawLiveVideoView } from '../../../src/native/media/NativeLiveVideoSurface';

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
