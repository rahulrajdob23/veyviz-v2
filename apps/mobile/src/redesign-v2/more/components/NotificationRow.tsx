import { isTestReplay, withTestReplay } from '../../../services/operatorPresentation';
import { useTranslation } from 'react-i18next';
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useAppLanguage } from '../../i18n';

import { age, whenExact } from '../../state/freshness';
import { Icon } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import type { NotificationListItem } from '../notificationProjection';
import { AlertThumbnail } from '../../alerts/components/AlertThumbnail';

export function NotificationRow({
  notification,
  thumbnailAlertId,
  onPress,
}: {
  notification: NotificationListItem;
  thumbnailAlertId?: string;
  onPress?: () => void;
}) {
  const { t } = useTranslation('notifications');
  const { isRTL } = useAppLanguage();
  const theme = useTheme();
  const replay = isTestReplay(notification);
  const disabled = !onPress;
  // The dot is filled while unread and hollow once read (prototype 1364), so a
  // read row keeps its severity colour instead of losing the dot altogether.
  const dotColor = {
    danger: theme.color.danger,
    dangerHigh: theme.color.dangerHigh,
    warning: theme.color.warning,
    neutral: theme.color.text3,
  }[notification.tone];
  // Critical is the one tone that gets marked - the same rule the alert chip
  // rail keeps, so the app teaches it once. High and Critical are now separate
  // colours, but a 10px dot differing only in hue is no help to a colour-blind
  // owner, or to anyone reading a phone in daylight, and this list is exactly
  // where the rare grave row has to stand out from a night of routine ones. Read
  // versus unread is unaffected: the left bar and the title's weight below carry
  // it on every row, marked or not, and are already the primary carriers (the
  // dot's fill was only ever a third).
  //
  // A report delivery is excluded even when it arrives at critical severity: its
  // severity describes a mail handoff, not the premises, and the row already
  // carries the lifecycle sentence that says so in words. Marking it would put
  // the alert queue's gravest signal on a row about an email. projectNotification
  // now flattens a report's tone to neutral for the same reason, so this guard
  // only catches a hand-built row - it is kept, not redundant.
  const marked = notification.tone === 'danger' && !notification.isReportDelivery;
  // The second line answers "which camera do I go and look at". Only a report
  // delivery, which carries no camera scope, falls back to its lifecycle
  // message - that copy is the whole reason that row exists.
  const secondLine = notification.where ?? (notification.isReportDelivery ? t('reportUnknownBody') : notification.message);
  // The mark is drawn, so it says nothing out loud. Without the word here a blind
  // owner hears the one row that matters read out exactly like the seventy that
  // do not. Only the marked tone says it, for the same reason only the marked
  // tone draws it: a severity word on every row is a word that stops meaning
  // anything.
  //
  // A sighted owner tells rows apart by border weight, second line, and the
  // stamp in the corner - a screen-reader owner only ever gets the words said
  // here, so the same signals go into the spoken label: unread state, Critical
  // when marked, the headline, where it happened (or the report's own copy),
  // and the exact time - the compact '22m' on screen is fine sighted, but
  // useless spoken days later when every row again reads '3d'.
  const spokenLabel = [
    notification.read ? null : t('unread'),
    marked ? t('critical') : null,
    withTestReplay(notification.isReportDelivery ? t('reportUnknownTitle') : notification.title, replay),
    secondLine,
    whenExact(notification.occurredAt),
  ]
    .filter((part): part is string => Boolean(part))
    .join('. ');
  // The visual stamp stays a short dash rather than the four-word "Time
  // unknown", which was eating the row's width the title needed; the full
  // phrase still reaches a screen-reader owner through whenExact() above.
  const visualAge = notification.occurredAt ? age(notification.occurredAt) : '—';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spokenLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: theme.touch.minimum + 8,
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spacing.sm,
        paddingHorizontal: theme.spacing.md,
        paddingVertical: theme.spacing.sm,
        // Every row is the same fill and gets the same 1px border (prototype
        // 1364's card outline) so a row is delimited from the page whether it
        // is read or not - in the light palette `surface2` sits within a
        // shade of the page background, so a fill-only signal made the
        // unread rows the ones that vanished. Unread is instead carried by
        // the left bar below, the same device Home's attention cards use.
        backgroundColor: theme.color.surface,
        borderWidth: 1,
        borderColor: theme.color.border,
        borderStartWidth: notification.read ? 1 : 3,
        borderStartColor: notification.read ? theme.color.border : dotColor,
        opacity: pressed ? 0.75 : 1,
        borderRadius: theme.radius.md,
      })}
    >
      {/* One fixed-width slot for both forms, so the marked row does not push
          its own title 4px right of every other row's and leave the list with a
          ragged edge. */}
      <View style={{ width: 14, alignItems: 'center' }}>
        {marked ? (
          <Icon color={dotColor} name="attention" size={14} testID="notification-severity-mark" />
        ) : (
          <View
            style={{
              width: 10,
              height: 10,
              borderRadius: 5,
              borderWidth: 1.5,
              borderColor: dotColor,
              backgroundColor: notification.read ? 'transparent' : dotColor,
            }}
          />
        )}
      </View>
      {thumbnailAlertId ? <AlertThumbnail alertId={thumbnailAlertId} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        {replay ? <Text accessibilityLabel="TEST REPLAY" style={{ color: theme.color.warning, fontFamily: theme.fontFamily.bold, fontSize: theme.fontSize.caption }}>TEST REPLAY</Text> : null}
        <Text
          numberOfLines={1}
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.body,
            fontFamily: notification.read ? theme.fontFamily.regular : theme.fontFamily.semibold,
            fontWeight: notification.read ? theme.fontWeight.regular : theme.fontWeight.semibold,
          }}
        >
          {(notification.isReportDelivery ? t('reportUnknownTitle') : notification.title)}
        </Text>
        <Text
          numberOfLines={notification.where ? 1 : 2}
          style={{
            color: theme.color.text2,
            fontFamily: theme.fontFamily.regular,
            fontSize: theme.fontSize.label,
          }}
        >
          {secondLine}
        </Text>
      </View>
      {/* The design prints a short stamp ('22m') here, not FreshnessLabel's
          'Last seen 22 minutes ago' - that wording is true only for a camera
          still checking in (design-system/components/FreshnessLabel.tsx),
          and its length was eating the row width the title needed. A fixed
          minWidth keeps the column from reflowing between short and long
          notifications in the same list. */}
      <Text
        numberOfLines={1}
        style={{
          color: theme.color.text3,
          fontFamily: theme.fontFamily.semibold,
          fontSize: theme.fontSize.caption,
          fontVariant: ['tabular-nums'],
          minWidth: 28,
          textAlign: 'auto',
        }}
      >
        {visualAge}
      </Text>
      {onPress ? <MaterialIcons color={theme.color.text3} name={isRTL ? 'chevron-left' : 'chevron-right'} size={20} /> : null}
    </Pressable>
  );
}
