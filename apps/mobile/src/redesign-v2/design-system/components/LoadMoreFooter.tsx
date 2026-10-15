import React from 'react';
import { useTranslation } from 'react-i18next';
import type { StyleProp, ViewStyle } from 'react-native';
import { Text, View } from 'react-native';

import { useTheme } from '../theme';
import { SecondaryButton } from './SecondaryButton';

// The foot of every paged list - Alerts, Notifications, Recordings, Reports.
// All four had grown their own copy of the same two pieces, and the pair only
// works when both are present: a list that says "more not loaded" and offers no
// control is a dead end, and a control whose last press failed silently looks
// like a phone that ignored the tap.
//
// The wording of the failure is the caller's, because it has to name what is
// missing in that screen's own noun ("older alerts", "older recordings"), and
// so is the label, because Reports walks back through notifications rather than
// paging its own list. Everything else - when each piece appears, the spacing
// between them, the disabled state and its hint, the polite announcement - is
// one implementation so the four cannot drift apart again.
export function LoadMoreFooter({
  hasMore,
  moreFailed,
  failureMessage,
  label,
  loading,
  onPress,
  style,
  children,
}: {
  hasMore: boolean;
  // True only when rows survived a failure that was going to ADD to them. It is
  // not "out of date" - nothing on screen went stale, a page simply never
  // arrived - which is why this sentence is not the stale banner.
  moreFailed: boolean;
  failureMessage: string;
  label: string;
  // A press while the previous one is still in flight would skip a page, so the
  // control says it is busy rather than being pressable twice.
  loading: boolean;
  // Optional so a screen with nothing to page through renders the failure
  // sentence and no dead control, rather than being handed a do-nothing
  // callback to satisfy a type.
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  // Anything else this screen puts at the foot of its list, above the control -
  // the Alerts queue's "no loaded alerts match" line is the only one today.
  children?: React.ReactNode;
}) {
  const theme = useTheme();
  const { t } = useTranslation();
  const canLoadMore = hasMore && onPress !== undefined;
  if (!canLoadMore && !moreFailed && !children) return null;
  return (
    <View style={[{ gap: theme.spacing.sm }, style]}>
      {moreFailed ? (
        <Text
          accessibilityLiveRegion="polite"
          style={{
            color: theme.color.warning,
            fontFamily: theme.fontFamily.regular,
            fontSize: theme.fontSize.body,
          }}
        >
          {failureMessage}
        </Text>
      ) : null}
      {children}
      {canLoadMore && onPress ? (
        <SecondaryButton
          disabled={loading}
          disabledHint={t('stillLoading')}
          label={label}
          onPress={onPress}
        />
      ) : null}
    </View>
  );
}
