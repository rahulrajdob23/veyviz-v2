import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { CameraDetailPresentation } from './CameraDetailPresentation';

const handlers = {
  onBack: jest.fn(),
  onOpenLive: jest.fn(),
  onOpenAlert: jest.fn(),
  onOpenRecording: jest.fn(),
  onViewAlerts: jest.fn(),
  onViewRecordings: jest.fn(),
};

function fixture() {
  return {
    ...handlers,
    cameraName: 'Main Entrance',
    locationLabels: ['Builders Edappally', 'First Floor', 'Stairs'],
    liveState: 'Available',
    liveTone: 'normal' as const,
    canOpenLive: true,
    openLiveLabel: <>Open Live</>,
    healthRows: [
      { label: 'Live', value: 'Available', tone: 'normal' as const },
      { label: 'Health', value: 'Not available', tone: 'normal' as const },
    ],
    alerts: {
      status: 'available' as const,
      rows: [
        {
          alertId: 'alert-canonical-1',
          title: 'Door forced open',
          severity: 'critical',
          occurredAt: '2026-07-22T01:00:00.000Z',
        },
      ],
    },
    recordings: {
      status: 'available' as const,
      rows: [
        {
          recordingId: 'recording-canonical-1',
          startedAt: '2026-07-22T00:30:00.000Z',
          availability: 'available',
        },
      ],
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

it('renders one Live action and exact recent-item navigation callbacks', () => {
  const result = render(<CameraDetailPresentation {...fixture()} />);

  expect(result.getAllByText('Open Live')).toHaveLength(1);
  fireEvent.press(result.getByLabelText('Open Live for Main Entrance'));
  fireEvent.press(result.getByLabelText('Open alert Door forced open'));
  fireEvent.press(result.getByLabelText(/Open recording from/));

  expect(handlers.onOpenLive).toHaveBeenCalledTimes(1);
  expect(handlers.onOpenAlert).toHaveBeenCalledWith('alert-canonical-1');
  expect(handlers.onOpenRecording).toHaveBeenCalledWith('recording-canonical-1');
});

it('keeps truthful unavailable health and omits unsupported controls', () => {
  const result = render(<CameraDetailPresentation {...fixture()} />);

  expect(result.getByText('Not available')).toBeTruthy();
  expect(result.queryByText(/Diagnostics|Technical Specs|Reboot|Copy ID/i)).toBeNull();
});

it('hides Live and recordings when their capabilities are absent', () => {
  const props = fixture();
  const result = render(
    <CameraDetailPresentation
      {...props}
      canOpenLive={false}
      onViewRecordings={undefined}
      recordings={undefined}
    />,
  );

  expect(result.queryByText('Open Live')).toBeNull();
  expect(result.getByText('Live viewing is unavailable for this camera.')).toBeTruthy();
  expect(result.queryByText('Recent recordings')).toBeNull();
  expect(result.queryByLabelText('View camera recordings')).toBeNull();
});

it('renders distinct empty, denied, and unavailable owner states without fake rows', () => {
  const props = fixture();
  const result = render(
    <CameraDetailPresentation
      {...props}
      alerts={{ status: 'denied', rows: [] }}
      recordings={{ status: 'unavailable', rows: [] }}
    />,
  );

  expect(result.getByText('Alerts are not available for this account.')).toBeTruthy();
  expect(result.getByText('Recordings are temporarily unavailable.')).toBeTruthy();
  expect(result.queryByText('Door forced open')).toBeNull();
  expect(result.queryByText('Camera recording')).toBeNull();
});
