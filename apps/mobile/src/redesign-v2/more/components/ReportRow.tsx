import React from 'react';
import { Text, View } from 'react-native';

import { Icon } from '../../design-system/components/Icon';
import { StatusPill } from '../../design-system/components/StatusPill';
import { useTheme } from '../../design-system/theme';
import { reportDeliveryStatus, type NotificationListItem } from '../notificationProjection';

// The design's report row (prototype 944-947): a document tile, the report's
// title, a second line, and a status pill on the right. It is not a
// notification row - there is no unread dot and no relative time, because the
// question a report answers is "did it go out", not "is this new to me".
//
// The design's second line is a scope - "All businesses · Jul 19-25". Nothing on
// the wire carries it (see the task's missing contracts, M8), so the line falls
// back to what the delivery actually said about itself. It is never invented.
//
// The row does not navigate. A report delivery has no destination in the app -
// NOTIFICATION_ROUTES has no report-delivery entry - so it is deliberately not
// pressable rather than a button that does nothing.
export function ReportRow({ report }: { report: NotificationListItem }) {
  const theme = useTheme();
  const status = report.reportLifecycle ? reportDeliveryStatus(report.reportLifecycle) : null;

  return (
    <View
      accessible
      accessibilityLabel={status ? `${report.title}. ${status.label}.` : report.title}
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
          {report.title}
        </Text>
        <Text
          numberOfLines={2}
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.label,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          {report.where ?? report.message}
        </Text>
      </View>
      {status ? <StatusPill icon={status.icon} label={status.label} tone={status.tone} /> : null}
    </View>
  );
}
