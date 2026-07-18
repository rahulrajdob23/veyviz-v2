import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { AuthScreen } from '../../src/native/screens/AuthScreen';

describe('AuthScreen rendered interactions', () => {
  it('renders browser-free native credential fields and disables submission while busy', () => {
    const onSignIn = jest.fn();
    const onBack = jest.fn();
    const result = render(
      <AuthScreen
        authorizationKey="secret"
        onAuthorizationKeyChange={jest.fn()}
        onBack={onBack}
        onOperatorIdChange={jest.fn()}
        onSignIn={onSignIn}
        operatorId="operator@example.com"
        submitting
      />,
    );

    expect(result.getByLabelText('Operator ID or email').props.value).toBe('operator@example.com');
    expect(result.getByLabelText('Password').props.secureTextEntry).toBe(true);
    expect(result.getByLabelText('Sign in').props.accessibilityState.disabled).toBe(true);
    expect(result.queryByText(/system browser/i)).toBeNull();
    fireEvent.press(result.getByLabelText('Sign in'));
    expect(onSignIn).not.toHaveBeenCalled();
    fireEvent.press(result.getByLabelText('Back, change workspace'));
    expect(onBack).not.toHaveBeenCalled();
  });

  it('edits credentials, signs in natively, and retains the visible Back action', () => {
    const onBack = jest.fn();
    const onOperatorIdChange = jest.fn();
    const onAuthorizationKeyChange = jest.fn();
    const onSignIn = jest.fn();
    const result = render(
      <AuthScreen
        authorizationKey="secret"
        onAuthorizationKeyChange={onAuthorizationKeyChange}
        onBack={onBack}
        onOperatorIdChange={onOperatorIdChange}
        onSignIn={onSignIn}
        operatorId="operator@example.com"
      />,
    );
    fireEvent.changeText(result.getByLabelText('Operator ID or email'), 'operator-2');
    fireEvent.changeText(result.getByLabelText('Password'), 'new secret');
    expect(onOperatorIdChange).toHaveBeenCalledWith('operator-2');
    expect(onAuthorizationKeyChange).toHaveBeenCalledWith('new secret');
    fireEvent.press(result.getByLabelText('Sign in'));
    expect(onSignIn).toHaveBeenCalledTimes(1);
    fireEvent.press(result.getByLabelText('Back, change workspace'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
