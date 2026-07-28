import React from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { Text, View } from 'react-native';

import type { ResourceState } from '../../state/resourceState';
import { useOptionalServices } from '../../state/ServicesContext';
import { useTheme } from '../theme';
import { EmptyState } from './EmptyState';
import { ErrorState } from './ErrorState';
import { LoadingSkeleton } from './LoadingSkeleton';
import { SecondaryButton } from './SecondaryButton';

export function ResourceBoundary<T>({
  state,
  children,
  emptyTitle,
  emptyBody,
  // Optional: the design's own checkmark (icons.ts `check`) reads as an
  // all-clear. A screen where nothing there is not good news - no cameras,
  // no recordings - passes a different shape so it stops looking identical
  // to a genuinely calm screen.
  emptyIcon = 'check',
  onRetry,
  onReauthenticate,
  // Optional: without a bounded height, the ready-state box below is only
  // ever as tall as its content. A FlatList placed inside it then believes
  // it already fits everything, so it never scrolls and it mounts every row
  // up front - the caller opts in with `{ flex: 1 }` once its own layout has
  // room to give it (a screen that renders this inside a ScrollView must
  // NOT do this, or the box collapses to zero height).
  style,
  // Optional: a capped list already says "more not loaded" below, but three
  // screens said it with no way to reach the rest - the sentence was a dead
  // end. Passing these three renders the one working "Show older" button
  // right under that sentence instead of a screen hand-rolling its own.
  hasMore,
  onLoadMore,
  loadingMore,
}: {
  state: ResourceState<T>;
  children: (data: T) => React.ReactNode;
  emptyTitle: string;
  emptyBody: string;
  emptyIcon?: string;
  onRetry?: () => void;
  // Optional: a screen with its own route back to sign-in passes it here and
  // that wins. Everything else falls back to the app-wide action below - it
  // must never fall back to denied's "not allowed" copy or to a bare skeleton.
  onReauthenticate?: () => void;
  style?: StyleProp<ViewStyle>;
  hasMore?: boolean;
  onLoadMore?: () => void;
  loadingMore?: boolean;
}) {
  const theme = useTheme();
  const services = useOptionalServices();

  // Nine screens render this boundary without onReauthenticate, so "Sign in
  // again" arrived with no button on it: the owner was told what to do and
  // given no way to do it, and the app was a dead end until it was force-quit.
  // The way back in is already on the services context every signed-in screen
  // sits under, so taking it from there fixes all nine without touching them.
  const reauthenticate =
    onReauthenticate ?? (services ? () => void services.onRequestReauth() : undefined);

  // A skeleton on its own is silent: TalkBack only speaks a change that lands
  // inside a live region, so every tab used to announce nothing at all while it
  // loaded. The region wraps the skeleton rather than being added to it because
  // the same skeleton is used where an announcement would be noise.
  const loading = (
    <View accessibilityLiveRegion="polite">
      <LoadingSkeleton />
    </View>
  );

  switch (state.status) {
    case 'loading':
      return loading;
    case 'empty':
      return <EmptyState icon={emptyIcon} title={emptyTitle} body={emptyBody} />;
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
          onRetry={reauthenticate}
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

  if (state.data === null) return loading;

  return (
    // The default here has no `flex`, which is correct for every caller that
    // renders this inside a ScrollView (Home, Alerts, Insights) - giving it
    // flex there would collapse it to zero height. A caller with its own
    // fixed-height layout (the three More lists, the Live tree) passes
    // `style={{ flex: 1 }}` to get a real scroll viewport instead.
    <View style={[{ gap: theme.spacing.xs }, style]}>
      {/* A capped list reports itself as `partial`, so the status alone could
          never also say "out of date"; `stale` carries that alongside it and
          both banners can now appear on the same list. */}
      {state.status === 'stale' || state.stale === true ? (
        <Text
          accessibilityLiveRegion="polite"
          accessibilityRole="text"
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
          accessibilityLiveRegion="polite"
          accessibilityRole="text"
          style={{
            color: theme.color.text3,
            fontSize: theme.fontSize.caption,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          {`Showing ${state.truncated.shown} \u00B7 more not loaded`}
        </Text>
      ) : null}
      {/* The button sits under the sentence that raised it, so a screen
          physically cannot say "more not loaded" without also offering a way
          to load it - the failure mode this replaces was the same words with
          nothing pressable underneath. */}
      {hasMore && onLoadMore ? (
        <SecondaryButton
          disabled={loadingMore === true}
          disabledHint="Still loading"
          label="Show older"
          onPress={onLoadMore}
        />
      ) : null}
      {children(state.data)}
    </View>
  );
}
