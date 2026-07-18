import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import {
  LiveScreen,
  calculateLiveGridLayout,
} from '../../src/native/screens/LiveScreen';

jest.mock('../../src/native/hooks/useNativeSdPreview', () => ({
  useNativeSdPreview: () => ({ status: 'idle' }),
}));

describe('LiveScreen rendered interactions', () => {
  it('reduces columns when content width or accessibility text cannot fit readable cards', () => {
    expect(calculateLiveGridLayout(390, 1)).toMatchObject({ columnCount: 2, cardWidth: 171 });
    expect(calculateLiveGridLayout(390, 1.5).columnCount).toBe(1);
    expect(calculateLiveGridLayout(768, 1.5).columnCount).toBe(2);
    expect(calculateLiveGridLayout(1180, 1).columnCount).toBe(4);
  });

  it('clears camera search through an accessible deterministic control', () => {
    const onCameraPress = jest.fn();
    const result = render(
      <LiveScreen
        embedded
        onCameraPress={onCameraPress}
        previewEnabled={false}
        scopeLabel="Test site"
        zones={[
          {
            cameras: [
              {
                agentId: 'agent-1',
                cameraId: 'cam-1',
                id: 'resource-1',
                label: 'Lobby Camera',
                status: 'live',
              },
            ],
            id: 'zone-1',
            statusLabel: '1 ONLINE',
            title: 'Lobby',
          },
        ]}
      />,
    );

    const search = result.getByTestId('live.search.input');
    fireEvent.changeText(search, 'Lobby');
    expect(search.props.value).toBe('Lobby');

    fireEvent.press(result.getByTestId('live.search.clear'));
    expect(result.getByTestId('live.search.input').props.value).toBe('');

    fireEvent.press(result.getByTestId('live.camera.card.resource-1'));
    expect(onCameraPress).toHaveBeenCalledWith(
      expect.objectContaining({ cameraId: 'cam-1', id: 'resource-1', label: 'Lobby Camera' }),
    );
  });

  it('renders long camera identity separately from Preview Off state without duplicate connecting copy', () => {
    const result = render(
      <LiveScreen
        embedded
        previewMode="off"
        scopeLabel="Test site"
        zones={[
          {
            cameras: [
              {
                agentId: 'agent-1',
                cameraId: 'cam-1',
                id: 'resource-1',
                label: 'Extremely Long North Perimeter Loading Bay Security Camera Name',
                status: 'live',
              },
            ],
            id: 'zone-1',
            statusLabel: '1 ONLINE',
            title: 'North Perimeter Loading Bay With A Long Name',
          },
        ]}
      />,
    );

    expect(
      result.getByText('Extremely Long North Perimeter Loading Bay Security Camera Name'),
    ).toBeTruthy();
    expect(result.getByText('PREVIEW OFF')).toBeTruthy();
    expect(result.getByText('Previews are disabled.')).toBeTruthy();
    expect(result.queryByText('SECURE PREVIEW CONNECTING')).toBeNull();
  });

  it('exposes Live, Data saver, and Off as an optional controlled policy', () => {
    const onPreviewModeChange = jest.fn();
    const result = render(
      <LiveScreen
        embedded
        onPreviewModeChange={onPreviewModeChange}
        previewMode="data-saver"
        scopeLabel="Test site"
        zones={[]}
      />,
    );

    expect(result.getByLabelText('Use low-data still previews').props.accessibilityState).toEqual({
      selected: true,
    });
    fireEvent.press(result.getByLabelText('Turn grid previews off'));
    expect(onPreviewModeChange).toHaveBeenCalledWith('off');
  });
});
