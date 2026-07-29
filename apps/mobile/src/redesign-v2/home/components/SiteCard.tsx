// apps/mobile/src/redesign-v2/home/components/SiteCard.tsx
import React from 'react';
import { Pressable, Text, View } from 'react-native';

import { Icon, StatusPill, type StatusTone } from '../../design-system/components';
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

// 40x40, prototype line 301 - a tile this size beside the pill is what turns a
// list of names into a list a person can scan by colour alone.
const TILE = 40;

export function SiteCard({
  site,
  onPress,
}: {
  site: SiteSummary;
  onPress: (site: SiteSummary) => void;
}) {
  const theme = useTheme();
  const presentation = TONE_PRESENTATION[site.tone];
  // Same accent/soft pairing StatusPill computes for itself, so the icon tile
  // and the pill beside it always agree on colour instead of picking two.
  const accent = {
    healthy: theme.color.healthy,
    warning: theme.color.warning,
    danger: theme.color.danger,
    dangerHigh: theme.color.dangerHigh,
    intel: theme.color.intel,
    neutral: theme.color.text2,
  }[presentation.tone];
  const soft = {
    healthy: theme.color.healthySoft,
    warning: theme.color.warningSoft,
    danger: theme.color.dangerSoft,
    dangerHigh: theme.color.dangerHighSoft,
    intel: theme.color.intelSoft,
    neutral: theme.color.surface2,
  }[presentation.tone];
  // An unknown count renders as a dash, so "we do not know" never reads as "none".
  const cameras = `${formatCountLabel(site.camerasOnline)} of ${formatCountLabel(site.camerasTotal)} cameras online`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${site.name}. ${presentation.label}. ${cameras}`}
      onPress={() => onPress(site)}
      style={({ pressed }) => ({
        padding: theme.spacing.md,
        minHeight: theme.touch.minimum,
        borderRadius: theme.radius.lg,
        borderWidth: 1,
        borderColor: theme.color.border,
        backgroundColor: theme.color.surface,
        transform: [{ scale: pressed ? 0.98 : 1 }],
      })}
    >
      {/* Scanning a list of sites for the one in trouble, the pill has to be read
          first - not last, after the name and the camera count (prototype line
          300-303). This row puts it on the same line as the tile, at the top. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View
          style={{
            width: TILE,
            height: TILE,
            borderRadius: theme.radius.md,
            backgroundColor: soft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon color={accent} name={presentation.icon} size={20} />
        </View>
        <StatusPill
          icon={presentation.icon}
          label={
            site.openAlerts !== null && site.openAlerts > 0
              ? `${site.openAlerts} need attention`
              : presentation.label
          }
          tone={presentation.tone}
        />
      </View>

      <Text
        style={{
          marginTop: theme.spacing.sm,
          color: theme.color.text,
          fontSize: theme.fontSize.section,
          fontWeight: theme.fontWeight.bold,
          fontFamily: theme.fontFamily.bold,
        }}
      >
        {site.name}
      </Text>

      {/* Footer below a rule line (prototype line 306), so the camera count reads
          as detail under the name instead of competing with it for the same line. */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: theme.spacing.xxs,
          marginTop: theme.spacing.sm,
          paddingTop: theme.spacing.sm,
          borderTopWidth: 1,
          borderTopColor: theme.color.border,
        }}
      >
        <Icon color={theme.color.healthy} name="online" size={15} />
        <Text
          style={{
            color: theme.color.text2,
            fontSize: theme.fontSize.label,
            fontWeight: theme.fontWeight.semibold,
            fontFamily: theme.fontFamily.semibold,
          }}
        >
          {cameras}
        </Text>
      </View>
    </Pressable>
  );
}
