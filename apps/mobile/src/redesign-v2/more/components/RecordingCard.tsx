import React from 'react';
import { Pressable, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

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
  const theme = useTheme();
  const cameraName = recording.cameraName ?? 'Unknown camera';
  const availability = recordingAvailability(recording);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${cameraName}, ${formatStartedAt(recording.startedAt)}`}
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
        // No opacity token exists in this design system yet (spacing/radius/
        // font only) - 0.5 is the standard RN "disabled" dimming, not a
        // colour or size, so the token gate does not govern it.
        opacity: recording.hasClip ? 1 : 0.5,
      })}
    >
      <MaterialIcons
        color={recording.hasClip ? theme.color.primary : theme.color.text3}
        name={recording.hasClip ? 'play-circle-filled' : 'videocam-off'}
        size={28}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          numberOfLines={1}
          style={{
            color: theme.color.text,
            fontSize: theme.fontSize.body,
            fontFamily: theme.fontFamily.semibold,
            fontWeight: theme.fontWeight.semibold,
          }}
        >
          {cameraName}
        </Text>
        <Text
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.caption,
            fontFamily: theme.fontFamily.regular,
          }}
        >
          {`${formatStartedAt(recording.startedAt)} \u00B7 ${formatDuration(
            recording.durationSeconds,
          )}`}
        </Text>
      </View>
      <StatusPill icon={availability.icon} label={availability.label} tone={availability.tone} />
    </Pressable>
  );
}
