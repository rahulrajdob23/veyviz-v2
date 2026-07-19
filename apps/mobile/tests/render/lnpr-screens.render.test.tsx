import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { LnprScreen, type LnprScreenProps } from '../../src/native/screens/LnprScreen';
import {
  VehicleHistoryScreen,
  type VehicleHistoryScreenProps,
} from '../../src/native/screens/VehicleHistoryScreen';
import { LnprEventDetailScreen } from '../../src/native/screens/details/LnprEventDetailScreen';

function feedFixture(overrides: Partial<LnprScreenProps> = {}): LnprScreenProps {
  return {
    embedded: true,
    scopeLabel: 'Headquarters / Main gate',
    totalDetectionsLabel: 'Authoritative total unavailable',
    totalCount: 12,
    visits: [
      {
        id: 'visit-1',
        plate: 'KL 07 AB 1234',
        disposition: 'watchlist',
        statusLabel: 'Watchlist hit',
        cameraLabel: 'Main gate camera',
        matchLabel: 'Security watchlist',
        vehicleLabel: 'White sedan',
        entryTime: 'Today, 10:42',
      },
    ],
    searchValue: '',
    resultState: 'ready',
    selectedDisposition: 'all',
    order: 'occurredAt_desc',
    onSearchChange: jest.fn(),
    onDispositionChange: jest.fn(),
    onOrderChange: jest.fn(),
    onRefresh: jest.fn(),
    onLoadMore: jest.fn(),
    ...overrides,
  };
}

function historyFixture(
  overrides: Partial<VehicleHistoryScreenProps> = {},
): VehicleHistoryScreenProps {
  return {
    plate: 'KL 07 AB 1234',
    scopeLabel: 'Authorized site history',
    totalCount: 9,
    resultState: 'ready',
    sightings: [
      {
        id: 'sighting-1',
        location: 'North entrance',
        timestamp: 'Today, 10:42',
        cameraLabel: 'Main gate camera',
        directionLabel: 'Inbound',
        dispositionLabel: 'Watchlist',
      },
    ],
    onBack: jest.fn(),
    onOpenSighting: jest.fn(),
    onLoadMore: jest.fn(),
    hasMore: true,
    ...overrides,
  };
}

const standardEvent = {
  id: 'event-1',
  cameraId: 'camera-1',
  plate: 'KL 07 AB 1234',
  statusLabel: 'Logged',
  statusMessage: 'Routine vehicle visit.',
  variant: 'standard' as const,
  location: 'Main gate',
  fields: [{ label: 'Direction', value: 'Inbound' }],
  captures: [],
  sightings: [{ id: 'sighting-1', location: 'North entrance', timestamp: 'Today, 10:42' }],
};

