import React from 'react';
import { Text, View } from 'react-native';

import type { ResourceState } from '../../state/resourceState';
import { useTheme } from '../theme';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { LoadingSkeleton } from './LoadingSkeleton';

export function ResourceBoundary<T>({
  state,
  children,
  emptyTitle,
  emptyBody,
  onRetry,
  onReauthenticate,
}: {
  state: ResourceState<T>;
  children: (data: T) => React.ReactNode;
  emptyTitle: string;
  emptyBody: string;
  onRetry?: () => void;
  // Optional: wired by screens that have a way back to sign-in. Without it,
  // reauthenticate still reads as "session ended", it just offers no button -
  // it must never fall back to denied's "not allowed" copy or to a bare skeleton.
  onReauthenticate?: () => void;
}) {
  const theme = useTheme();

  switch (state.status) {
    case 'loading':
      return <LoadingSkeleton />;
    case 'empty':
      return <EmptyState icon="check-circle" title={emptyTitle} body={emptyBody} />;
    case 'offline':
      return (
        <ErrorState
          title="You're offline"
          body="Showing nothing rather than something out of date. Reconnect to continue."
          onRetry={onRetry}
        />
      );
    // A 401 means the session ended - the user has a way back in. Collapsing
    // this into "denied" (403, a permission wall) strands a signed-out user
    // with no path back to sign-in, so it gets its own copy and its own action.
    case 'reauthenticate':
      return (
        <ErrorState
          title="Sign in again"
          body="Your session ended. Sign in to continue."
          onRetry={onReauthenticate}
          retryLabel="Sign in"
        />
      );
    case 'denied':
      return <ErrorState title="Not available to you" body="Your account cannot view this." />;
    case 'unavailable':
      return (
        <ErrorState title="Not available here" body="This is not switched on for this site." />
      );
    case 'error':
      return (
        <ErrorState
          title="Could not load"
          body="Something went wrong on our side. This is not an empty result."
          onRetry={state.error?.retryable ? onRetry : undefined}
        />
      );
    default:
      break;
  }

  if (state.data === null) return <LoadingSkeleton />;

  return (
    <View style={{ gap: theme.spacing.xs }}>
      {state.status === 'stale' ? (
        <Text
          style={{
            color: theme.color.warning,
            fontSize: theme.fontSize.caption,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          Showing saved information {'\u00B7'} may be out of date
        </Text>
      ) : null}
      {state.status === 'partial' && state.truncated ? (
        <Text
          style={{
            color: theme.color.text3,
            fontSize: theme.fontSize.caption,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          {`Showing ${state.truncated.shown} \u00B7 more not loaded`}
        </Text>
      ) : null}
      {children(state.data)}
    </View>
  );
}
