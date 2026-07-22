import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ActionButton, EntryScreen, ScreenCard, ScreenHeading, TextField, VeyvizText } from '../ui';

export type NativeCredentialLoginFormProps = Readonly<{
  accountIdentifier: string;
  workspaceLabel: string;
  loading: boolean;
  errorMessage: string;
  onSignIn(password: string): Promise<void>;
  onChangeAccount(): void;
}>;

export function NativeCredentialLoginForm(props: NativeCredentialLoginFormProps) {
  const [password, setPassword] = useState('');
  const [validationMessage, setValidationMessage] = useState('');
  const passwordRef = useRef('');

  const updatePassword = useCallback((nextPassword: string) => {
    passwordRef.current = nextPassword;
    setPassword(nextPassword);
    if (nextPassword) setValidationMessage('');
  }, []);

  const clearPassword = useCallback(() => {
    passwordRef.current = '';
    setPassword('');
  }, []);

  useEffect(
    () => () => {
      passwordRef.current = '';
    },
    [],
  );

  const submit = async () => {
    if (!passwordRef.current) {
      setValidationMessage('Enter your password to continue.');
      return;
    }

    let submittedPassword = passwordRef.current;
    clearPassword();
    const pendingSignIn = props.onSignIn(submittedPassword);
    submittedPassword = '';
    await pendingSignIn;
  };

  const changeAccount = () => {
    clearPassword();
    setValidationMessage('');
    props.onChangeAccount();
  };

  const visibleError = validationMessage || props.errorMessage;

  return (
    <EntryScreen>
      <ScreenCard accent="primary">
        <ScreenHeading
          copy={`Continue as ${props.accountIdentifier} in the selected workspace.`}
          title="Welcome back"
        />
        <View accessibilityLabel="Selected workspace">
          <VeyvizText variant="label" tone="secondary">
            SELECTED WORKSPACE
          </VeyvizText>
          <VeyvizText variant="bodyLarge">{props.workspaceLabel}</VeyvizText>
        </View>
        <TextField
          autoCapitalize="none"
          autoComplete="current-password"
          editable={!props.loading}
          label="Password"
          onChangeText={updatePassword}
          onSubmitEditing={() => void submit()}
          returnKeyType="done"
          secureTextEntry
          textContentType="password"
          value={password}
        />
        {visibleError ? (
          <VeyvizText accessibilityLiveRegion="polite" accessibilityRole="alert" tone="critical">
            {visibleError}
          </VeyvizText>
        ) : null}
        <ActionButton label="Sign In" loading={props.loading} onPress={() => void submit()} />
        <ActionButton label="Use a different account" onPress={changeAccount} variant="ghost" />
      </ScreenCard>

      <ScreenCard>
        <VeyvizText variant="title">Protected sign-in</VeyvizText>
        <VeyvizText variant="label">Secure in-app sign-in</VeyvizText>
        <VeyvizText variant="label" tone="secondary">
          Session stored in device-protected storage
        </VeyvizText>
      </ScreenCard>
    </EntryScreen>
  );
}
