import { useTranslation } from 'react-i18next';
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useAppLanguage } from '../../i18n';

import { StatusPill } from '../../design-system/components/StatusPill';
import { useTheme } from '../../design-system/theme';
import {
  formatDuration,
  formatStartedAt,
  recordingAvailability,
  type RecordingListItem,
} from '../recordingProjection';

export function RecordingCard({
  recording,
  onPress,
}: {
  recording: RecordingListItem;
  onPress: () => void;
}) {
  const { t } = useTranslation('recordings');
  const { locale } = useAppLanguage();
  const theme = useTheme();
  const cameraName = recording.cameraName ?? t('unknownCamera');
  const siteName = recording.siteName;
  const availability = recordingAvailability(recording, t);
  return (
    <Pressable
      accessibilityRole="button"
      // The availability word travels with the label, not just the pill
      // beside it - a screen reader that only announces "camera, time" for a
      // disabled row cannot tell "not ready yet" from a row that is simply
      // unreachable for some other reason.
      accessibilityLabel={[cameraName, siteName, formatStartedAt(recording.startedAt, new Date(), { locale }), availability.label]
        .filter(Boolean)
        .join(', ')}
      // A recording with no clip yet cannot honestly be opened - tapping it
      // used to reach the player, which then blamed the phone for a codec/DRM
      // failure that was really just "not ready". Disabling the row here (the
      // root cause, not the player's error message) stops that false report.
      disabled={!recording.hasClip}
      accessibilityState={{ disabled: !recording.hasClip }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: theme.touch.minimum + 16,
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spacing.sm,
        paddingHorizontal: theme.spacing.md,
        paddingVertical: theme.spacing.sm,
        backgroundColor: pressed ? theme.color.surface2 : theme.color.surface,
        borderRadius: theme.radius.md,
        // Whole-row dimming used to take the "Not ready" explanation down
        // with the row it was explaining - a not-yet-available recording
        // became unreadable, not just untappable. The play icon alone now
        // carries the disabled look; the name, time, and pill stay full
        // contrast so the owner can still read why.
      })}
    >
      <MaterialIcons
        color={recording.hasClip ? theme.color.primary : theme.color.text3}
        name={recording.hasClip ? 'play-circle-filled' : 'videocam-off'}
        size={28}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.body,
            fontFamily: theme.fontFamily.semibold,
            fontWeight: theme.fontWeight.semibold,
          }}
        >
          {cameraName}
        </Text>
        {siteName ? (
          <Text
            style={{
              color: theme.color.text2,
              fontSize: theme.fontSize.caption,
              fontFamily: theme.fontFamily.medium,
            }}
          >
            {siteName}
          </Text>
        ) : null}
        <Text
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.caption,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          {`${formatStartedAt(recording.startedAt, new Date(), { locale })} \u00B7 ${formatDuration(
            recording.durationSeconds, locale,
          )}`}
        </Text>
      </View>
      <StatusPill icon={availability.icon} label={availability.label} tone={availability.tone} />
    </Pressable>
  );
}