describe('LNPR repository-native screens', () => {
  it('renders authoritative totals and routes query controls through callbacks', () => {
    const props = feedFixture();
    const result = render(<LnprScreen {...props} />);

    expect(result.getByText('1 of 12 results loaded')).toBeTruthy();
    fireEvent.changeText(result.getByLabelText('Search LNPR visits'), 'KL 07');
    fireEvent.press(result.getByLabelText('Watchlist'));
    fireEvent.press(result.getByLabelText('Sort oldest visits first'));

    expect(props.onSearchChange).toHaveBeenCalledWith('KL 07');
    expect(props.onDispositionChange).toHaveBeenCalledWith('watchlist');
    expect(props.onOrderChange).toHaveBeenCalledWith('occurredAt_asc');
  });

  it('keeps loaded visits visible when a partial result is reported', () => {
    const result = render(
      <LnprScreen
        {...feedFixture({
          resultState: 'partial',
          stateMessage: 'Some authorized sightings are still loading.',
        })}
      />,
    );

    expect(result.getByText('KL 07 AB 1234')).toBeTruthy();
    expect(result.getByText('Some authorized sightings are still loading.')).toBeTruthy();
  });

  it('renders standard detail actions without critical triage controls', () => {
    const onHistory = jest.fn();
    const onShare = jest.fn();
    const result = render(
      <LnprEventDetailScreen
        event={standardEvent}
        onHistory={onHistory}
        onShare={onShare}
        state={{ status: 'ready' }}
      />,
    );

    expect(result.getByText('Visit data')).toBeTruthy();
    expect(result.queryByText('Review evidence')).toBeNull();
    fireEvent.press(result.getByLabelText('Vehicle history'));
    fireEvent.press(result.getByLabelText('Share'));
    expect(onHistory).toHaveBeenCalledTimes(1);
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it('renders critical triage and exposes only supplied working actions', () => {
    const onReviewEvidence = jest.fn();
    const onDismissMatch = jest.fn();
    const onSightingPress = jest.fn();
    const result = render(
      <LnprEventDetailScreen
        event={{
          ...standardEvent,
          variant: 'critical',
          statusLabel: 'Critical watchlist hit',
          statusMessage: 'Immediate operator review required.',
          matchLabel: 'Restricted vehicle',
          evidence: {
            state: 'available',
            message: 'Evidence is available through an authenticated owner check.',
            ownerRef: 'opaque-owner-ref',
            evidenceRef: 'opaque-owner-ref',
          },
          captures: [
            {
              id: 'event-1-entry-0',
              label: 'Entry capture',
              timestamp: 'Today, 10:42',
              imageAccessibilityLabel: 'Entry capture available',
              metadata: 'Available after authenticated evidence authorization.',
            },
            {
              id: 'event-1-exit-1',
              label: 'Exit capture',
              timestamp: 'Today, 10:44',
              imageAccessibilityLabel: 'Exit capture restricted',
              metadata: 'Restricted for the current role or camera scope.',
            },
          ],
        }}
        onDismissMatch={onDismissMatch}
        onReviewEvidence={onReviewEvidence}
        onSightingPress={onSightingPress}
        state={{ status: 'ready' }}
      />,
    );

    expect(result.getByText('Triage data')).toBeTruthy();
    expect(result.getByText(/Entry capture/)).toBeTruthy();
    expect(result.getByText(/Restricted for the current role/)).toBeTruthy();
    expect(result.queryByText('Share')).toBeNull();
    fireEvent.press(result.getByLabelText('Review evidence'));
    fireEvent.press(result.getByLabelText('Dismiss match'));
    fireEvent.press(result.getByLabelText('Open sighting at North entrance'));
    expect(onReviewEvidence).toHaveBeenCalledTimes(1);
    expect(onDismissMatch).toHaveBeenCalledTimes(1);
    expect(onSightingPress).toHaveBeenCalledWith('sighting-1');
  });

  it('keeps vehicle history separate, paginated, and sighting-driven', () => {
    const props = historyFixture();
    const result = render(<VehicleHistoryScreen {...props} />);

    expect(result.getByText('1 of 9 sightings loaded')).toBeTruthy();
    expect(result.getByText('Image unavailable')).toBeTruthy();
    fireEvent.press(result.getByLabelText('Back from vehicle history'));
    fireEvent.press(result.getByLabelText('Open vehicle sighting at North entrance'));
    fireEvent.press(result.getByLabelText('Load previous 7 days of vehicle sightings'));
    expect(props.onBack).toHaveBeenCalledTimes(1);
    expect(props.onOpenSighting).toHaveBeenCalledWith(props.sightings[0]);
    expect(props.onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('labels denied history without presenting a retry action', () => {
    const result = render(
      <VehicleHistoryScreen
        {...historyFixture({
          sightings: [],
          totalCount: 0,
          resultState: 'denied',
          onRetry: jest.fn(),
          hasMore: false,
        })}
      />,
    );

    expect(result.getByText('Access restricted')).toBeTruthy();
    expect(result.queryByLabelText('Retry vehicle history')).toBeNull();
  });
});
