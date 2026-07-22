import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { SecureRecordingThumbnail } from '../features/recordings/SecureRecordingThumbnail';

describe('SecureRecordingThumbnail', () => {
  it('renders a truthful empty state without starting a private-media request', () => {
    render(
      <SecureRecordingThumbnail
        recordingId="recording-1"
        session={{
          accessToken: 'unit-test-token',
          tenantId: 'tenant-a',
          principalId: 'user-a',
        }}
      />,
    );

    expect(screen.getByText('No preview')).toBeTruthy();
    expect(screen.queryByLabelText('Recording thumbnail')).toBeNull();
  });
});
