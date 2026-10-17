import { useTranslation } from 'react-i18next';
import React from 'react';
import { Text, View } from 'react-native';

import { Icon } from '../../design-system/components/Icon';
import { useTheme } from '../../design-system/theme';
import type { NotificationListItem } from '../notificationProjection';

// The design's report row (prototype 944-947): a document tile, the report's
// title, a second line, and a status pill on the right. It is not a
// notification row - there is no unread dot and no relative time, because the
// question a report answers is "did it go out", not "is this new to me".
//
// The design's second line is a scope - "All businesses · Jul 19-25". A report
// row's scope is always empty, so the line falls back to what the delivery said
// about itself and is never invented. The reason is not that the wire has no
// place for it: the notification carries a scope object, and the report-delivery
// producer simply never fills it (`toReportMobileEvent`,
// alert-fact-consumer.service.ts:227-243, sets no siteId), so the inbox row has
// nothing for `resolveWhere` to name. Closing it is server work and is held:
// carry a canonical siteId additively through the report-delivery source event
// into the inbox row, then scope this list to the selected site. Until that
// lands the screen shows every report the principal can see, whichever site is
// picked - which is why it says RECENT REPORTS and claims no site.
//
// The row does not navigate. A report delivery has no destination in the app -
// NOTIFICATION_ROUTES has no report-delivery entry - so it is deliberately not
// pressable rather than a button that does nothing.
//
// The design ends the row with a status pill reading Delivered / Generating /
// Submitted (prototype 946). There is none here, and it is not an omission
// waiting to be filled: reports are read-only on the phone. Nothing here asks
// for a report or sends one, and the wire carries no handoff outcome, so any
// pill this row could draw would be invented. Deliberately no send, share,
// email, export or resend control either, for the same reason.
export function ReportRow({ report }: { report: NotificationListItem }) {
  const { t } = useTranslation('notifications');
  const theme = useTheme();

  return (
    <View
      accessible
      accessibilityLabel={(report.isReportDelivery ? t('reportUnknownTitle') : report.title)}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spacing.sm,
        paddingHorizontal: theme.spacing.md,
        paddingVertical: theme.spacing.sm,
        backgroundColor: theme.color.surface,
        borderRadius: theme.radius.md,
        borderWidth: 1,
        borderColor: theme.color.border,
      }}
    >
      <View
        style={{
          width: 42,
          height: 42,
          borderRadius: theme.radius.md,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.color.surface2,
        }}
      >
        <Icon color={theme.color.text2} name="reports" size={20} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          numberOfLines={1}
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.body,
            fontWeight: theme.fontWeight.semibold,
            fontFamily: theme.fontFamily.semibold,
          }}
        >
          {(report.isReportDelivery ? t('reportUnknownTitle') : report.title)}
        </Text>
        <Text
          numberOfLines={2}
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.label,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          {report.where ?? (report.isReportDelivery ? t('reportUnknownBody') : report.message)}
        </Text>
      </View>
    </View>
  );
}
