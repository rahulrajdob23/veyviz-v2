import React from 'react';
import { Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { useTheme } from '../theme';
import { SecondaryButton } from './SecondaryButton';

export function ErrorState({
  title,
  body,
  onRetry,
  retryLabel = 'Try again',
}: {
  title: string;
  body: string;
  onRetry?: () => void;
  // Reauthenticate reuses this surface but needs "Sign in", not "Try again" -
  // the action is a way back to sign-in, not a retry of the same request.
  retryLabel?: string;
}) {
  const theme = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: theme.spacing.xs, padding: theme.spacing.lg }}>
      <MaterialIcons name={'error-outline' as never} size={32} color={theme.color.warning} />
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
          fontFamily: theme.fontFamily.bold,
          textAlign: 'center',
        }}
      >
        {title}
      </Text>
      <Text
        style={{
          color: theme.color.text2,
          fontSize: theme.fontSize.body,
          fontFamily: theme.fontFamily.regular,
          textAlign: 'center',
        }}
      >
        {body}
      </Text>
      {/* The action is offered only when it could actually help. */}
      {onRetry ? <SecondaryButton label={retryLabel} onPress={onRetry} /> : null}
    </View>
  );
}
