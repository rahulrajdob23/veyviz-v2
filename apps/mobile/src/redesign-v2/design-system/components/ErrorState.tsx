import React from 'react';
import { Text, View } from 'react-native';

import { useTheme } from '../theme';
import { Icon } from './Icon';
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
    // Spoken the moment it replaces whatever was on screen - without the live
    // region a screen reader stayed completely silent when a tab failed to
    // load. Deliberately not `accessible`: collapsing the panel into a single
    // element would put the retry button out of the screen reader's reach.
    <View
      accessibilityLiveRegion="assertive"
      accessibilityRole="alert"
      style={{ alignItems: 'center', gap: theme.spacing.xs, padding: theme.spacing.lg }}
    >
      <Icon color={theme.color.warning} name="attention" size={32} />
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
