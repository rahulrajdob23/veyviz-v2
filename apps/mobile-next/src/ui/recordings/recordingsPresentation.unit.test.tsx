import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { MobileRecordingDetail, MobileRecordingSummary } from '@veyviz/contracts';
import { RecordingDetailPresentation, RecordingDetailState } from './RecordingDetailPresentation';
import { RecordingsPresentation } from './RecordingsPresentation';

const summary: MobileRecordingSummary = {
  recordingId: 'recording-owner-1',
  camera: { resourceId: 'camera-resource-1', cameraId: 'camera-short-1' },
  location: { cameraName: 'North Entrance', floorName: 'Ground floor', siteName: 'HQ' },
  startedAt: '2026-07-22T08:00:00.000Z',
  endedAt: '2026-07-22T08:02:05.000Z',
  availability: 'available',
  freshness: { generatedAt: '2026-07-22T08:03:00.000Z', completeness: 'complete' },
  thumbnailPath: '/api/mobile/v1/recordings/recording-owner-1/thumbnail',
};

describe('G01 Recordings presentation', () => {
  it('renders owner labels and exact filters without raw IDs or unsupported actions', () => {
    const onOpen = jest.fn();
    const onCameraChange = jest.fn();
    render(
      <RecordingsPresentation
        cameraOptions={[
          { resourceId: summary.camera.resourceId, name: summary.location.cameraName },
        ]}
        cameraResourceId={summary.camera.resourceId}
        hasMore={false}
        loadingMore={false}
        refreshing={false}
        rows={[summary]}
        siteLabel="HQ"
        window="24h"
        onCameraChange={onCameraChange}
        onLoadMore={jest.fn()}
        onOpenRecording={onOpen}
        onRefresh={jest.fn()}
        onRetry={jest.fn()}
        onWindowChange={jest.fn()}
        renderThumbnail={() => <Text>Authorized thumbnail</Text>}
      />,
    );

    expect(screen.getAllByText('North Entrance').length).toBeGreaterThan(0);
    expect(screen.getByText('Ground floor / HQ')).toBeTruthy();
    expect(screen.getByText('Authorized thumbnail')).toBeTruthy();
    expect(screen.queryByText('camera-resource-1')).toBeNull();
    expect(screen.queryByText('Export')).toBeNull();
    expect(screen.queryByText('Share')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: /Open North Entrance recording/ }));
    expect(onOpen).toHaveBeenCalledWith('recording-owner-1');
    fireEvent.press(screen.getByRole('button', { name: 'All cameras recording filter' }));
    expect(onCameraChange).toHaveBeenCalledWith(null);
  });

  it('does not offer retry for an authoritative denied state', () => {
    render(
      <RecordingsPresentation
        cameraOptions={[]}
        cameraResourceId={null}
        failure={{ kind: 'denied', message: 'This account is not authorized.' }}
        hasMore={false}
        loadingMore={false}
        refreshing={false}
        rows={[]}
        siteLabel="HQ"
        window="24h"
        onCameraChange={jest.fn()}
        onLoadMore={jest.fn()}
        onOpenRecording={jest.fn()}
        onRefresh={jest.fn()}
        onRetry={jest.fn()}
        onWindowChange={jest.fn()}
        renderThumbnail={() => null}
      />,
    );
    expect(screen.getByText('Access restricted')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry recordings' })).toBeNull();
  });
});

describe('Recording Detail presentation', () => {
  const detail: MobileRecordingDetail = {
    ...summary,
    clipPath: '/api/mobile/v1/recordings/recording-owner-1/clip',
    relationship: {
      cameraResourceId: summary.camera.resourceId,
      alertId: 'alert-owner-1',
      relation: 'direct',
    },
  };

  it('shows private media and exact owner relationships only', () => {
    const onCamera = jest.fn();
    const onAlert = jest.fn();
    render(
      <RecordingDetailPresentation
        detail={detail}
        media={<Text>Private clip player</Text>}
        onBack={jest.fn()}
        onOpenAlert={onAlert}
        onOpenCamera={onCamera}
      />,
    );
    expect(screen.getByText('Private clip player')).toBeTruthy();
    expect(screen.getAllByText('North Entrance').length).toBeGreaterThan(0);
    expect(screen.queryByText('recording-owner-1')).toBeNull();
    expect(screen.queryByText('Export')).toBeNull();
    expect(screen.queryByText('Share')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Open camera North Entrance' }));
    fireEvent.press(screen.getByRole('button', { name: 'Open related alert' }));
    expect(onCamera).toHaveBeenCalledTimes(1);
    expect(onAlert).toHaveBeenCalledTimes(1);
  });

  it('distinguishes a missing recording and omits retry', () => {
    render(
      <RecordingDetailState
        kind="missing"
        message="This recording no longer exists."
        onBack={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(screen.getByText('Recording not found')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry recording detail' })).toBeNull();
  });
});
