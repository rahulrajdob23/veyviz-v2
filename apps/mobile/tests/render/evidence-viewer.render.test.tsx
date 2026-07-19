import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
jest.mock('../../src/native/media/NativeAlertEvidenceVideoSurface', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    NativeAlertEvidenceVideoSurface: (props: { label: string }) =>
      React.createElement(View, {
        accessibilityLabel: `${props.label} protected video evidence`,
        testID: 'evidence-viewer.video',
      }),
  };
});

import {
  EvidenceViewerScreen,
  type EvidenceViewerScreenProps,
} from '../../src/native/screens/EvidenceViewerScreen';

function fixture(
  evidence: Partial<EvidenceViewerScreenProps['evidence']> = {},
  props: Partial<EvidenceViewerScreenProps> = {},
): EvidenceViewerScreenProps {
  return {
    evidence: {
      alertId: 'alert-1',
      title: 'Restricted-area activity',
      severity: 'high',
      cameraId: 'camera-1',
      location: 'Main site / Ground floor',
      occurredAt: '17 Jul 2026, 10:30',
      hasPreview: false,
      hasClip: false,
      timeline: [],
      ...evidence,
    },
    onBack: jest.fn(),
    ...props,
  };
}

describe('EvidenceViewerScreen truthful media states', () => {
  it('renders neither-media without fabricated recording or capture frames', () => {
    const result = render(<EvidenceViewerScreen {...fixture()} />);

    expect(result.getByText('No media evidence')).toBeTruthy();
    expect(result.getByText('This alert has no still or video evidence.')).toBeTruthy();
    expect(
      result.getByText('No additional evidence captures were returned for this alert.'),
    ).toBeTruthy();
    expect(result.queryByText('REC')).toBeNull();
    expect(result.queryByText('Capture sequence')).toBeNull();
  });

  it('renders still-only evidence without video download or share actions', () => {
    const result = render(
      <EvidenceViewerScreen
        {...fixture(
          { hasPreview: true },
          { previewUri: 'file:///private/alert-1-preview.jpg', previewState: 'ready' },
        )}
      />,
    );

    expect(result.getByText('Still evidence')).toBeTruthy();
    expect(result.getByTestId('evidence-viewer.preview')).toBeTruthy();
    expect(result.queryByText('Download video evidence')).toBeNull();
    expect(result.queryByText('Share video evidence')).toBeNull();
  });

  it('renders clip-only evidence with an explicit protected playback action', () => {
    const onPlayClip = jest.fn();
    const result = render(
      <EvidenceViewerScreen {...fixture({ hasClip: true }, { onPlayClip, clipState: 'idle' })} />,
    );

    expect(result.getByText('Video evidence')).toBeTruthy();
    fireEvent.press(result.getByTestId('evidence-viewer.play-clip'));
    expect(onPlayClip).toHaveBeenCalledTimes(1);
  });

  it('renders both media forms and mounts native clip controls after fresh preparation', () => {
    const result = render(
      <EvidenceViewerScreen
        {...fixture(
          { hasPreview: true, hasClip: true },
          {
            previewUri: 'file:///private/alert-1-preview.jpg',
            clipSource: { uri: 'file:///private/alert-1-clip.mp4' },
          },
        )}
      />,
    );

    expect(result.getByText('Still + video evidence')).toBeTruthy();
    expect(result.getByTestId('evidence-viewer.video')).toBeTruthy();
    expect(result.queryByTestId('evidence-viewer.play-clip')).toBeNull();
  });
});
