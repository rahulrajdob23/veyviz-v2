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
            fontWeight: theme.fontWeight.semibold,
          }}
        >
          {cameraName}
        </Text>
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.caption }}>
          {`${formatStartedAt(recording.startedAt)} \u00B7 ${formatDuration(
            recording.durationSeconds,
          )}`}
        </Text>
      </View>
      <StatusPill icon={availability.icon} label={availability.label} tone={availability.tone} />
    </Pressable>
  );
}
