import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '../theme';
import { Icon } from './Icon';

// `dangerHigh` is High severity, and it is a separate tone rather than a shade of
// `danger` because the two say different things to an owner: Critical is happening
// now, High needs review. While High borrowed `danger` they were the same pill.
export type StatusTone = 'healthy' | 'warning' | 'danger' | 'dangerHigh' | 'intel' | 'neutral';

export function StatusPill({
  tone,
  icon,
  label,
}: {
  tone: StatusTone;
  icon: string;
  label: string;
}) {
  const theme = useTheme();
  // Explicit maps rather than a template-literal lookup, so `neutral` stays type-safe.
  const foreground = {
    healthy: theme.color.healthy,
    warning: theme.color.warning,
    danger: theme.color.danger,
    dangerHigh: theme.color.dangerHigh,
    intel: theme.color.intel,
    neutral: theme.color.text2,
  }[tone];
  const background = {
    healthy: theme.color.healthySoft,
    warning: theme.color.warningSoft,
    danger: theme.color.dangerSoft,
    dangerHigh: theme.color.dangerHighSoft,
    intel: theme.color.intelSoft,
    neutral: theme.color.surface2,
  }[tone];

  return (
    <View
      accessible
      accessibilityLabel={label}
      accessibilityRole="text"
      style={[styles.pill, { backgroundColor: background, borderRadius: theme.radius.pill }]}
    >
      <Icon color={foreground} name={icon} size={14} />
      {/* One line, and it gives way first. On the site's camera list the pill
          sits beside the camera's own name; at a large text size the pill's
          wording grew until it pushed the name off the row, leaving the owner
          reading a status with nothing to say which camera it belongs to. The
          full wording is still spoken - the accessibilityLabel above carries
          it whole, whatever the visible text has to give up. */}
      <Text
        numberOfLines={1}
        style={{
          color: foreground,
          flexShrink: 1,
          fontSize: theme.fontSize.label,
          fontWeight: theme.fontWeight.medium,
          fontFamily: theme.fontFamily.medium,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    // Twice, not once. Where the pill shares a row with a camera's name both
    // were set to give way equally - and equal shrink is not equal loss: a row
    // gives up width in proportion to how much each side asked for, so the long
    // camera name lost far more of itself than the short status word beside it.
    // That is backwards. The word is the part the app can afford to lose: the
    // icon beside it already carries the same status, and the accessibilityLabel
    // above still speaks it whole. The name is the only thing on the row saying
    // which camera any of it is about.
    flexShrink: 2,
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
});
