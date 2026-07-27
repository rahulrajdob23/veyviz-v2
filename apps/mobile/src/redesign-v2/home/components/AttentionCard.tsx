// apps/mobile/src/redesign-v2/home/components/AttentionCard.tsx
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { FreshnessLabel, StatusPill, type StatusTone } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import type { AttentionItem, AttentionKind } from '../attentionRanking';

const KIND_PRESENTATION: Record<AttentionKind, { tone: StatusTone; icon: string; label: string }> =
  {
    'urgent-alert': { tone: 'danger', icon: 'error', label: 'Urgent' },
    'watchlist-match': { tone: 'intel', icon: 'person-search', label: 'Watchlist' },
    'camera-fault': { tone: 'warning', icon: 'videocam-off', label: 'Needs attention' },
    'vehicle-activity': { tone: 'intel', icon: 'directions-car', label: 'Vehicle' },
  };

export function AttentionCard({
  item,
  onPress,
}: {
  item: AttentionItem;
  onPress: (item: AttentionItem) => void;
}) {
  const theme = useTheme();
  const presentation = KIND_PRESENTATION[item.kind];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.title}. ${item.detail}`}
      onPress={() => onPress(item)}
      style={({ pressed }) => ({
        gap: theme.spacing.xs,
        padding: theme.spacing.md,
        minHeight: theme.touch.minimum,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <StatusPill icon={presentation.icon} label={presentation.label} tone={presentation.tone} />
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
        }}
      >
        {item.title}
      </Text>
      {item.detail ? (
        <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>
          {item.detail}
        </Text>
      ) : null}
      <View>
        <FreshnessLabel observedAt={item.occurredAt} />
      </View>
    </Pressable>
  );
}
