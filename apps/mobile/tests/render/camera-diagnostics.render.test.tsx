import React from 'react';
import { BackHandler } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { CameraDiagnosticsScreen } from '../../src/native/screens/CameraDiagnosticsScreen';

describe('CameraDiagnosticsScreen rendered behavior', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps long authoritative values readable and labels omitted data as unavailable', () => {
    const result = render(
      <CameraDiagnosticsScreen
        diagnostics={{
          cameraId: 'camera-resource-1',
          cameraLabel: 'Extremely Long North Perimeter Loading Bay Security Camera Name',
          connection: [
            {
              label: 'Last authoritative connection result',
              value: 'Connected through the authorized regional signaling path',
              detail: 'Measured by the signaling authority, not inferred on the device.',
              tone: 'success',
            },
            { label: 'Round-trip latency', value: undefined },
          ],
          locationLabel: 'Headquarters / Building One / Floor Twelve / North Perimeter Loading Bay',
          recentErrors: [],
          statusLabel: 'online',
          statusTone: 'success',
        }}
        state={{ status: 'ready' }}
      />,
    );

    expect(
      result.getAllByText('Extremely Long North Perimeter Loading Bay Security Camera Name').length,
    ).toBeGreaterThan(0);
    expect(result.getByText('Connected through the authorized regional signaling path')).toBeTruthy();
    expect(result.getAllByText('Unavailable').length).toBeGreaterThan(0);
    expect(result.getByText('No recent errors reported.')).toBeTruthy();
    expect(result.getByText('No authoritative stream diagnostics were supplied.')).toBeTruthy();
  });

  it('renders a scoped error and invokes retry without inventing diagnostics', () => {
    const onRetry = jest.fn();
    const result = render(
      <CameraDiagnosticsScreen
        onRetry={onRetry}
        state={{ status: 'error', message: 'Diagnostics authority is temporarily unavailable.' }}
      />,
    );

    expect(result.getByText('Unable to load detail')).toBeTruthy();
    expect(result.getByText('Diagnostics authority is temporarily unavailable.')).toBeTruthy();
    fireEvent.press(result.getByLabelText('Try again'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('consumes hardware Back and returns to the owning camera route', () => {
    const onBack = jest.fn();
    let backHandler: (() => boolean) | undefined;
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((event, handler) => {
      if (event === 'hardwareBackPress') backHandler = handler;
      return { remove: jest.fn() };
    });

    render(
      <CameraDiagnosticsScreen
        diagnostics={{ cameraId: 'camera-1', cameraLabel: 'Lobby camera' }}
        onBack={onBack}
        state={{ status: 'ready' }}
      />,
    );

    expect(backHandler?.()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
