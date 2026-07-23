import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import {
  DashboardScreen,
  dashboardFeedPlaybackPresentation,
  type DashboardScreenProps,
} from '../../src/native/screens/DashboardScreen';
import { LiveScreen } from '../../src/native/screens/LiveScreen';

jest.mock('../../src/native/hooks/useNativeSdPreview', () => ({
  useNativeSdPreview: () => ({ status: 'idle' }),
}));

function dashboardFixture(overrides: Partial<DashboardScreenProps> = {}): DashboardScreenProps {
  return {
    embedded: true,
    scopeLabel: 'Authorized site',
    systemHealthLabel: 'UNKNOWN',
    lastSyncLabel: 'Now',
    criticalAlertCount: 0,
    metrics: [],
    feeds: [],
    feedCount: 0,
    feedReturnedCount: 0,
    incidentCount: 0,
    incidents: [],
    plateHits: [],
    ...overrides,
  };
}

describe('truthful Live and Dashboard presentation', () => {
  it('shows unknown and unavailable Live camera truth without degraded or offline wording', () => {
    const result = render(
      <LiveScreen
        embedded
        previewEnabled={false}
        scopeLabel="Test site"
        zones={[
          {
            id: 'zone-1',
            title: 'Lobby',
            statusLabel: 'Status unavailable',
            cameras: [
              { id: 'unknown-1', cameraId: 'cam-1', label: 'Unknown Camera', status: 'unknown' },
              {
                id: 'unavailable-1',
                cameraId: 'cam-2',
                label: 'Unavailable Camera',
                status: 'unavailable',
              },
            ],
          },
        ]}
      />,
    );

    expect(result.getByText('STATUS UNKNOWN')).toBeTruthy();
    expect(result.getByText('UNAVAILABLE')).toBeTruthy();
    expect(result.queryByText('DEGRADED')).toBeNull();
    expect(result.queryByText('OFFLINE')).toBeNull();
  });

  it('hides inert standalone Live notification and account controls', () => {
    const result = render(<LiveScreen scopeLabel="Test site" zones={[]} />);
    expect(result.queryByLabelText('Live notifications unavailable')).toBeNull();
    expect(result.queryByLabelText('Operator account is available from settings')).toBeNull();
  });

  it('maps reason-coded Dashboard playback states to truthful customer states', () => {
    expect(
      dashboardFeedPlaybackPresentation({ online: true, playbackState: 'recovering' }),
    ).toMatchObject({ label: 'RECONNECTING', tone: 'warning' });
    expect(
      dashboardFeedPlaybackPresentation({
        online: true,
        playbackState: 'unavailable',
        playbackReason: 'permission_denied',
      }),
    ).toMatchObject({ label: 'LIVE ACCESS UNAVAILABLE', tone: 'critical' });
    expect(dashboardFeedPlaybackPresentation({ online: true }, 'paused')).toMatchObject({
      label: 'PREVIEW OFF',
    });
    expect(dashboardFeedPlaybackPresentation({ online: false })).toMatchObject({
      label: 'STATUS UNKNOWN',
      tone: 'warning',
    });
  });

  it('uses explicit live capability instead of inferring the action from camera health', () => {
    const onFeedPress = jest.fn();
    const result = render(
      <DashboardScreen
        {...dashboardFixture({
          feedCount: 1,
          feedReturnedCount: 1,
          feeds: [
            {
              id: 'resource-1',
              cameraId: 'cam-1',
              cameraLabel: 'Lobby Camera',
              online: false,
              canOpenLive: true,
              playbackState: 'recovering',
            },
          ],
          onFeedPress,
        })}
      />,
    );

    expect(result.getByText('RECONNECTING')).toBeTruthy();
    expect(result.queryByText('DEGRADED')).toBeNull();
    fireEvent.press(result.getByLabelText('Open Lobby Camera'));
    expect(onFeedPress).toHaveBeenCalledWith(expect.objectContaining({ id: 'resource-1' }));
  });
});
