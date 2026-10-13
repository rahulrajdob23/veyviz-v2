// apps/mobile/src/redesign-v2/state/useRefreshControl.tsx
//
// Pull-to-refresh, in one place.
//
// The brief names it explicitly for the Alerts list (section D1), and the same
// gesture belongs on every other list the owner watches: a person checking
// whether a site is still quiet pulls down. It is the one interaction they will
// try without being taught.
//
// This is a hook rather than a wrapper component because `refreshControl` is a
// prop on ScrollView/FlatList, not a parent - a wrapper would have to re-export
// every prop of both. Seven screens use it, and the theme wiring lives here once
// instead of seven times.
//
// `useResource` has returned `{ reload, refreshing }` since it was written
// (state/useResource.ts:78) and no screen ever read either. `refreshing` is
// deliberately separate from the loading skeleton: a refresh must not blank the
// list the owner is already reading.
import React from 'react';
import { RefreshControl, type RefreshControlProps } from 'react-native';

import { useTheme } from '../design-system/theme';

// ScrollView/FlatList type `refreshControl` as an element of exactly this props
// shape, not as any element, so the return type has to say so - a bare
// ReactElement is rejected at every call site.
export function useRefreshControl(
  refreshing: boolean | undefined,
  onRefresh: (() => void) | undefined,
): React.ReactElement<RefreshControlProps> | undefined {
  const theme = useTheme();

  // A screen with no way to reload gets no spinner rather than a gesture that
  // silently does nothing - an unresponsive pull reads as "the app is stuck".
  if (!onRefresh) return undefined;

  return (
    <RefreshControl
      // Android draws `colors`; iOS draws `tintColor`. Both are set so the
      // spinner is the product's blue on either platform rather than the
      // platform default grey.
      colors={[theme.color.primary]}
      onRefresh={onRefresh}
      progressBackgroundColor={theme.color.surface}
      refreshing={refreshing ?? false}
      tintColor={theme.color.primary}
    />
  );
}
