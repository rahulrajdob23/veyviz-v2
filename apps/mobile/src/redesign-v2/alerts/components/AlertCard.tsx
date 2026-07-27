// apps/mobile/src/redesign-v2/alerts/components/AlertCard.tsx
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';

import { HumanLocationLabel, StatusPill, type StatusTone } from '../../design-system/components';
import { useTheme } from '../../design-system/theme';
import {
  formatOccurredAt,
  resolveAlertEvidenceState,
  type AlertEvidenceState,
  type ProjectedAlert,
} from '../alertProjection';

const SEVERITY_PRESENTATION: Record<string, { tone: StatusTone; icon: string; label: string }> = {
  critical: { tone: 'danger', icon: 'error', label: 'Critical' },
  high: { tone: 'danger', icon: 'error', label: 'High' },
  medium: { tone: 'warning', icon: 'warning', label: 'Medium' },
  low: { tone: 'neutral', icon: 'info', label: 'Low' },
  info: { tone: 'neutral', icon: 'info', label: 'Info' },
};

// A severity string the row does carry, but one this map does not recognise, is
// still shown in the row's own word - never silently dropped to the fallback,
// which would hide a real (if unfamiliar) severity behind a dash.
function presentSeverity(severity: string | null): {
  tone: StatusTone;
  icon: string;
  label: string;
} {
  if (!severity) return { tone: 'neutral', icon: 'help-outline', label: '\u2014' };
  const known = SEVERITY_PRESENTATION[severity];
  if (known) return known;
  return {
    tone: 'neutral',
    icon: 'help-outline',
    label: severity[0].toUpperCase() + severity.slice(1),
  };
}

// D3's own words (design-copy spec, "D3 Evidence viewer") for the two evidence
// forms, plus DESIGN_SYSTEM.md's language rule for the state before either exists.
const EVIDENCE_PRESENTATION: Record<AlertEvidenceState, { icon: string; label: string }> = {
  clip: { icon: 'play-circle-filled', label: 'Play video' },
  still: { icon: 'image', label: 'Still image' },
  preparing: { icon: 'hourglass-empty', label: 'Evidence is being prepared' },
};

export function AlertCard({
  alert,
  onPress,
}: {
  alert: ProjectedAlert;
  onPress: (alert: ProjectedAlert) => void;
}) {
  const theme = useTheme();
  const severity = presentSeverity(alert.severity);
  const evidence = EVIDENCE_PRESENTATION[resolveAlertEvidenceState(alert)];
  const time = formatOccurredAt(alert.occurredAt);
  const cameraName = alert.cameraName;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[alert.title, cameraName, alert.location, time]
        .filter((part): part is string => Boolean(part))
        .join('. ')}
      onPress={() => onPress(alert)}
      style={({ pressed }) => ({
        flexDirection: 'row',
        gap: theme.spacing.sm,
        padding: theme.spacing.md,
        minHeight: theme.touch.minimum,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      <View
        accessible
        accessibilityLabel={evidence.label}
        style={{
          alignItems: 'center',
          backgroundColor: theme.color.surface2,
          borderRadius: theme.radius.md,
          height: 56,
          justifyContent: 'center',
          width: 56,
        }}
      >
        <MaterialIcons name={evidence.icon as never} size={24} color={theme.color.text3} />
      </View>

      <View style={{ flex: 1, gap: theme.spacing.xxs }}>
        <StatusPill tone={severity.tone} icon={severity.icon} label={severity.label} />
        <Text
          numberOfLines={2}
          style={{
            color: theme.color.text,
            fontFamily: theme.fontFamily.bold,
            fontSize: theme.fontSize.section,
            fontWeight: theme.fontWeight.bold,
          }}
        >
          {alert.title}
        </Text>
        {alert.isWatchlistMatch && alert.watchlistPersonName ? (
          <Text
            style={{
              color: theme.color.intel,
              fontFamily: theme.fontFamily.medium,
              fontSize: theme.fontSize.label,
              fontWeight: theme.fontWeight.medium,
            }}
          >
            Matched: {alert.watchlistPersonName}
          </Text>
        ) : null}
        {cameraName ? (
          <Text
            numberOfLines={1}
            style={{
              color: theme.color.text2,
              fontFamily: theme.fontFamily.medium,
              fontSize: theme.fontSize.label,
              fontWeight: theme.fontWeight.medium,
            }}
          >
            {cameraName}
          </Text>
        ) : null}
        {alert.location ? <HumanLocationLabel site={alert.location} /> : null}
        <Text
          style={{
            color: theme.color.text3,
            fontFamily: theme.fontFamily.regular,
            fontSize: theme.fontSize.caption,
          }}
        >
          {time}
        </Text>
      </View>
    </Pressable>
  );
}
