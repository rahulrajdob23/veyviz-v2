import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { NativeCredentialLoginForm } from '../auth/NativeCredentialLoginForm';

describe('NativeCredentialLoginForm', () => {
  it('renders the selected account, workspace and secure native password field', () => {
    render(
      <NativeCredentialLoginForm
        accountIdentifier="operator@example.test"
        errorMessage=""
        loading={false}
        onChangeAccount={jest.fn()}
        onSignIn={jest.fn(async () => undefined)}
        workspaceLabel="Test workspace"
      />,
    );

    expect(screen.getByText(/operator@example\.test/)).toBeTruthy();
    expect(screen.getByText('Test workspace')).toBeTruthy();
    expect(screen.getByLabelText('Password').props.secureTextEntry).toBe(true);
    expect(screen.getByText('Sign In')).toBeTruthy();
    expect(screen.queryByText(/browser|PKCE|WebView/i)).toBeNull();
  });

  it('clears the password before waiting for the sign-in result', async () => {
    let finishSignIn: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      finishSignIn = resolve;
    });
    const onSignIn = jest.fn(() => pending);
    render(
      <NativeCredentialLoginForm
        accountIdentifier="operator@example.test"
        errorMessage=""
        loading={false}
        onChangeAccount={jest.fn()}
        onSignIn={onSignIn}
        workspaceLabel="Test workspace"
      />,
    );

    fireEvent.changeText(screen.getByLabelText('Password'), 'one-time-test-password');
    fireEvent.press(screen.getByText('Sign In'));

    expect(onSignIn).toHaveBeenCalledWith('one-time-test-password');
    expect(screen.getByLabelText('Password').props.value).toBe('');
    finishSignIn();
    await waitFor(() => expect(onSignIn).toHaveBeenCalledTimes(1));
  });

  it('clears the password when changing account and renders denied or offline errors', () => {
    const onChangeAccount = jest.fn();
    const { rerender } = render(
      <NativeCredentialLoginForm
        accountIdentifier="operator@example.test"
        errorMessage="This account is not permitted to sign in to the selected workspace."
        loading={false}
        onChangeAccount={onChangeAccount}
        onSignIn={jest.fn(async () => undefined)}
        workspaceLabel="Test workspace"
      />,
    );

    fireEvent.changeText(screen.getByLabelText('Password'), 'temporary');
    fireEvent.press(screen.getByText('Use a different account'));
    expect(screen.getByLabelText('Password').props.value).toBe('');
    expect(onChangeAccount).toHaveBeenCalledTimes(1);

    rerender(
      <NativeCredentialLoginForm
        accountIdentifier="operator@example.test"
        errorMessage="Veyviz could not reach the sign-in service. Check your connection and try again."
        loading={false}
        onChangeAccount={onChangeAccount}
        onSignIn={jest.fn(async () => undefined)}
        workspaceLabel="Test workspace"
      />,
    );
    expect(screen.getByText(/could not reach.*connection/i)).toBeTruthy();
  });
});
