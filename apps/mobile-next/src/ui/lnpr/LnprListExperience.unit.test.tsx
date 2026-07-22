import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { VisitCard } from './LnprListExperience';

jest.mock('../../../app/runtime', () => ({ api: {} }));

describe('LNPR visit card presentation', () => {
  it('shows owner-provided plate and human location then opens exact detail', () => {
    const onPress = jest.fn();
    const result = render(
      <VisitCard
        compact={false}
        item={{
          id: 'visit-1',
          plate: 'KL 07 AB 1234',
          plateAvailable: true,
          occurredAt: '2026-07-22T08:00:00.000Z',
          direction: 'inbound',
          disposition: 'escalated',
          location: {
            cameraName: 'Vehicle gate',
            zoneName: 'Entry lane',
            floorName: 'Ground floor',
            siteName: 'Head Office',
          },
          raw: { id: 'visit-1', plateText: 'KL 07 AB 1234' },
        }}
        onPress={onPress}
      />,
    );

    expect(result.getByText('KL 07 AB 1234')).toBeTruthy();
    expect(result.getByText('Vehicle gate · Entry lane · Ground floor · Head Office')).toBeTruthy();
    expect(result.queryByText('visit-1')).toBeNull();
    fireEvent.press(result.getByLabelText('Open plate visit KL 07 AB 1234'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('renders missing plate truth without fabricating a registration', () => {
    const result = render(
      <VisitCard
        compact
        item={{
          id: 'visit-2',
          plate: 'Plate unavailable',
          plateAvailable: false,
          location: { siteName: 'Head Office' },
          raw: { id: 'visit-2' },
        }}
        onPress={() => undefined}
      />,
    );
    expect(result.getByText('Plate unavailable')).toBeTruthy();
    expect(result.queryByText('ABC-1234')).toBeNull();
  });
});
