import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { ActionButton } from './ActionButton';
import { SelectionCard } from './SelectionCard';
import { StateScreen } from './ScreenPrimitives';
import { TextField } from './TextField';

describe('customer entry presentation primitives', () => {
  it('renders the tenant email field with the Android autofill exclusion contract', () => {
    render(
      <TextField
        accessibilityLabel="Work email"
        autoComplete="off"
        importantForAutofill="noExcludeDescendants"
        label="Work email"
        textContentType="none"
      />,
    );

    const input = screen.getByLabelText('Work email');
    expect(input.props.autoComplete).toBe('off');
    expect(input.props.importantForAutofill).toBe('noExcludeDescendants');
    expect(input.props.secureTextEntry).not.toBe(true);
  });

  it('renders workspace choices as accessible radio controls', () => {
    render(
      <SelectionCard
        onPress={jest.fn()}
        selected
        subtitle="Selected account"
        title="Pukalakkatt Builders"
      />,
    );

    expect(screen.getByRole('radio').props.accessibilityState).toEqual({ checked: true });
    expect(screen.getByText('Pukalakkatt Builders')).toBeTruthy();
  });

  it('renders a bounded recovery state with an assertive alert and actions', () => {
    render(
      <StateScreen
        code="NETWORK_OFFLINE"
        contextRows={[
          ['Live feeds', 'Unavailable'],
          ['Session check', 'Waiting for connection'],
        ]}
        contextTitle="Connection status"
        message="Reconnect and try again."
        primaryAction={<ActionButton label="Retry connection" onPress={jest.fn()} />}
        secondaryAction={<ActionButton label="Sign out" onPress={jest.fn()} variant="secondary" />}
        title="Connection required"
        tone="warning"
      />,
    );

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry connection' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(screen.getByText('NETWORK_OFFLINE')).toBeTruthy();
  });
});
