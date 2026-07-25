import { useCallback, useEffect, useRef, useState } from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { StyleSheet, View } from 'react-native';
import {
  ActionButton,
  EntryScreen,
  ScreenCard,
  ScreenHeading,
  StatusDot,
  TextField,
  VeyvizText,
  colors,
  radii,
  spacing,
} from '../ui';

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

  // A missing password is a field problem; anything the broker returns is a
  // sign-in problem and is announced separately so the field state stays honest.
  const signInFailure = validationMessage ? '' : props.errorMessage;

  return (
    <EntryScreen>
      <ScreenCard accent="primary">
        <ScreenHeading copy="Enter your password to continue." title="Welcome back" />

        <View accessibilityLabel="Selected workspace" style={styles.identity}>
          <View style={styles.identityRow}>
            <MaterialIcons color={colors.textSecondary} name="badge" size={16} />
            <VeyvizText variant="label" tone="secondary" style={styles.identityLabel}>
              OPERATOR
            </VeyvizText>
            <VeyvizText variant="label" numberOfLines={1} style={styles.identityValue}>
              {props.accountIdentifier}
            </VeyvizText>
          </View>
          <View style={styles.identityDivider} />
          <View style={styles.identityRow}>
            <MaterialIcons color={colors.textSecondary} name="business" size={16} />
            <VeyvizText variant="label" tone="secondary" style={styles.identityLabel}>
              WORKSPACE
            </VeyvizText>
            <VeyvizText variant="label" numberOfLines={1} style={styles.identityValue}>
              {props.workspaceLabel}
            </VeyvizText>
          </View>
        </View>

        <TextField
          autoCapitalize="none"
          autoComplete="current-password"
          editable={!props.loading}
          errorMessage={validationMessage || undefined}
          icon="vpn-key"
          label="Password"
          onChangeText={updatePassword}
          onSubmitEditing={() => void submit()}
          returnKeyType="done"
          secureTextEntry
          textContentType="password"
          value={password}
        />
        {signInFailure ? (
          <View
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
            style={styles.failureBanner}
          >
            <MaterialIcons color={colors.critical} name="error-outline" size={16} />
            <VeyvizText tone="critical" style={styles.failureText}>
              {signInFailure}
            </VeyvizText>
          </View>
        ) : null}
        <ActionButton
          icon="login"
          label="Sign In"
          loading={props.loading}
          onPress={() => void submit()}
        />
        <ActionButton
          disabled={props.loading}
          label="Use a different account"
          onPress={changeAccount}
          variant="ghost"
        />
      </ScreenCard>

      <View style={styles.assurance}>
        <StatusDot tone="success" />
        <VeyvizText variant="label">Secure in-app sign-in</VeyvizText>
        <VeyvizText variant="label" tone="secondary" style={styles.assuranceDetail}>
          Session kept in device-protected storage
        </VeyvizText>
      </View>
    </EntryScreen>
  );
}

const styles = StyleSheet.create({
  identity: {
    backgroundColor: colors.surfaceContainerLowest,
    borderColor: colors.borderMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  identityRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    minHeight: 32,
  },
  identityLabel: { width: 84 },
  identityValue: { flex: 1, textAlign: 'right' },
  identityDivider: { backgroundColor: colors.borderMuted, height: 1 },
  failureBanner: {
    alignItems: 'flex-start',
    backgroundColor: colors.surfaceContainerLowest,
    borderLeftColor: colors.critical,
    borderLeftWidth: 3,
    borderRadius: radii.lg,
    flexDirection: 'row',
    gap: spacing.xs,
    padding: spacing.sm,
  },
  failureText: { flex: 1 },
  assurance: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    justifyContent: 'center',
  },
  assuranceDetail: { flexShrink: 1 },
});
