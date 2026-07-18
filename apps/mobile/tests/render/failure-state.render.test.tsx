import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { FailureStateScreen, type FailureStateKind } from '../../src/native/screens/FailureStateScreen';

const kinds: FailureStateKind[] = [
  'session-expired',
  'maintenance',
  'permission-denied',
  'offline',
  'storage-full',
  'generic-error',
];

describe('FailureStateScreen', () => {
  it.each(kinds)('renders %s without inventing an unavailable action', (kind) => {
    const result = render(<FailureStateScreen kind={kind} />);
    expect(result.getByTestId(`failure-state.${kind}`)).toBeTruthy();
    expect(result.queryByTestId('failure-state.primary')).toBeNull();
    expect(result.queryByText('Request Access')).toBeNull();
  });

  it('renders and invokes only supplied action contracts', () => {
    const primary = jest.fn();
    const secondary = jest.fn();
    const result = render(
      <FailureStateScreen
        kind="offline"
        primaryAction={{ label: 'Retry', intent: 'retry', onPress: primary }}
        secondaryAction={{ label: 'Go back', intent: 'back', onPress: secondary }}
      />,
    );
    fireEvent.press(result.getByTestId('failure-state.primary'));
    fireEvent.press(result.getByTestId('failure-state.secondary'));
    expect(primary).toHaveBeenCalledTimes(1);
    expect(secondary).toHaveBeenCalledTimes(1);
  });
});
