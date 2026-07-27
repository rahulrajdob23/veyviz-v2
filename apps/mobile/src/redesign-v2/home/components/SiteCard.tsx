// apps/mobile/src/redesign-v2/home/components/SiteCard.tsx
import React from 'react';
import { Pressable, Text } from 'react-native';

import { StatusPill, type StatusTone } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import { formatCountLabel } from '../../state/resourceState';
import type { SiteSummary } from '../homeProjection';

const TONE_PRESENTATION: Record<
  SiteSummary['tone'],
  { tone: StatusTone; icon: string; label: string }
> = {
  healthy: { tone: 'healthy', icon: 'check-circle', label: 'All clear' },
  warning: { tone: 'warning', icon: 'warning', label: 'Needs attention' },
  danger: { tone: 'danger', icon: 'error', label: 'Needs attention' },
  unknown: { tone: 'neutral', icon: 'help-outline', label: 'Status unknown' },
};

export function SiteCard({
  site,
  onPress,
}: {
  site: SiteSummary;
  onPress: (site: SiteSummary) => void;
}) {
  const theme = useTheme();
  const presentation = TONE_PRESENTATION[site.tone];
  // An unknown count renders as a dash, so "we do not know" never reads as "none".
  const cameras = `${formatCountLabel(site.camerasOnline)} of ${formatCountLabel(site.camerasTotal)} cameras online`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${site.name}. ${presentation.label}. ${cameras}`}
      onPress={() => onPress(site)}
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
      <Text
        style={{
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
        }}
      >
        {site.name}
      </Text>
      <Text style={{ color: theme.color.text2, fontSize: theme.fontSize.label }}>{cameras}</Text>
      <StatusPill
        icon={presentation.icon}
        label={
          site.openAlerts !== null && site.openAlerts > 0
            ? `${site.openAlerts} need attention`
            : presentation.label
        }
        tone={presentation.tone}
      />
    </Pressable>
  );
}
